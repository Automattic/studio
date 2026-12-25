import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTabThumbnail } from './use-tab-thumbnail';

const toCanvas = vi.hoisted( () => vi.fn() );
vi.mock( 'html-to-image', () => ( { toCanvas } ) );

function preview( content: string ) {
	const viewport = document.createElement( 'div' );
	viewport.dataset.thumbnailTest = '';
	viewport.innerHTML = `<div data-tab-surface>${ content }</div>`;
	document.body.append( viewport );
	return viewport;
}

function size( element: HTMLElement, width: number, height: number, left = 0, top = 0 ) {
	Object.defineProperties( element, {
		clientWidth: { value: width },
		clientHeight: { value: height },
	} );
	element.getBoundingClientRect = () =>
		( { left, top, width, height, right: left + width, bottom: top + height } ) as DOMRect;
}

afterEach( () => {
	document.querySelectorAll( '[data-thumbnail-test]' ).forEach( ( element ) => element.remove() );
	vi.useRealTimers();
	toCanvas.mockReset();
} );

it( 'captures a Studio-rendered email and its nested HTML body', async () => {
	const viewport = preview( '<h2>Email details</h2><iframe title="Email content"></iframe>' );
	const surface = viewport.querySelector< HTMLElement >( '[data-tab-surface]' )!;
	const frame = viewport.querySelector( 'iframe' )!;
	size( surface, 800, 700 );
	size( frame, 400, 300, 400, 100 );
	const context = {
		save() {},
		beginPath() {},
		roundRect() {},
		clip() {},
		drawImage: vi.fn(),
		restore() {},
	};
	toCanvas.mockResolvedValue( {
		width: 480,
		getContext: () => context,
		toDataURL: () => 'data:image/jpeg;base64,email',
	} );
	const onThumbnail = vi.fn();
	renderHook( () => useTabThumbnail( { current: viewport }, '/email', true, onThumbnail, true ) );
	await waitFor( () =>
		expect( onThumbnail ).toHaveBeenCalledWith( '/email', 'data:image/jpeg;base64,email' )
	);
	expect( toCanvas ).toHaveBeenCalledWith( surface, expect.any( Object ) );
	expect( toCanvas ).toHaveBeenCalledWith( frame.contentDocument!.body, expect.any( Object ) );
	expect( context.drawImage ).toHaveBeenCalled();
} );

it( 'captures the visible part of a scrolled design system', async () => {
	const viewport = preview(
		'<div data-design-surface><iframe data-design-annotation-frame></iframe></div>'
	);
	viewport.dataset.activeTab = '';
	const design = viewport.querySelector< HTMLElement >( '[data-design-surface]' )!;
	const frame = design.querySelector( 'iframe' )!;
	const content = frame.contentDocument!.createElement( 'div' );
	frame.contentDocument!.body.append( content );
	size( design, 800, 700 );
	Object.defineProperty( frame.contentWindow!, 'scrollY', { value: 400, configurable: true } );
	Object.defineProperty( content, 'scrollHeight', { value: 1600 } );
	toCanvas.mockResolvedValue( { width: 480, toDataURL: () => 'data:image/jpeg;base64,design' } );
	const onThumbnail = vi.fn();
	const ref = { current: viewport };
	const { rerender } = renderHook(
		( active ) => useTabThumbnail( ref, '/design', active, onThumbnail, true ),
		{ initialProps: true }
	);
	await waitFor( () =>
		expect( onThumbnail ).toHaveBeenCalledWith( '/design', 'data:image/jpeg;base64,design' )
	);
	expect( toCanvas ).toHaveBeenCalledWith(
		content,
		expect.objectContaining( {
			style: { height: '1600px', transform: 'translateY(-400px)' },
		} )
	);
	Object.defineProperty( frame.contentWindow!, 'scrollY', { value: 700 } );
	frame.contentWindow!.dispatchEvent( new Event( 'scroll' ) );
	rerender( false );
	await waitFor( () => expect( onThumbnail ).toHaveBeenCalledTimes( 2 ) );
	expect( toCanvas ).toHaveBeenLastCalledWith(
		content,
		expect.objectContaining( {
			style: { height: '1600px', transform: 'translateY(-700px)' },
		} )
	);
} );

async function renderEmailTab() {
	vi.useFakeTimers();
	const viewport = preview( '<h2>Inbox</h2>' );
	viewport.dataset.activeTab = '';
	const surface = viewport.querySelector< HTMLElement >( '[data-tab-surface]' )!;
	size( surface, 800, 700 );
	const onThumbnail = vi.fn();
	const ref = { current: viewport };
	const { rerender } = renderHook(
		( active ) => useTabThumbnail( ref, '/email', active, onThumbnail, true ),
		{ initialProps: true }
	);
	await vi.advanceTimersByTimeAsync( 300 );
	return { viewport, surface, onThumbnail, rerender };
}

it( 'keeps one fallback while selected and retries a failed outgoing snapshot once', async () => {
	toCanvas
		.mockResolvedValueOnce( { toDataURL: () => 'Inbox' } )
		.mockRejectedValueOnce( new Error( 'Image unavailable' ) )
		.mockResolvedValueOnce( { toDataURL: () => 'Receipt' } );
	const { viewport, surface, onThumbnail, rerender } = await renderEmailTab();
	expect( onThumbnail ).toHaveBeenCalledWith( '/email', 'Inbox' );
	surface.textContent = 'Receipt';
	await vi.advanceTimersByTimeAsync( 300 );
	expect( toCanvas ).toHaveBeenCalledTimes( 1 );
	rerender( false );
	await vi.advanceTimersByTimeAsync( 0 );
	expect( onThumbnail ).toHaveBeenLastCalledWith( '/email', 'Receipt' );
	expect( viewport ).not.toHaveAttribute( 'data-capturing-thumbnail' );
} );

it( 'keeps watching after a failed first capture and retains a fallback on persistent errors', async () => {
	const error = new Error( 'Image unavailable' );
	toCanvas
		.mockRejectedValueOnce( error )
		.mockResolvedValueOnce( { toDataURL: () => 'fallback' } )
		.mockRejectedValue( error );
	const { viewport, surface, onThumbnail, rerender } = await renderEmailTab();
	surface.textContent = 'Inbox';
	await vi.advanceTimersByTimeAsync( 300 );
	expect( onThumbnail ).toHaveBeenCalledWith( '/email', 'fallback' );
	rerender( false );
	await vi.advanceTimersByTimeAsync( 0 );
	expect( viewport ).not.toHaveAttribute( 'data-capturing-thumbnail' );
	expect( toCanvas ).toHaveBeenCalledTimes( 4 );
	expect( onThumbnail ).toHaveBeenCalledTimes( 1 );
} );

it.each( [ true, false ] )(
	'only accepts a late snapshot for the current view (reactivated %s)',
	async ( reactivated ) => {
		toCanvas
			.mockResolvedValueOnce( { toDataURL: () => 'Inbox' } )
			.mockImplementationOnce( async () => {
				await new Promise( ( resolve ) => setTimeout( resolve, 2000 ) );
				return { toDataURL: () => 'Receipt' };
			} )
			.mockResolvedValueOnce( { toDataURL: () => 'New message' } );
		const { viewport, onThumbnail, rerender } = await renderEmailTab();
		rerender( false );
		await vi.advanceTimersByTimeAsync( 1500 );
		expect( viewport ).not.toHaveAttribute( 'data-capturing-thumbnail' );
		expect( onThumbnail ).toHaveBeenLastCalledWith( '/email', 'Inbox' );
		if ( reactivated ) rerender( true );
		await vi.advanceTimersByTimeAsync( 500 );
		expect( onThumbnail ).toHaveBeenLastCalledWith(
			'/email',
			reactivated ? 'New message' : 'Receipt'
		);
	}
);

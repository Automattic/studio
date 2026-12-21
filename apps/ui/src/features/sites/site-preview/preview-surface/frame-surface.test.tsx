import { INSPECTOR_BRIDGE_PREFIX } from '@studio/agent/protocol/inspector/page-script';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getSiteAnnotations } from '@/features/annotations';
import { renderWithProviders } from '@/test/render';
import { FrameSurface } from './index';
import type { FrameInspectorProps } from './frame-inspector';

const origin = 'http://localhost:9010';

async function renderFrame( src = origin, inspector: FrameInspectorProps = {} ) {
	const onAdminBarVisibilityChange = vi.fn();
	const onNavigate = vi.fn();
	const onSettle = vi.fn();
	const onLoadingChange = vi.fn();
	const onOpenLinkInTab = vi.fn();
	const view = renderWithProviders(
		<FrameSurface
			src={ src }
			title="Preview"
			onLoad={ vi.fn() }
			onSettle={ onSettle }
			onNavigate={ onNavigate }
			onLoadingChange={ onLoadingChange }
			onOpenLinkInTab={ onOpenLinkInTab }
			onAdminBarVisibilityChange={ onAdminBarVisibilityChange }
			{ ...inspector }
		/>
	);
	const frame = ( await screen.findByTitle( 'Preview' ) ) as HTMLIFrameElement;
	const postMessage = vi.spyOn( frame.contentWindow!, 'postMessage' );
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => new Response() )
	);
	fireEvent.load( frame );
	const navigationId = postMessage.mock.calls.find(
		( [ data ] ) => data.type === 'studio:preview-shortcuts:init'
	)![ 0 ].navigationId as number;
	await act( async () => {} );
	onAdminBarVisibilityChange.mockClear();
	onSettle.mockClear();
	return {
		...view,
		frame,
		onAdminBarVisibilityChange,
		onNavigate,
		onSettle,
		onLoadingChange,
		onOpenLinkInTab,
		navigationId,
		postMessage,
	};
}

describe( 'preview iframe inspector', () => {
	it( 'loads the inspector through the bridge and passes on its reports', async () => {
		const onInspectorReady = vi.fn();
		const onInspectorEvent = vi.fn();
		const { frame, navigationId, postMessage } = await renderFrame( origin, {
			inspector: true,
			annotations: getSiteAnnotations( 'site' ),
			onInspectorReady,
			onInspectorEvent,
		} );
		vi.mocked( fetch ).mockResolvedValue( new Response( 'inspector()' ) );
		const load = await vi.waitFor(
			() =>
				postMessage.mock.calls.find( ( [ data ] ) => data.type === 'studio:inspector:load' )![ 0 ]
		);
		expect( load ).toMatchObject( { src: expect.stringMatching( /frame-inspector\.js$/ ) } );
		expect( fetch ).toHaveBeenCalledWith( load.src );
		const report = async ( data: object ) =>
			act( async () => {
				fireEvent(
					window,
					new MessageEvent( 'message', {
						source: frame.contentWindow,
						origin,
						data: { ...data, navigationId },
					} )
				);
			} );
		await report( {
			type: 'studio:inspector:event',
			message: `${ INSPECTOR_BRIDGE_PREFIX }{"type":"escape"}`,
		} );
		expect( onInspectorEvent ).not.toHaveBeenCalled();
		await report( { type: 'studio:inspector:loaded', src: load.src, ok: true } );
		expect( onInspectorReady ).toHaveBeenLastCalledWith( true );
		expect( postMessage ).toHaveBeenCalledWith(
			{
				type: 'studio:inspector:command',
				detail: expect.objectContaining( { active: false, notes: [] } ),
			},
			origin
		);
		await report( {
			type: 'studio:inspector:event',
			message: `${ INSPECTOR_BRIDGE_PREFIX }{"type":"escape"}`,
		} );
		expect( onInspectorEvent ).toHaveBeenCalledExactlyOnceWith( { type: 'escape' } );
		await report( { type: 'studio:preview:navigating' } );
		expect( onInspectorReady ).toHaveBeenLastCalledWith( false );
	} );
} );

describe( 'preview iframe shortcuts', () => {
	it( 'opens links in a new tab only for the current document of its own frame', async () => {
		const { frame, onOpenLinkInTab, navigationId } = await renderFrame();
		const url = `${ origin }/sample-page/`;
		const report = ( id: number, source = frame.contentWindow, from = origin ) =>
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source,
					origin: from,
					data: { type: 'studio:preview:open-link', url, navigationId: id },
				} )
			);
		report( navigationId - 1 );
		report( navigationId, window );
		report( navigationId, frame.contentWindow, 'https://other.test' );
		expect( onOpenLinkInTab ).not.toHaveBeenCalled();
		report( navigationId );
		expect( onOpenLinkInTab ).toHaveBeenCalledExactlyOnceWith( url );
	} );

	it( 'probes the site root instead of replaying a logout or other action URL', async () => {
		await renderFrame( `${ origin }/wp-login.php?action=logout&_wpnonce=example` );
		expect( fetch ).toHaveBeenCalledExactlyOnceWith(
			`${ origin }/`,
			expect.objectContaining( { method: 'HEAD' } )
		);
	} );
	it( 'only accepts boolean toolbar visibility from its own frame and origin', async () => {
		const { frame, onAdminBarVisibilityChange, navigationId } = await renderFrame();
		for ( const visible of [ false, true ] ) {
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin,
					data: { type: 'studio:preview:admin-bar-state', visible, navigationId, url: origin },
				} )
			);
			expect( onAdminBarVisibilityChange ).toHaveBeenLastCalledWith( visible );
		}
		onAdminBarVisibilityChange.mockClear();
		for ( const invalid of [
			{ source: window, origin, visible: true },
			{ source: frame.contentWindow, origin: 'https://unrelated.test', visible: true },
			{ source: frame.contentWindow, origin, visible: 'true' },
		] ) {
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: invalid.source,
					origin: invalid.origin,
					data: {
						type: 'studio:preview:admin-bar-state',
						visible: invalid.visible,
						navigationId,
						url: origin,
					},
				} )
			);
		}
		expect( onAdminBarVisibilityChange ).not.toHaveBeenCalled();
	} );

	it( 'reports each page once and disables actions as the frame navigates away', async () => {
		const {
			frame,
			onNavigate,
			onSettle,
			onLoadingChange,
			onAdminBarVisibilityChange,
			navigationId,
		} = await renderFrame();
		const report = ( data: object ) =>
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin,
					data: { navigationId, ...data },
				} )
			);
		report( {
			type: 'studio:preview:admin-bar-state',
			visible: true,
			url: `${ origin }/wp-admin/`,
			title: 'Dashboard',
		} );
		expect( onNavigate ).toHaveBeenCalledWith( `${ origin }/wp-admin/` );
		expect( onSettle ).toHaveBeenCalledExactlyOnceWith(
			`${ origin }/wp-admin/`,
			'Dashboard',
			false
		);
		expect( frame.src ).toBe( `${ origin }/` );
		report( {
			type: 'studio:preview:admin-bar-state',
			visible: false,
			url: `${ origin }/wp-admin/`,
			title: 'Dashboard',
		} );
		expect( onAdminBarVisibilityChange ).toHaveBeenLastCalledWith( false );
		expect( onSettle ).toHaveBeenCalledOnce();
		report( { type: 'studio:preview:navigating' } );
		expect( onAdminBarVisibilityChange ).toHaveBeenLastCalledWith( null );
		expect( onLoadingChange ).toHaveBeenLastCalledWith( true );
	} );

	it( 'ignores stale documents and off-origin or malformed reported URLs', async () => {
		const { frame, onNavigate, navigationId } = await renderFrame();
		for ( const payload of [
			{ url: origin, navigationId: navigationId - 1 },
			{ url: 'https://unrelated.test/', navigationId },
			{ url: 'invalid', navigationId },
		] )
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin,
					data: { type: 'studio:preview:admin-bar-state', visible: true, ...payload },
				} )
			);
		expect( onNavigate ).not.toHaveBeenCalled();
	} );

	it( 'does not let a delayed health probe overwrite a trusted page report or an unmounted frame', async () => {
		const { frame, onSettle, navigationId, unmount } = await renderFrame();
		let rejectProbe = () => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(
				() =>
					new Promise( ( _resolve, reject ) => {
						rejectProbe = () => reject( new Error( 'offline' ) );
					} )
			)
		);
		fireEvent.load( frame );
		fireEvent(
			window,
			new MessageEvent( 'message', {
				source: frame.contentWindow,
				origin,
				data: {
					type: 'studio:preview:admin-bar-state',
					visible: true,
					navigationId: navigationId + 1,
					url: `${ origin }/sample-page/`,
					title: 'Sample page',
				},
			} )
		);
		await act( async () => rejectProbe() );
		expect( onSettle ).toHaveBeenCalledExactlyOnceWith(
			`${ origin }/sample-page/`,
			'Sample page',
			false
		);
		fireEvent.load( frame );
		unmount();
		await act( async () => rejectProbe() );
		expect( onSettle ).toHaveBeenCalledOnce();
	} );

	it( 'forwards a palette request from its own frame to the app keyboard handler', async () => {
		const { frame, unmount } = await renderFrame();
		const keydown = vi.fn();
		document.addEventListener( 'keydown', keydown );
		const message = {
			source: frame.contentWindow,
			origin,
			data: { type: 'studio:preview-shortcuts:command-palette' },
		};
		try {
			fireEvent( window, new MessageEvent( 'message', message ) );
			expect( keydown ).toHaveBeenCalledWith(
				expect.objectContaining( { key: 'k', code: 'KeyK' } )
			);
			unmount();
			keydown.mockClear();
			fireEvent( window, new MessageEvent( 'message', message ) );
			expect( keydown ).not.toHaveBeenCalled();
		} finally {
			document.removeEventListener( 'keydown', keydown );
		}
	} );

	it( 'ignores messages from other windows or origins', async () => {
		const { frame } = await renderFrame();
		const keydown = vi.fn();
		document.addEventListener( 'keydown', keydown );
		try {
			for ( const message of [
				{ source: window, origin },
				{ source: frame.contentWindow, origin: 'https://example.com' },
			] ) {
				fireEvent(
					window,
					new MessageEvent( 'message', {
						...message,
						data: { type: 'studio:preview-shortcuts:command-palette' },
					} )
				);
			}
			expect( keydown ).not.toHaveBeenCalled();
		} finally {
			document.removeEventListener( 'keydown', keydown );
		}
	} );
} );

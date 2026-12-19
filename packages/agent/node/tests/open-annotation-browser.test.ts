import { describe, expect, it, vi } from 'vitest';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { openAnnotationBrowserTool } from '@studio/agent/node/tools/open-annotation-browser';
import { INSPECTOR_BRIDGE_PREFIX } from '@studio/agent/protocol/inspector/page-script';
import { createDiskLiveSite } from '../../browser/tests/disk-live-site';
import { createFakeHost } from './fake-host';

const WORLD_CONTEXT_ID = 7;

const page = vi.hoisted( () => ( {
	handlers: {} as Record< string, ( ( value?: unknown ) => void )[] >,
	cdpHandlers: {} as Record< string, ( ( value: unknown ) => void )[] >,
	send: vi.fn( async ( _method: string, _params?: unknown ): Promise< unknown > => ( {} ) ),
	exposeFunction: vi.fn( async () => undefined ),
	evaluate: vi.fn( async () => undefined ),
} ) );
const close = vi.hoisted( () => vi.fn( async () => undefined ) );

vi.mock( '@studio/agent/node/browser-utils', () => ( {
	launchChromiumWithInstall: async () => ( {
		on: () => undefined,
		close,
		newPage: async () => ( {
			evaluate: page.evaluate,
			exposeFunction: page.exposeFunction,
			context: () => ( {
				newCDPSession: async () => ( {
					send: page.send,
					on: ( event: string, fn: ( value: unknown ) => void ) => {
						( page.cdpHandlers[ event ] ??= [] ).push( fn );
					},
				} ),
			} ),
			on: ( event: string, fn: () => void ) => {
				( page.handlers[ event ] ??= [] ).push( fn );
			},
			goto: async () => {
				page.handlers.domcontentloaded?.forEach( ( fn ) => fn() );
			},
			bringToFront: async () => undefined,
			isClosed: () => false,
		} ),
	} ),
} ) );

function reset() {
	page.handlers = {};
	page.cdpHandlers = {};
	page.exposeFunction.mockClear();
	page.evaluate.mockClear();
	page.send.mockReset();
	page.send.mockImplementation( async ( method: string ) => {
		if ( method === 'Page.getFrameTree' ) return { frameTree: { frame: { id: 'main' } } };
		if ( method === 'Page.createIsolatedWorld' ) return { executionContextId: WORLD_CONTEXT_ID };
		return {};
	} );
}

function callBinding( name: string, payload: unknown, executionContextId = WORLD_CONTEXT_ID ) {
	page.cdpHandlers[ 'Runtime.bindingCalled' ]?.forEach( ( fn ) =>
		fn( {
			name,
			payload: typeof payload === 'string' ? payload : JSON.stringify( payload ),
			executionContextId,
		} )
	);
}

const inspector = ( event: unknown, contextId?: number ) =>
	callBinding( '__studioInspector', INSPECTOR_BRIDGE_PREFIX + JSON.stringify( event ), contextId );
const editor = ( action: unknown, contextId?: number ) =>
	callBinding( '__studioNoteEditor', action, contextId );

// The details the CLI dispatched into the isolated world, for events whose
// name starts with `prefix`.
function dispatched< T >( prefix: string ): T[] {
	return page.send.mock.calls
		.filter( ( [ method ] ) => method === 'Runtime.callFunctionOn' )
		.map( ( [ , params ] ) => params as { arguments: { value: unknown }[] } )
		.filter( ( params ) => String( params.arguments[ 0 ].value ).startsWith( prefix ) )
		.map( ( params ) => params.arguments[ 1 ].value as T );
}

function editingId(): string | undefined {
	return dispatched< { editing?: { id: string } } >( '__studio-note-editor-' )
		.filter( ( value ) => value.editing )
		.at( -1 )?.editing?.id;
}

const markerState = () =>
	dispatched< { notes: { id: string; pending: boolean }[] } >( '__studio-inspector-' ).at( -1 )
		?.notes;

const pick = {
	type: 'pick',
	target: { selector: 'h1', tag: 'h1', nearbyText: 'Welcome', url: 'http://localhost:8888/' },
	anchor: { left: 10, top: 20 },
};

describe( 'open_annotation_browser', () => {
	it( 'returns the notes once the user clicks Send', async () => {
		reset();
		const result = bindTool( openAnnotationBrowserTool, createFakeHost() ).rawHandler( {
			url: 'http://localhost:8888',
		} );
		await vi.waitFor( () => expect( page.cdpHandlers[ 'Runtime.bindingCalled' ] ).toBeDefined() );
		await vi.waitFor( () => expect( markerState() ).toEqual( [] ) );

		inspector( pick );
		await vi.waitFor( () => expect( editingId() ).toBeTruthy() );
		const id = editingId();
		expect( markerState() ).toMatchObject( [ { id, pending: true } ] );
		editor( { type: 'change', id, comment: 'Make it bigger' } );
		inspector( { type: 'escape' } );
		await vi.waitFor( () => expect( markerState() ).toMatchObject( [ { id, pending: true } ] ) );
		const edit = () => inspector( { type: 'edit', id, anchor: { left: 10, top: 20 } } );
		edit();
		editor( { type: 'save' } );
		await vi.waitFor( () => expect( markerState() ).toMatchObject( [ { id, pending: false } ] ) );
		edit();
		await vi.waitFor( () => expect( markerState() ).toMatchObject( [ { id, pending: false } ] ) );
		editor( { type: 'send' } );

		const { content } = await result;
		expect( content[ 0 ] ).toMatchObject( {
			type: 'text',
			text: expect.stringContaining( '- Comment: Make it bigger' ),
		} );
		expect( close ).toHaveBeenCalled();
	} );

	it.each( [
		[ 'https://example.wpcomstaging.com', 'https://example.wpcomstaging.com/about', true ],
		[ 'https://example.wpcomstaging.com', 'https://unrelated.example', false ],
		[ 'https://unrelated.example', 'https://unrelated.example', false ],
	] )(
		'only imports photos from the requested site (%s, annotated %s)',
		async ( url, annotated, imported ) => {
			reset();
			const live = createDiskLiveSite( '/unused' );
			const write = vi.spyOn( live.files, 'write' ).mockResolvedValue( undefined );
			vi.spyOn( live, 'wpCli' ).mockResolvedValue( {
				exitCode: 0,
				stdout: '[{"id":12,"url":"https://example.wpcomstaging.com/photo.png"}]',
				stderr: '',
			} );
			const result = bindTool(
				openAnnotationBrowserTool,
				createFakeHost(),
				undefined,
				live
			).rawHandler( { url } );
			await vi.waitFor( () => expect( markerState() ).toEqual( [] ) );
			inspector( pick );
			await vi.waitFor( () => expect( editingId() ).toBeTruthy() );
			const first = editingId();
			editor( {
				type: 'change',
				id: first,
				comment: 'Reference only',
				images: [ { name: 'other.png', src: 'data:image/png;base64,Yg==' } ],
			} );
			editor( { type: 'save' } );
			inspector( { ...pick, target: { ...pick.target, url: annotated } } );
			await vi.waitFor( () => expect( editingId() ).not.toBe( first ) );
			await vi.waitFor( () => expect( editingId() ).toBeTruthy() );
			editor( {
				type: 'change',
				id: editingId(),
				comment: 'Use this',
				images: [ { name: 'photo.png', src: 'data:image/png;base64,YQ==' } ],
			} );
			editor( { type: 'send' } );
			const { content } = await result;
			expect( write ).toHaveBeenCalledTimes( imported ? 1 : 0 );
			expect( JSON.stringify( content ).includes( 'Image 2: attachment ID 12' ) ).toBe( imported );
		}
	);

	it( "keeps the note editor away from the page's own scripts", async () => {
		reset();
		const result = bindTool( openAnnotationBrowserTool, createFakeHost() ).rawHandler( {
			url: 'http://localhost:8888',
		} );
		await vi.waitFor( () => expect( page.cdpHandlers[ 'Runtime.bindingCalled' ] ).toBeDefined() );
		await vi.waitFor( () => expect( markerState() ).toEqual( [] ) );

		// The bridge lives only in the isolated world, not on the page's window.
		expect( page.exposeFunction ).not.toHaveBeenCalled();
		expect( page.send ).toHaveBeenCalledWith( 'Runtime.addBinding', {
			name: '__studioNoteEditor',
			executionContextName: '__studio-annotation-browser',
		} );
		expect( page.evaluate ).not.toHaveBeenCalled();

		// A page script logging a pick, or calling a binding from the page's own
		// world, makes no note.
		page.handlers.console?.forEach( ( fn ) =>
			fn( { text: () => INSPECTOR_BRIDGE_PREFIX + JSON.stringify( pick ) } )
		);
		inspector( pick, 1 );
		editor( { type: 'send' }, 1 );
		await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
		expect( editingId() ).toBeUndefined();
		expect( markerState() ).toEqual( [] );

		editor( { type: 'cancel' } );
		await expect( result ).resolves.toMatchObject( {
			content: [ { text: expect.stringContaining( 'without sending annotations' ) } ],
		} );
	} );
} );

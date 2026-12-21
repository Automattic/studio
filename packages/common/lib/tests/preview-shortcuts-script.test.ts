/** @vitest-environment node */
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
	FRAME_INSPECTOR_EVENT,
	INSPECTOR_COMMAND_EVENT,
	LOCAL_HOST_ORIGINS,
	PREVIEW_SHORTCUTS_SCRIPT,
	READ_ADMIN_BAR_VISIBILITY_SCRIPT,
} from '../preview-shortcuts-script';

function createPage( pathname = '/', apple = true ) {
	const postMessage = vi.fn();
	const parent = { postMessage };
	const handlers = new Map< string, ( event: object ) => void >();
	const window = {
		parent,
		addEventListener: ( name: string, handler: ( event: object ) => void ) =>
			handlers.set( name, handler ),
		dispatchEvent: vi.fn(),
	};
	const scripts: { src?: string; onload?: () => void }[] = [];
	const bar = { visible: false, checkVisibility: () => bar.visible };
	const document = {
		title: 'Preview page',
		addEventListener: window.addEventListener,
		getElementById: () => bar,
		currentScript: { dataset: { hostOrigins: LOCAL_HOST_ORIGINS } },
		createElement: () => ( {} ),
		head: { append: ( script: ( typeof scripts )[ number ] ) => scripts.push( script ) },
	};
	class CustomEvent {
		constructor(
			public type: string,
			public init: { detail: unknown }
		) {}
	}
	const location = { pathname, href: `http://localhost:9010${ pathname }`, assign: vi.fn() };
	const blobUrl = ( blob: { code: string } ) => `blob:${ blob.code }`;
	runInNewContext( PREVIEW_SHORTCUTS_SCRIPT, {
		window,
		document,
		location,
		URL: Object.assign( class extends URL {}, { createObjectURL: blobUrl } ),
		Blob: class {
			code: string;
			constructor( parts: string[] ) {
				this.code = parts.join( '' );
			}
		},
		CustomEvent,
	} );
	const send = ( data: object, origin = 'http://localhost:8081' ) =>
		handlers.get( 'message' )!( { source: parent, origin, data } );
	const login = ( source: unknown = parent, origin = 'http://localhost:8081' ) =>
		handlers.get( 'message' )!( {
			source,
			origin,
			data: { type: 'studio:preview:login' },
		} );
	const initialize = ( source: unknown = parent, origin = 'http://localhost:8081' ) =>
		handlers.get( 'message' )!( {
			source,
			origin,
			data: { type: 'studio:preview-shortcuts:init', apple, navigationId: 7 },
		} );
	const readAdminBar = ( source: unknown = parent, origin = 'http://localhost:8081' ) =>
		handlers.get( 'message' )!( {
			source,
			origin,
			data: { type: 'studio:preview:read-admin-bar' },
		} );
	const press = ( overrides = {} ) => {
		const event = {
			code: 'KeyK',
			metaKey: apple,
			ctrlKey: ! apple,
			altKey: false,
			shiftKey: false,
			repeat: false,
			isComposing: false,
			getModifierState: () => false,
			preventDefault: vi.fn(),
			stopPropagation: vi.fn(),
			...overrides,
		};
		handlers.get( 'keydown' )!( event );
		return event;
	};
	return {
		initialize,
		press,
		postMessage,
		login,
		location,
		bar,
		readAdminBar,
		handlers,
		send,
		scripts,
		window,
	};
}

describe( 'browser preview shortcut bridge', () => {
	it( 'reports the actual toolbar visibility at initialization and when asked again', () => {
		const page = createPage();
		page.initialize();
		expect( page.postMessage ).toHaveBeenLastCalledWith(
			{
				type: 'studio:preview:admin-bar-state',
				visible: false,
				url: page.location.href,
				title: 'Preview page',
				navigationId: 7,
			},
			'http://localhost:8081'
		);
		page.bar.visible = true;
		page.readAdminBar();
		expect( page.postMessage ).toHaveBeenLastCalledWith(
			{
				type: 'studio:preview:admin-bar-state',
				visible: true,
				url: page.location.href,
				title: 'Preview page',
				navigationId: 7,
			},
			'http://localhost:8081'
		);
	} );

	it( 'reports navigation and the restored page location without signing in', () => {
		const page = createPage( '/sample-page/' );
		page.initialize();
		page.handlers.get( 'pagehide' )!( {} );
		expect( page.postMessage ).toHaveBeenLastCalledWith(
			{ type: 'studio:preview:navigating', navigationId: 7 },
			'http://localhost:8081'
		);
		page.location.href += '#details';
		for ( const event of [ 'pageshow', 'hashchange', 'popstate' ] ) {
			page.handlers.get( event )!( {} );
			expect( page.postMessage ).toHaveBeenLastCalledWith(
				expect.objectContaining( { url: page.location.href, navigationId: 7 } ),
				'http://localhost:8081'
			);
		}
		expect( page.location.assign ).not.toHaveBeenCalled();
	} );

	it( 'leaves non-HTML responses unavailable', () => {
		expect(
			runInNewContext( READ_ADMIN_BAR_VISIBILITY_SCRIPT, {
				document: { contentType: 'application/json' },
			} )
		).toBeNull();
	} );

	it( 'only reports toolbar state to its initialized parent origin', () => {
		const page = createPage();
		page.readAdminBar();
		expect( page.postMessage ).not.toHaveBeenCalled();
		page.initialize();
		page.postMessage.mockClear();
		page.readAdminBar( {} );
		page.readAdminBar( undefined, 'https://unrelated.test' );
		expect( page.postMessage ).not.toHaveBeenCalled();
	} );

	it( 'treats a missing toolbar as hidden and checks CSS visibility when present', () => {
		expect(
			runInNewContext( READ_ADMIN_BAR_VISIBILITY_SCRIPT, {
				document: { getElementById: () => null },
			} )
		).toBe( false );
		const checkVisibility = vi.fn( () => true );
		expect(
			runInNewContext( READ_ADMIN_BAR_VISIBILITY_SCRIPT, {
				document: { getElementById: () => ( { checkVisibility } ) },
			} )
		).toBe( true );
		expect( checkVisibility ).toHaveBeenCalledWith( {
			checkOpacity: true,
			checkVisibilityCSS: true,
		} );
	} );
	it( 'signs in through the local endpoint and returns to the current page', () => {
		const page = createPage( '/sample-page/' );
		page.location.href += '?preview=1#details';
		page.initialize();
		page.login();
		const loginUrl = new URL( page.location.assign.mock.calls[ 0 ][ 0 ] );
		expect( loginUrl.origin ).toBe( 'http://localhost:9010' );
		expect( loginUrl.pathname ).toBe( '/studio-auto-login' );
		expect( loginUrl.searchParams.get( 'redirect_to' ) ).toBe( page.location.href );
		expect( loginUrl.searchParams.has( 'studio-show-admin-bar' ) ).toBe( true );
	} );

	it( 'only accepts sign-in requests from its initialized parent origin', () => {
		const page = createPage();
		page.login();
		page.initialize();
		page.login( {} );
		page.login( undefined, 'http://unrelated.test' );
		expect( page.location.assign ).not.toHaveBeenCalled();
	} );

	it.each( [ '/wp-admin/post.php', '/wp-login.php', '/wp-signup.php', '/wp-activate.php' ] )(
		'leaves %s intact when a late sign-in request arrives',
		( path ) => {
			const page = createPage( path );
			page.initialize();
			page.login();
			expect( page.location.assign ).not.toHaveBeenCalled();
		}
	);

	it.each( [ true, false ] )( 'forwards the front-end shortcut (Apple: %s)', ( apple ) => {
		const page = createPage( '/', apple );
		page.initialize();
		expect( page.press().preventDefault ).toHaveBeenCalled();
		expect( page.postMessage ).toHaveBeenCalledWith(
			{ type: 'studio:preview-shortcuts:command-palette' },
			'http://localhost:8081'
		);
	} );

	it( 'works on the login screen', () => {
		const page = createPage( '/wp-login.php' );
		page.initialize();
		expect( page.press().preventDefault ).toHaveBeenCalled();
	} );

	it.each( [
		'/wp-admin',
		'/wp-admin/',
		'/wp-admin/post.php',
		'/wordpress/wp-admin/site-editor.php',
	] )( 'leaves %s to WordPress', ( path ) => {
		const page = createPage( path );
		page.initialize();
		expect( page.press().preventDefault ).not.toHaveBeenCalled();
		expect( page.postMessage ).not.toHaveBeenCalledWith(
			{ type: 'studio:preview-shortcuts:command-palette' },
			'http://localhost:8081'
		);
	} );

	it( 'answers only the host origins it lists', () => {
		const page = createPage();
		page.initialize( undefined, 'https://unrelated.test' );
		page.initialize( undefined, 'http://localhost' );
		expect( page.postMessage ).not.toHaveBeenCalled();
		page.initialize( undefined, 'http://127.0.0.1:9000' );
		expect( page.postMessage ).toHaveBeenCalledWith(
			expect.objectContaining( { type: 'studio:preview:admin-bar-state' } ),
			'http://127.0.0.1:9000'
		);
	} );

	it( 'runs the scripts its host sends, once each', async () => {
		const page = createPage();
		page.initialize();
		const code = 'inspector()';
		page.send( {
			type: 'studio:inspector:load',
			src: 'https://unrelated.test/inspector.js',
			code,
		} );
		const src = 'http://localhost:8081/assets/frame-inspector.js';
		page.send( { type: 'studio:inspector:load', src } );
		page.send( { type: 'studio:inspector:load', src, code } );
		page.send( { type: 'studio:inspector:load', src, code } );
		expect( page.scripts ).toEqual( [ expect.objectContaining( { src: 'blob:inspector()' } ) ] );
		page.scripts[ 0 ].onload!();
		await vi.waitFor( () =>
			expect(
				page.postMessage.mock.calls.filter(
					( [ data ] ) => data.type === 'studio:inspector:loaded'
				)
			).toEqual( [
				[
					{ type: 'studio:inspector:loaded', src, ok: true, navigationId: 7 },
					'http://localhost:8081',
				],
				[
					{ type: 'studio:inspector:loaded', src, ok: true, navigationId: 7 },
					'http://localhost:8081',
				],
			] )
		);
	} );

	it( 'passes commands to the inspector and its reports to the host', () => {
		const page = createPage();
		page.initialize();
		page.send( { type: 'studio:inspector:command', detail: { active: true } } );
		page.send(
			{ type: 'studio:inspector:command', detail: { active: false } },
			'http://other.test'
		);
		expect( page.window.dispatchEvent ).toHaveBeenCalledTimes( 1 );
		expect( page.window.dispatchEvent ).toHaveBeenCalledWith( {
			type: INSPECTOR_COMMAND_EVENT,
			init: { detail: { active: true } },
		} );
		page.handlers.get( FRAME_INSPECTOR_EVENT )!( { detail: 'report' } );
		expect( page.postMessage ).toHaveBeenLastCalledWith(
			{ type: 'studio:inspector:event', message: 'report', navigationId: 7 },
			'http://localhost:8081'
		);
	} );

	it( 'does not intercept keys without a handshake from its parent', () => {
		const page = createPage();
		page.press();
		page.initialize( {} );
		page.press();
		expect( page.postMessage ).not.toHaveBeenCalled();
	} );

	it.each( [
		{ shiftKey: true },
		{ altKey: true },
		{ repeat: true },
		{ isComposing: true },
		{ code: 'KeyT' },
		{ metaKey: false },
		{ ctrlKey: true },
	] )( 'preserves other input: %j', ( overrides ) => {
		const page = createPage();
		page.initialize();
		expect( page.press( overrides ).preventDefault ).not.toHaveBeenCalled();
		expect( page.postMessage ).not.toHaveBeenCalledWith(
			{ type: 'studio:preview-shortcuts:command-palette' },
			'http://localhost:8081'
		);
	} );
} );

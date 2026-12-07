import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	diffCookies,
	setBrowserCookieJar,
	shareBrowserCookies,
} from '@studio/agent/node/browser-cookies';
import type { BrowserCookie } from '@studio/agent/protocol/browser-cookies';
import type { BrowserContext } from 'playwright';

const cookie = ( name: string, value: string ): BrowserCookie => ( {
	name,
	value,
	domain: 'example.com',
	path: '/',
	expires: -1,
	httpOnly: false,
	secure: false,
} );

function fakeContext( initial: BrowserCookie[] = [] ) {
	let jar = [ ...initial ];
	const pageHandlers: Array< () => void > = [];
	const context = {
		addCookies: vi.fn( async ( cookies: BrowserCookie[] ) => {
			jar.push( ...cookies );
		} ),
		cookies: vi.fn( async () => jar ),
		pages: () => [],
		on: ( _event: string, watch: ( page: unknown ) => void ) =>
			watch( { on: ( _: string, handler: () => void ) => pageHandlers.push( handler ) } ),
	};
	return {
		context: context as unknown as BrowserContext,
		setCookies: ( next: BrowserCookie[] ) => ( jar = next ),
		load: () => pageHandlers.forEach( ( handler ) => handler() ),
	};
}

describe( 'diffCookies', () => {
	it( 'finds new, changed and removed cookies', () => {
		const before = [ cookie( 'kept', '1' ), cookie( 'changed', '1' ), cookie( 'gone', '1' ) ];
		const after = [ cookie( 'kept', '1' ), cookie( 'changed', '2' ), cookie( 'new', '1' ) ];

		expect( diffCookies( before, after ) ).toEqual( {
			set: [ cookie( 'changed', '2' ), cookie( 'new', '1' ) ],
			removed: [ cookie( 'gone', '1' ) ],
		} );
	} );
} );

describe( 'shareBrowserCookies', () => {
	afterEach( () => setBrowserCookieJar( undefined ) );

	it( "starts the context with the app's cookies and sends back what a page changes", async () => {
		const update = vi.fn();
		setBrowserCookieJar( { get: async () => [ cookie( 'session', 'app' ) ], update } );
		const { context, setCookies, load } = fakeContext();

		await shareBrowserCookies( context );

		expect( context.addCookies ).toHaveBeenCalledWith( [ cookie( 'session', 'app' ) ] );
		setCookies( [ cookie( 'session', 'agent' ) ] );
		load();
		await vi.waitFor( () =>
			expect( update ).toHaveBeenCalledWith( {
				set: [ cookie( 'session', 'agent' ) ],
				removed: [],
			} )
		);
	} );

	it( 'does not send back the cookies it was given', async () => {
		const update = vi.fn();
		setBrowserCookieJar( { get: async () => [ cookie( 'session', 'app' ) ], update } );
		const { context, load } = fakeContext();

		await shareBrowserCookies( context );
		load();
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

		expect( update ).not.toHaveBeenCalled();
	} );

	it( 'leaves the context alone when no app shares cookies', async () => {
		const { context } = fakeContext();

		await shareBrowserCookies( context );

		expect( context.addCookies ).not.toHaveBeenCalled();
	} );
} );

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

function fakeContext() {
	let jar: BrowserCookie[] = [];
	const onLoad: Array< () => void > = [];
	const context = {
		addCookies: vi.fn( async ( cookies: BrowserCookie[] ) => void jar.push( ...cookies ) ),
		cookies: async () => jar,
		pages: () => [ { on: ( _: string, handler: () => void ) => onLoad.push( handler ) } ],
		on: vi.fn(),
	};
	return {
		context: context as unknown as BrowserContext,
		setCookies: ( next: BrowserCookie[] ) => ( jar = next ),
		load: () => onLoad.forEach( ( handler ) => handler() ),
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

	it( "starts with the app's cookies and sends back only what a page changes", async () => {
		const update = vi.fn();
		setBrowserCookieJar( { get: async () => [ cookie( 'session', 'app' ) ], update } );
		const { context, setCookies, load } = fakeContext();

		await shareBrowserCookies( context );
		expect( context.addCookies ).toHaveBeenCalledWith( [ cookie( 'session', 'app' ) ] );

		load();
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
		expect( update ).not.toHaveBeenCalled();

		setCookies( [ cookie( 'session', 'agent' ) ] );
		load();
		await vi.waitFor( () =>
			expect( update ).toHaveBeenCalledWith( {
				set: [ cookie( 'session', 'agent' ) ],
				removed: [],
			} )
		);
	} );

	it( 'leaves the context alone when no app shares cookies', async () => {
		const { context } = fakeContext();

		await shareBrowserCookies( context );

		expect( context.addCookies ).not.toHaveBeenCalled();
	} );
} );

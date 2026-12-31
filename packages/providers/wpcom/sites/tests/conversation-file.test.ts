// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { wpcomSites } from '../index';

vi.mock( '../domains', async ( original ) => ( {
	...( await original< typeof import('../domains') >() ),
	findSite: async () => ( { id: 123, name: 'Bakery', url: 'https://bakery.test' } ),
} ) );

afterEach( () => vi.unstubAllGlobals() );

it( 'reads a chat’s file from the site only, without the account’s token', async () => {
	const send = vi.fn(
		async ( _url: string, _init: RequestInit ) =>
			new Response( 'png', { headers: { 'Content-Type': 'image/png' } } )
	);
	vi.stubGlobal( 'fetch', send );
	const read = ( url: string ) =>
		wpcomSites.action!( { token: 'secret' } as never, 'readConversationFile', {
			site: '123',
			url,
		} );
	const url = 'https://bakery.test/wp-content/uploads/menu.png';
	await expect( read( url ) ).resolves.toEqual( { data: 'cG5n', mediaType: 'image/png' } );
	expect( send ).toHaveBeenCalledExactlyOnceWith(
		url,
		expect.objectContaining( { redirect: 'error' } )
	);
	expect( send.mock.calls[ 0 ][ 1 ] ).not.toHaveProperty( 'headers' );
	await expect( read( 'https://other.test/menu.png' ) ).rejects.toThrow( 'couldn’t be read' );
	expect( send ).toHaveBeenCalledOnce();
} );

import { expect, it, vi } from 'vitest';
import { wpcomSites } from '../wpcom/sites';

it( 'reads a site organization with GET and returns null when unset or unsupported', async () => {
	const organization = { name: 'North team', sites: [ 'https://east.example' ] };
	const fetch = vi
		.spyOn( globalThis, 'fetch' )
		.mockResolvedValueOnce( Response.json( { body: { organization } } ) )
		.mockResolvedValueOnce( Response.json( { body: { organization: null } } ) )
		.mockResolvedValueOnce( Response.json( { body: { code: 'rest_ability_not_found' } } ) );
	try {
		const read = () => wpcomSites.action!( { token: 'test' }, 'getOrganization', { site: '1' } );
		await expect( read() ).resolves.toEqual( organization );
		await expect( read() ).resolves.toBeNull();
		await expect( read() ).resolves.toBeNull();
		const [ url, request ] = fetch.mock.calls[ 0 ];
		const { searchParams } = new URL( String( url ) );
		expect( request?.method ?? 'GET' ).toBe( 'GET' );
		expect( searchParams.get( 'path' ) ).toBe(
			'/wp-abilities/v1/abilities/agents/get-organization/run/'
		);
		expect( JSON.parse( searchParams.get( 'query' )! ) ).toEqual( {} );
	} finally {
		fetch.mockRestore();
	}
} );

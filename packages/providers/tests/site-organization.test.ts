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

const organization = { name: 'North team', sites: [ 'https://east.example' ] };
const save = { name: organization.name, sites: JSON.stringify( organization.sites ) };

it.each( [
	{
		label: 'saves',
		input: save,
		payload: organization,
		body: { organization },
		result: organization,
	},
	{
		label: 'deletes',
		input: { organization: 'null' },
		payload: { organization: null },
		body: { organization: null },
		result: null,
	},
	{
		label: 'explains a permission refusal',
		input: save,
		payload: organization,
		body: { code: 'rest_ability_cannot_execute' },
		message: 'Only an administrator of this site can change its organization.',
	},
	{
		label: 'explains a missing ability',
		input: save,
		payload: organization,
		body: { code: 'rest_ability_not_found' },
		message: 'Update the site’s Agents API to create an organization here.',
	},
] )( 'updateOrganization $label', async ( { input, payload, body, result, message } ) => {
	const fetch = vi.spyOn( globalThis, 'fetch' ).mockResolvedValueOnce( Response.json( { body } ) );
	try {
		const action = wpcomSites.action!( { token: 'test' }, 'updateOrganization', {
			site: '1',
			...input,
		} as Record< string, string > );
		if ( message ) await expect( action ).rejects.toThrow( message );
		else await expect( action ).resolves.toEqual( result );
		const [ , request ] = fetch.mock.calls[ 0 ];
		expect( request?.method ).toBe( 'POST' );
		const bridge = JSON.parse( String( request?.body ) );
		expect( bridge.path ).toBe( '/wp-abilities/v1/abilities/agents/update-organization/run/' );
		expect( JSON.parse( bridge.body ) ).toEqual( { input: payload } );
	} finally {
		fetch.mockRestore();
	}
} );

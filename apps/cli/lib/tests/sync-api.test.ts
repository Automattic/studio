import { afterEach, expect, it, vi } from 'vitest';
import { fetchSyncableSites, wpcomSites } from 'cli/lib/sync-api';

vi.mock( 'wpcom', () => ( { default: () => ( { req: { get } } ) } ) );

const icon = 'https://example.com/avatar.png';
const get = vi.fn().mockResolvedValue( {
	sites: [
		{
			ID: 42,
			name: 'Example',
			URL: 'https://example.com',
			is_deleted: false,
			is_wpcom_atomic: true,
			capabilities: { manage_options: true },
			site_agent: true,
			site_agent_name: 'Example agent',
			site_agent_icon: icon,
		},
	],
} );

afterEach( () => {
	vi.unstubAllGlobals();
} );

it( 'lists sync targets without requesting or downloading agent icons', async () => {
	const fetch = vi.fn();
	vi.stubGlobal( 'fetch', fetch );

	const [ site ] = await fetchSyncableSites( 'token', { planRequired: false } );

	expect( fetch ).not.toHaveBeenCalled();
	expect( get.mock.calls[ 0 ][ 1 ].fields ).not.toContain( 'site_agent_icon' );
	expect( site.syncSupport ).toBe( 'syncable' );
	expect( site.agents ).toEqual( [ { id: 'site-agent', name: 'Example agent' } ] );
} );

it( 'still embeds agent icons for the account site list', async () => {
	vi.stubGlobal(
		'fetch',
		vi
			.fn()
			.mockResolvedValue( new Response( 'icon', { headers: { 'content-type': 'image/png' } } ) )
	);

	const [ site ] = await wpcomSites.list( { token: 'token' } );

	expect( get.mock.calls[ 0 ][ 1 ].fields ).toContain( 'site_agent_icon' );
	expect( site.agents?.[ 0 ].icon ).toBe( 'data:image/png;base64,aWNvbg==' );
} );

import { expect, it } from 'vitest';
import { parseWpcomSites } from './wpcom-sites';

it( 'uses the WordPress.com A2A endpoint and agent metadata only when an agent is enabled', () => {
	const sites = parseWpcomSites(
		{
			sites: [
				{
					ID: 42,
					URL: 'https://example.wordpress.com',
					name: 'Example',
					site_agent: true,
					site_agent_name: 'Helper',
					site_agent_icon: 'https://example.com/helper.png',
				},
				{
					ID: 43,
					URL: 'https://no-agent.wordpress.com',
					site_agent: false,
					site_agent_name: 'Unused',
				},
				{ ID: 44 },
				{ name: 'No ID' },
			],
		},
		12
	);
	expect( sites ).toHaveLength( 3 );
	expect( sites[ 0 ] ).toMatchObject( {
		id: 42,
		provider: 'wpcom',
		accountId: 12,
		host: 'example.wordpress.com',
		name: 'Example',
		agent: {
			endpoint: 'https://public-api.wordpress.com/wpcom/v2/sites/42/ai/agent/site-agent',
			name: 'Helper',
			iconUrl: 'https://example.com/helper.png',
		},
	} );
	expect( sites[ 1 ].agent ).toBeUndefined();
	expect( sites[ 2 ] ).toMatchObject( { name: 'Site 44', agent: undefined } );
} );

import { beforeEach, describe, expect, it } from 'vitest';
import { rememberVisit } from '@/features/sidebar';
import { indexRoute } from './index';
import type { AiSessionSummary, SiteDetails } from '@/data/core';

function createSite( overrides: Partial< SiteDetails > = {} ): SiteDetails {
	return {
		id: 'site-1',
		name: 'Site One',
		path: '/Users/example/Studio/site-one',
		port: 8881,
		running: false,
		phpVersion: '8.3',
		...overrides,
	};
}

function createSession( overrides: Partial< AiSessionSummary > = {} ): AiSessionSummary {
	return {
		id: 'session-1',
		filePath: '/tmp/session.jsonl',
		createdAt: '2026-06-26T11:00:00.000Z',
		updatedAt: '2026-06-26T11:00:00.000Z',
		ownerSiteId: 'site-1',
		ownerSitePath: '/Users/example/Studio/site-one',
		ownerSiteName: 'Site One',
		eventCount: 1,
		firstPrompt: 'Existing message',
		...overrides,
	};
}

async function runBeforeLoad(
	sites: SiteDetails[] | Error,
	sessions: AiSessionSummary[],
	search: Record< string, string > = {},
	connected = false,
	inSidebar = true
) {
	const context = {
		queryClient: {
			fetchQuery: async ( { queryFn }: { queryFn: () => unknown } ) => queryFn(),
			ensureQueryData: async () => ( { multiplayer: false } ),
		},
		connector: {
			capabilities: {},
			getSites: async () => {
				if ( sites instanceof Error ) throw sites;
				return sites;
			},
			getSessions: async () => sessions,
			getAuthUser: async () => ( connected ? { id: 1 } : null ),
			getAiSettings: async () => undefined,
			listAccountSites: async ( provider: string ) =>
				connected && provider === 'wpcom'
					? [
							{
								id: 42,
								inSidebar,
								name: 'Live',
								url: 'https://live.example',
								syncSupport: 'syncable',
							},
					  ]
					: [],
		},
	};
	try {
		await indexRoute.options.beforeLoad?.( { context, search } as never );
	} catch ( thrown ) {
		return (
			thrown as {
				options: {
					to: string;
					params?: Record< string, string >;
					search?: Record< string, string >;
				};
			}
		 ).options;
	}
	throw new Error( 'Expected beforeLoad to throw a redirect' );
}

describe( 'indexRoute.beforeLoad', () => {
	beforeEach( () => {
		window.localStorage.clear();
	} );

	it( 'lands on the empty workspace, which offers Add site, keeping Settings open', async () => {
		const redirect = await runBeforeLoad( [], [], { settings: 'general' } );
		expect( redirect.to ).toBe( '/sites' );
		expect( redirect.search ).toEqual( { settings: 'general' } );
	} );

	it( 'lands on the empty workspace, without Add site, when the sites fail to load', async () => {
		const redirect = await runBeforeLoad( new Error( 'CLI failed' ), [] );
		expect( redirect ).toMatchObject( { to: '/sites', search: {} } );
	} );

	it( 'keeps Settings open across the redirect', async () => {
		const redirect = await runBeforeLoad( [ createSite() ], [ createSession() ], {
			settings: 'general',
		} );
		expect( redirect ).toMatchObject( {
			to: '/sessions/$sessionId',
			search: { settings: 'general' },
		} );
	} );

	it( "redirects to the last visited site's newest active session", async () => {
		rememberVisit( 'site-2' );
		const redirect = await runBeforeLoad(
			[ createSite(), createSite( { id: 'site-2', path: '/Users/example/Studio/site-two' } ) ],
			[
				createSession(),
				createSession( { id: 'session-2', ownerSiteId: 'site-2', archived: true } ),
				createSession( { id: 'session-3', ownerSiteId: 'site-2' } ),
			]
		);
		expect( redirect.to ).toBe( '/sessions/$sessionId' );
		expect( redirect.params ).toEqual( { sessionId: 'session-3' } );
	} );

	it( 'reopens the chat last open in the site, unless it was archived since', async () => {
		const sites = [
			createSite(),
			createSite( { id: 'site-2', path: '/Users/example/Studio/site-two' } ),
		];
		rememberVisit( 'site-2', 'session-2' );
		const sessions = [
			createSession( { id: 'session-3', ownerSiteId: 'site-2' } ),
			createSession( { id: 'session-2', ownerSiteId: 'site-2' } ),
		];
		expect( ( await runBeforeLoad( sites, sessions ) ).params ).toEqual( {
			sessionId: 'session-2',
		} );

		sessions[ 1 ].archived = true;
		expect( ( await runBeforeLoad( sites, sessions ) ).params ).toEqual( {
			sessionId: 'session-3',
		} );
	} );

	it( 'falls back to the top site in sidebar order when the last visited site was deleted', async () => {
		rememberVisit( 'deleted-site' );
		const redirect = await runBeforeLoad(
			[
				createSite(),
				createSite( { id: 'site-2', path: '/Users/example/Studio/site-two', sortOrder: 1000 } ),
			],
			[ createSession(), createSession( { id: 'session-2', ownerSiteId: 'site-2' } ) ]
		);
		expect( redirect.to ).toBe( '/sessions/$sessionId' );
		expect( redirect.params ).toEqual( { sessionId: 'session-2' } );
	} );

	it( 'falls back to the top site in sidebar order, not fetch order, when nothing is stored', async () => {
		const redirect = await runBeforeLoad(
			[
				createSite(),
				createSite( { id: 'site-2', path: '/Users/example/Studio/site-two', sortOrder: 1000 } ),
			],
			[ createSession(), createSession( { id: 'session-2', ownerSiteId: 'site-2' } ) ]
		);
		expect( redirect.to ).toBe( '/sessions/$sessionId' );
		expect( redirect.params ).toEqual( { sessionId: 'session-2' } );
	} );

	it( 'redirects to a new session when the target site has no active sessions', async () => {
		rememberVisit( 'site-2' );
		const redirect = await runBeforeLoad(
			[ createSite(), createSite( { id: 'site-2', path: '/Users/example/Studio/site-two' } ) ],
			[
				createSession(),
				createSession( { id: 'session-2', ownerSiteId: 'site-2', archived: true } ),
			]
		);
		expect( redirect.to ).toBe( '/sites/$siteId/new' );
		expect( redirect.params ).toEqual( { siteId: 'site-2' } );
	} );

	it( 'does not open an account site until it has been added, even after a previous visit', async () => {
		rememberVisit( 'wpcom:42' );
		expect( await runBeforeLoad( [], [], {}, true, false ) ).toMatchObject( { to: '/sites' } );
	} );

	it( 'returns to the live site last visited', async () => {
		rememberVisit( 'wpcom:42', 'live-chat' );
		const redirect = await runBeforeLoad(
			[ createSite() ],
			[ createSession( { id: 'live-chat', ownerSiteId: 'wpcom:42', ownerSitePath: undefined } ) ],
			{},
			true
		);
		expect( redirect ).toMatchObject( {
			to: '/sessions/$sessionId',
			params: { sessionId: 'live-chat' },
		} );
	} );

	it( 'opens a live site when it is the only available site', async () => {
		const redirect = await runBeforeLoad( [], [], {}, true );
		expect( redirect ).toMatchObject( {
			to: '/sites/$siteId/new',
			params: { siteId: 'wpcom:42' },
		} );
	} );

	it( 'falls back to local sites when the last live site is unavailable', async () => {
		rememberVisit( 'wpcom:42', 'live-chat' );
		const redirect = await runBeforeLoad( [ createSite() ], [ createSession() ] );
		expect( redirect ).toMatchObject( {
			to: '/sessions/$sessionId',
			params: { sessionId: 'session-1' },
		} );
	} );
} );

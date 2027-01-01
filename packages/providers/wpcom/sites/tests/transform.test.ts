import { describe, it, expect, vi } from 'vitest';
import { wpcomClient } from '../../api';
import { wpcomProvider } from '../../descriptor';
import { fetchSyncableSites } from '../api';
import { withWpcomDetails } from '../site';
import { transformSitesResponse } from '../transform';

vi.mock( '../../api' );

// WordPress.com only returns options.software_version for Atomic/Jetpack
// sites. Simple sites — which includes Business plans that have not yet been
// transferred to Atomic, plus Free/Personal plans — omit it entirely.
function simpleBusinessSite() {
	return {
		ID: 1,
		name: 'Simple Business',
		URL: 'https://simplebusiness.wordpress.com',
		is_wpcom_atomic: false,
		jetpack: false,
		is_deleted: false,
		is_a8c: false,
		hosting_provider_guess: 'automattic',
		capabilities: { manage_options: true },
		plan: {
			features: { active: [ 'studio-sync' ] },
			product_id: 1008,
			product_name_short: 'Business',
			product_slug: 'business-bundle',
		},
		options: { created_at: '2021-11-17T16:23:55+00:00' },
	};
}

function freeSite() {
	return {
		...simpleBusinessSite(),
		ID: 2,
		name: 'Free',
		URL: 'https://free.wordpress.com',
		plan: {
			features: { active: [] as string[] },
			product_id: 1,
			product_name_short: 'Free',
			product_slug: 'free_plan',
			is_free: true,
		},
	};
}

function atomicSite() {
	return {
		ID: 3,
		name: 'Atomic',
		URL: 'https://atomic.wordpress.com',
		is_wpcom_atomic: true,
		jetpack: true,
		is_deleted: false,
		is_a8c: false,
		capabilities: { manage_options: true },
		plan: {
			features: { active: [ 'studio-sync' ] },
			product_id: 1008,
			product_name_short: 'Business',
			product_slug: 'business-bundle',
		},
		options: { created_at: '2021-11-17T16:23:55+00:00', software_version: '6.5' },
	};
}

it( 'requests and preserves channel access separately from bot access', async () => {
	const get = vi.fn().mockResolvedValue( {
		sites: [
			{ ...atomicSite(), site_agent: false, site_agent_channels: true },
			{ ...atomicSite(), ID: 4, site_agent_channels: false },
			{ ...atomicSite(), ID: 5, site_agent_channels: 'true' },
			{ ...atomicSite(), ID: 6 },
		],
	} );
	vi.mocked( wpcomClient ).mockReturnValue( { req: { get } } as never );

	const sites = await fetchSyncableSites( 'token' );
	expect( get.mock.calls[ 0 ][ 1 ].fields.split( ',' ) ).toContain( 'site_agent_channels' );
	expect( sites.map( ( site ) => site.hasChannels ) ).toEqual( [
		true,
		false,
		undefined,
		undefined,
	] );
	expect( sites[ 0 ].agents ).toBeUndefined();
} );

describe( 'transformSitesResponse', () => {
	it.each( [
		[ { site_agent: false }, undefined ],
		[ {}, undefined ],
		[ { site_agent: true }, [ { id: 'site-agent', name: 'Site agent' } ] ],
		[
			{
				site_agent: true,
				site_agent_name: 'Franklin Jr.',
				site_agent_icon: 'https://example.com/avatar.png',
			},
			[ { id: 'site-agent', name: 'Franklin Jr.', icon: 'https://example.com/avatar.png' } ],
		],
		[
			{
				site_agent: true,
				site_agent_models: [
					{ id: 'strong', name: 'Claude Opus 5.5' },
					{ id: 'fast', name: 'Claude Haiku 5.5' },
				],
				site_agent_default_model: 'strong',
			},
			[
				{
					id: 'site-agent',
					name: 'Site agent',
					models: [
						{ id: 'strong', name: 'Claude Opus 5.5' },
						{ id: 'fast', name: 'Claude Haiku 5.5' },
					],
					defaultModel: 'strong',
				},
			],
		],
	] )(
		'lists the site agent, by its name when it has one, with the models it offers (%o)',
		( fields, agents ) => {
			const [ site ] = transformSitesResponse( [ { ...atomicSite(), ...fields } ] );
			expect( site.agents ).toEqual( agents );
		}
	);

	it.each( [
		{ plan: { ...simpleBusinessSite().plan, is_free: false }, paid: true },
		{ plan: { ...simpleBusinessSite().plan, is_free: false, expired: true }, paid: false },
		{ plan: freeSite().plan, paid: false },
		{ plan: simpleBusinessSite().plan, paid: undefined },
		{ plan: undefined, paid: undefined },
	] )( 'derives paid status from the active plan: $paid', ( { plan, paid } ) => {
		const [ site ] = transformSitesResponse( [
			{
				...simpleBusinessSite(),
				plan,
				launch_status: 'unlaunched',
				is_private: true,
			},
		] );
		expect( site.hasPaidPlan ).toBe( paid );
		expect( site.visibility ).toBe( 'private' );
		expect( site.launchStatus ).toBe( 'unlaunched' );
	} );

	it( 'preserves launch and visibility state independently from a paid plan', () => {
		const [ site ] = transformSitesResponse( [
			{
				...simpleBusinessSite(),
				launch_status: 'unlaunched',
				is_coming_soon: true,
				is_private: false,
			},
		] );
		expect( site ).toMatchObject( {
			launchStatus: 'unlaunched',
			visibility: 'coming-soon',
		} );
		const [ legacy ] = transformSitesResponse( [ simpleBusinessSite() ] );
		expect( legacy.launchStatus ).toBeUndefined();
	} );

	it( 'keeps a site whose launch and visibility fields have unexpected types', () => {
		const result = transformSitesResponse( [
			{
				...atomicSite(),
				is_wpcom_atomic: false,
				hosting_provider_guess: 'pressable',
				launch_status: false,
				is_coming_soon: 0,
				is_private: null,
			},
		] );

		expect( result ).toHaveLength( 1 );
		expect( result[ 0 ] ).toMatchObject( { isPressable: true, syncSupport: 'syncable' } );
		expect( result[ 0 ].launchStatus ).toBe( 'launched' );
		expect( result[ 0 ].visibility ).toBeUndefined();
	} );
	it( 'asks for hosting features before the agent works live on a site without them', () => {
		const [ atomic, simple, pressable ] = transformSitesResponse( [
			atomicSite(),
			simpleBusinessSite(),
			{ ...atomicSite(), ID: 4, hosting_provider_guess: 'pressable' },
		] );
		const liveIssue = wpcomProvider.sites!.liveIssue!;

		expect( atomic.hostingFeatures ).toBe( true );
		expect( liveIssue( atomic ) ).toBeUndefined();
		expect( liveIssue( pressable ) ).toBeUndefined();
		expect( liveIssue( simple ) ).toMatchObject( {
			link: {
				url: 'https://my.wordpress.com/sites/simplebusiness.wordpress.com?activate-hosting=true',
			},
		} );
	} );

	it( 'retains Simple sites whose options omit software_version and classifies them', () => {
		const result = transformSitesResponse( [ simpleBusinessSite(), freeSite() ] );

		expect( result ).toHaveLength( 2 );
		expect( result.find( ( s ) => s.id === 1 )?.syncSupport ).toBe( 'needs-transfer' );
		expect( result.find( ( s ) => s.id === 2 )?.syncSupport ).toBe( 'needs-upgrade' );
	} );

	it( 'reports software_version as wpVersion when present, undefined when omitted', () => {
		const result = transformSitesResponse( [ atomicSite(), simpleBusinessSite() ] );

		expect( result.find( ( s ) => s.id === 3 )?.wpVersion ).toBe( '6.5' );
		expect( result.find( ( s ) => s.id === 1 )?.wpVersion ).toBeUndefined();
	} );

	it.each( [
		{
			name: 'unpaid Atomic',
			site: { ...atomicSite(), plan: freeSite().plan },
			pushNeedsUpgrade: true,
		},
		{ name: 'Atomic with the sync feature', site: atomicSite(), pushNeedsUpgrade: false },
		{
			name: 'Pressable without a plan',
			site: {
				...atomicSite(),
				is_wpcom_atomic: false,
				hosting_provider_guess: 'pressable',
				plan: undefined,
			},
			pushNeedsUpgrade: false,
		},
	] )( 'allows pulling from $name and reports push eligibility', ( { site, pushNeedsUpgrade } ) => {
		const [ result ] = transformSitesResponse( [ site ], { planRequired: false } );

		expect( result ).toMatchObject( { syncSupport: 'syncable', pushNeedsUpgrade } );
	} );

	it( 'omits only the icon when the server supplies it despite the opt-out', () => {
		const site = {
			...atomicSite(),
			site_agent: true,
			site_agent_name: 'Example agent',
			site_agent_icon: 'https://example.com/avatar.png',
			site_agent_models: [ { id: 'example', name: 'Example' } ],
			site_agent_default_model: 'example',
		};
		const [ result ] = transformSitesResponse( [ site ], { includeAgentIcons: false } );

		expect( result.agents ).toEqual( [
			{
				id: 'site-agent',
				name: site.site_agent_name,
				models: site.site_agent_models,
				defaultModel: site.site_agent_default_model,
			},
		] );
	} );

	it( 'marks staging sites by their own flag', () => {
		const result = transformSitesResponse( [
			atomicSite(),
			{ ...atomicSite(), ID: 4, is_wpcom_staging_site: true },
		] );

		expect( result.map( ( site ) => [ site.id, site.isStaging ] ) ).toEqual( [
			[ 3, false ],
			[ 4, true ],
		] );
	} );
} );

describe( 'withWpcomDetails', () => {
	it( 'takes account details while preserving sync times and usable stored URLs', () => {
		const atomic = { ...simpleBusinessSite(), ID: 3, is_wpcom_atomic: true, jetpack: true };
		const [ business, free ] = transformSitesResponse( [ atomic, freeSite() ] );
		const stored = ( id: number ) => ( {
			...business,
			id,
			localSiteId: 'local',
			name: 'Old name',
			syncSupport: 'already-connected' as const,
			lastPushTimestamp: '2026-10-01T09:00:00.000Z',
		} );

		const [ renamed, downgraded, gone ] = withWpcomDetails(
			[ stored( business.id ), stored( free.id ), stored( 99 ) ],
			[ business, free ]
		);

		expect( renamed ).toMatchObject( {
			name: 'Simple Business',
			localSiteId: 'local',
			syncSupport: 'already-connected',
			lastPushTimestamp: '2026-10-01T09:00:00.000Z',
		} );
		expect( downgraded.syncSupport ).toBe( 'needs-upgrade' );
		expect( gone ).toMatchObject( {
			id: 99,
			name: 'Old name',
			url: business.url,
			syncSupport: 'deleted',
		} );
		const [ invalidUrl ] = withWpcomDetails(
			[ stored( business.id ) ],
			[ { ...business, url: '' } ]
		);
		expect( invalidUrl.url ).toBe( business.url );
	} );
} );

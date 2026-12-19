import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getConfigPath, updateConfig, readConfig } from '@studio/common/lib/config/store';
import { isAnalyticsOptedOut } from '@studio/common/lib/install';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import {
	readAgentAutoMode,
	readUserPreferences,
	userPreferencesPatchSchema,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';

let configDir: string;

const writePreferences = ( preferences: object ) =>
	writeFileSync( getConfigPath(), JSON.stringify( { version: 1, preferences } ) );

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-prefs-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
	writePreferences( { preferredEditor: 'vscode', colorScheme: 'dark', newSiteBehavior: 'blank' } );
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'records each preference the patch changes, and only those', async () => {
	const recordTracksEvent = vi.fn().mockResolvedValue( undefined );

	await writeUserPreferences(
		{ editor: 'vscode', colorScheme: 'light', defaultSiteDirectory: configDir },
		{ sitesRoot: configDir, recordTracksEvent }
	);

	expect( recordTracksEvent.mock.calls ).toEqual( [
		[ TRACKS_EVENTS.SETTING_APPEARANCE_CHANGE, { mode: 'light', surface: 'settings' } ],
	] );
} );

it( 'records the analytics toggle while analytics is on', async () => {
	const optedOutWhenRecorded: boolean[] = [];
	const recordTracksEvent = vi.fn( async () => {
		optedOutWhenRecorded.push( await isAnalyticsOptedOut() );
	} );

	await writeUserPreferences(
		{ analyticsEnabled: false, surface: 'onboarding' },
		{ sitesRoot: configDir, recordTracksEvent }
	);
	await writeUserPreferences(
		{ analyticsEnabled: true },
		{ sitesRoot: configDir, recordTracksEvent }
	);

	expect( recordTracksEvent ).toHaveBeenNthCalledWith( 1, TRACKS_EVENTS.SETTING_TELEMETRY_CHANGE, {
		status: 'off',
		surface: 'onboarding',
	} );
	expect( optedOutWhenRecorded ).toEqual( [ false, false ] );
} );

it( 'starts with WordPress.com models pinned and keeps a saved selection, including no pins', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).pinnedModels ).toEqual( [
		'wpcom:fast',
		'wpcom:balanced',
		'wpcom:strong',
	] );
	const unpin = ( key: string ) =>
		writeUserPreferences( { pinnedModelChange: { key, pinned: false } }, context );
	await Promise.all( [
		unpin( 'wpcom:balanced' ),
		writeUserPreferences( { pinnedModelChange: { key: 'local-llm:test', pinned: true } }, context ),
	] );
	await writeUserPreferences(
		{ pinnedModelChange: { order: [ 'wpcom:strong', 'wpcom:balanced', 'wpcom:fast' ] } },
		context
	);
	expect( ( await readUserPreferences( context ) ).pinnedModels ).toEqual( [
		'wpcom:strong',
		'wpcom:fast',
		'local-llm:test',
	] );
	await Promise.all( [ 'wpcom:strong', 'wpcom:fast', 'local-llm:test' ].map( unpin ) );
	expect( ( await readUserPreferences( context ) ).pinnedModels ).toEqual( [] );
} );

it( 'keeps pins saved by earlier preview builds when a pin changes', async () => {
	writePreferences( { favoriteModels: [ 'wpcom:strong' ] } );
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).pinnedModels ).toEqual( [ 'wpcom:strong' ] );
	await writeUserPreferences( { pinnedModelChange: { key: 'wpcom:fast', pinned: true } }, context );
	expect( ( await readConfig() ).preferences ).toEqual( {
		pinnedModels: [ 'wpcom:strong', 'wpcom:fast' ],
	} );
} );

it( 'saves each pinned effort independently and can restore the server default', async () => {
	const context = { sitesRoot: configDir };
	const save = ( key: string, level: 'high' | 'off' | null ) =>
		writeUserPreferences( { pinnedEffortChange: { key, level } }, context );
	await Promise.all( [ save( 'anthropic:a', 'high' ), save( 'local:b', 'off' ) ] );
	expect( ( await readUserPreferences( context ) ).pinnedModelEfforts ).toEqual( {
		'anthropic:a': 'high',
		'local:b': 'off',
	} );
	await save( 'local:b', null );
	expect( ( await readUserPreferences( context ) ).pinnedModelEfforts ).toEqual( {
		'anthropic:a': 'high',
	} );
} );
it( 'keeps the sidebar preferences, which default to recent chats shown and sites folding', async () => {
	const context = { sitesRoot: configDir, installedApps: {} as never };
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarChatOrder: {},
		showRecentChats: true,
		autoCollapseSites: true,
	} );

	await writeUserPreferences(
		{
			sidebarSiteNameChange: { siteId: 'wpcom:7', name: 'Bakery draft' },
			sidebarChatOrder: { 'site-1': [ 'chat-2', 'chat-1' ] },
			showRecentChats: false,
			autoCollapseSites: false,
		},
		{ sitesRoot: configDir }
	);

	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarSiteNames: { 'wpcom:7': 'Bakery draft' },
		sidebarChatOrder: { 'site-1': [ 'chat-2', 'chat-1' ] },
		showRecentChats: false,
		autoCollapseSites: false,
	} );
} );

it( 'keeps concurrent sidebar renames independent when saving and resetting', async () => {
	const context = { sitesRoot: configDir, installedApps: {} as never };
	const rename = ( siteId: string, name: string | null ) =>
		writeUserPreferences(
			userPreferencesPatchSchema.parse( { sidebarSiteNameChange: { siteId, name } } ),
			context
		);
	await Promise.all( [ rename( 'wpcom:7', 'First' ), rename( 'wpcom:8', 'Second' ) ] );
	expect( ( await readUserPreferences( context ) ).sidebarSiteNames ).toEqual( {
		'wpcom:7': 'First',
		'wpcom:8': 'Second',
	} );
	await rename( 'wpcom:7', null );
	expect( ( await readUserPreferences( context ) ).sidebarSiteNames ).toEqual( {
		'wpcom:8': 'Second',
	} );
} );

it( 'keeps Live sections and their order separate from Local', async () => {
	const context = { sitesRoot: configDir };
	const local = { id: 'clients', name: 'Clients', siteIds: [ 'local' ] };
	writePreferences( {
		sidebarSections: [ local ],
		sidebarGroupOrder: [ 'sites' ],
		sidebarPins: [ 'site:wpcom:42' ],
	} );
	await writeUserPreferences(
		userPreferencesPatchSchema.parse( {
			sidebarLiveSectionChange: { type: 'create', sectionId: 'remote-clients', name: 'Clients' },
			sidebarLiveGroupOrder: [ 'remote', 'custom-remote-clients' ],
		} ),
		context
	);
	await writeUserPreferences(
		{
			sidebarLiveSectionChange: {
				type: 'moveSites',
				siteIds: [ 'wpcom:42' ],
				sectionId: 'remote-clients',
			},
		},
		context
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarLiveSections: [ { id: 'remote-clients', name: 'Clients', siteIds: [ 'wpcom:42' ] } ],
		sidebarLiveGroupOrder: [ 'remote', 'custom-remote-clients' ],
		sidebarSections: [ local ],
		sidebarGroupOrder: [ 'sites' ],
		sidebarPins: [],
	} );
} );

it( 'keeps concurrent site pins', async () => {
	const context = { sitesRoot: configDir };
	writePreferences( { sidebarPins: [ 'chat:existing' ] } );
	const pin = ( key: string ) =>
		writeUserPreferences( userPreferencesPatchSchema.parse( { sidebarPinToAdd: key } ), context );
	await Promise.all( [ pin( 'site:first' ), pin( 'site:second' ) ] );
	await pin( 'site:first' );
	const { sidebarPins } = await readUserPreferences( context );
	expect( sidebarPins[ 0 ] ).toBe( 'chat:existing' );
	expect( [ ...sidebarPins ].sort() ).toEqual( [ 'chat:existing', 'site:first', 'site:second' ] );
} );

it( 'places a newly created site without overwriting section edits made during creation', async () => {
	const context = { sitesRoot: configDir };
	writePreferences( {
		sidebarSections: [ { id: 'client', name: 'Original name', siteIds: [ 'existing' ] } ],
	} );
	const placement = userPreferencesPatchSchema.parse( {
		sidebarSectionChange: { type: 'moveSites', sectionId: 'client', siteIds: [ 'new' ] },
	} );

	await writeUserPreferences(
		{ sidebarSectionChange: { type: 'rename', sectionId: 'client', name: 'New name' } },
		context
	);
	await writeUserPreferences( placement, context );
	expect( ( await readUserPreferences( context ) ).sidebarSections ).toEqual( [
		{
			id: 'client',
			name: 'New name',
			siteIds: [ 'existing', 'new' ],
			siteSort: 'manual',
			chatSort: 'updated',
		},
	] );

	await writeUserPreferences(
		{ sidebarSectionChange: { type: 'delete', sectionId: 'client' } },
		context
	);
	await writeUserPreferences( placement, context );
	expect( ( await readUserPreferences( context ) ).sidebarSections ).toEqual( [] );
} );

it( 'ignores the retired Add site opening preference in saved settings and patches', async () => {
	const preferences = await readUserPreferences( { sitesRoot: configDir } );
	expect( preferences ).not.toHaveProperty( 'newSiteBehavior' );
	expect( userPreferencesPatchSchema.parse( { newSiteBehavior: 'blank' } ) ).toEqual( {} );
} );

it( 'keeps the appearance tint, falling back to the defaults for unset or invalid values', async () => {
	const context = { sitesRoot: configDir, installedApps: {} as never };
	expect( await readUserPreferences( context ) ).toMatchObject( {
		accentColor: '#3858e9',
		tintIntensity: 0,
		contrast: 0,
	} );

	await writeUserPreferences(
		{ accentColor: '#069E08', tintIntensity: 20, contrast: 45 },
		{ sitesRoot: configDir }
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		accentColor: '#069e08',
		tintIntensity: 20,
		contrast: 45,
	} );

	writePreferences( { accentColor: 'green', tintIntensity: 140, contrast: -1 } );
	expect( await readUserPreferences( context ) ).toMatchObject( {
		accentColor: '#3858e9',
		tintIntensity: 0,
		contrast: 0,
	} );
} );

it( 'rejects an accent color that is not a hex color', () => {
	expect( userPreferencesPatchSchema.safeParse( { accentColor: 'red' } ).success ).toBe( false );
	expect( userPreferencesPatchSchema.safeParse( { tintIntensity: 101 } ).success ).toBe( false );
} );

it( 'persists sidebar sort choices independently of manual arrangements', async () => {
	const context = { sitesRoot: configDir };
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarPinnedSort: 'type',
		sidebarSiteSort: 'manual',
		sidebarChatSort: 'updated',
	} );
	await writeUserPreferences( { sidebarChatOrder: { site: [ 'old', 'new' ] } }, context );
	expect( ( await readUserPreferences( context ) ).sidebarChatSort ).toBe( 'manual' );
	await writeUserPreferences(
		{ sidebarPinnedSort: 'manual', sidebarSiteSort: 'status', sidebarChatSort: 'updated' },
		context
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarPinnedSort: 'manual',
		sidebarSiteSort: 'status',
		sidebarChatSort: 'updated',
		sidebarChatOrder: { site: [ 'old', 'new' ] },
	} );
	await writeUserPreferences(
		{ sidebarPinnedSort: null, sidebarSiteSort: null, sidebarChatSort: null },
		context
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarPinnedSort: 'type',
		sidebarSiteSort: 'manual',
		sidebarChatSort: 'manual',
	} );
} );

it( 'rejects invalid sort choices and recovers invalid stored values', async () => {
	for ( const key of [ 'sidebarPinnedSort', 'sidebarSiteSort', 'sidebarChatSort' ] ) {
		expect( userPreferencesPatchSchema.safeParse( { [ key ]: 'invalid' } ).success ).toBe( false );
	}
	writePreferences( {
		sidebarPinnedSort: 'invalid',
		sidebarSiteSort: 'invalid',
		sidebarChatSort: 'invalid',
	} );
	expect( await readUserPreferences( { sitesRoot: configDir } ) ).toMatchObject( {
		sidebarPinnedSort: 'type',
		sidebarSiteSort: 'manual',
		sidebarChatSort: 'updated',
	} );
} );

it( 'opens chat on site start by default and persists the opt-out', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).openChatOnSiteStart ).toBe( true );
	await writeUserPreferences(
		userPreferencesPatchSchema.parse( { openChatOnSiteStart: false } ),
		context
	);
	expect( ( await readUserPreferences( context ) ).openChatOnSiteStart ).toBe( false );
	await writeUserPreferences( { openChatOnSiteStart: null }, context );
	expect( ( await readUserPreferences( context ) ).openChatOnSiteStart ).toBe( true );
} );

it( 'pulls with a Jetpack Backup unless STUDIO_ENABLE_PULL_REPRINT is set', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).reprintPull ).toBeUndefined();
	expect( usesReprintPull( '123' ) ).toBe( false );

	vi.stubEnv( 'STUDIO_ENABLE_PULL_REPRINT', '1' );
	expect( ( await readUserPreferences( context ) ).reprintPull ).toBe( true );
	expect( usesReprintPull( '123' ) ).toBe( true );
	expect( usesReprintPull( 'spacefast:456' ) ).toBe( false );

	await writeUserPreferences( userPreferencesPatchSchema.parse( { reprintPull: false } ), context );

	expect( ( await readUserPreferences( context ) ).reprintPull ).toBe( false );
	expect( usesReprintPull( '123' ) ).toBe( false );
	vi.unstubAllEnvs();
} );

it( 'saves and clears the browser preference without changing the editor', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).browser ).toBeNull();
	await writeUserPreferences( { browser: 'chrome' }, context );
	expect( await readUserPreferences( context ) ).toMatchObject( {
		browser: 'chrome',
		editor: 'vscode',
	} );
	await writeUserPreferences( { browser: null }, context );
	expect( ( await readUserPreferences( context ) ).browser ).toBeNull();
	expect( userPreferencesPatchSchema.safeParse( { browser: 'unknown' } ).success ).toBe( false );
} );

it( 'keeps annotation batching on by default and persists it across preference reads', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).batchAnnotations ).toBe( true );
	await writeUserPreferences(
		userPreferencesPatchSchema.parse( { batchAnnotations: false } ),
		context
	);
	expect( ( await readUserPreferences( context ) ).batchAnnotations ).toBe( false );
	await writeUserPreferences( { batchAnnotations: null }, context );
	expect( ( await readUserPreferences( context ) ).batchAnnotations ).toBe( true );
} );

it( 'asks before Studio Code’s destructive actions until Auto is turned on, from any front end', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).agentAutoMode ).toBe( false );
	expect( await readAgentAutoMode() ).toBe( false );
	await updateConfig( ( { sessions } ) => {
		sessions.skip = { skipConfirmations: true };
		sessions.ask = { skipConfirmations: false };
	} );
	expect( await readAgentAutoMode( 'skip' ) ).toBe( true );
	expect( await readAgentAutoMode( 'ask' ) ).toBe( false );
	expect( await readAgentAutoMode( 'other' ) ).toBe( false );

	await writeUserPreferences(
		userPreferencesPatchSchema.parse( { agentAutoMode: true } ),
		context
	);
	expect( await readAgentAutoMode() ).toBe( true );
	expect( await readAgentAutoMode( 'ask' ) ).toBe( false );
	expect( await readAgentAutoMode( 'other' ) ).toBe( true );
	await writeUserPreferences( { agentAutoMode: null }, context );
	expect( ( await readUserPreferences( context ) ).agentAutoMode ).toBe( false );
} );

it( 'keeps checkpoints on until turned off', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).checkpointsEnabled ).toBe( true );

	await writeUserPreferences( { checkpointsEnabled: false }, context );
	expect( ( await readUserPreferences( context ) ).checkpointsEnabled ).toBe( false );

	await writeUserPreferences( { checkpointsEnabled: null }, context );
	expect( ( await readUserPreferences( context ) ).checkpointsEnabled ).toBe( true );
} );

it( 'stores and clears the default hosting provider', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).defaultHostingProvider ).toBeNull();
	await writeUserPreferences( { defaultHostingProvider: 'spacefast' }, context );
	expect( ( await readUserPreferences( context ) ).defaultHostingProvider ).toBe( 'spacefast' );
	await writeUserPreferences( { defaultHostingProvider: null }, context );
	expect( ( await readUserPreferences( context ) ).defaultHostingProvider ).toBeNull();
} );

it( 'saves a section’s manual site order and rejects sites outside it', async () => {
	await updateConfig( ( config ) => {
		config.sites = [ 'moved', 'pin', 'first', 'second' ].map( ( id, index ) => ( {
			id,
			name: id,
			path: path.join( configDir, id ),
			port: 8900 + index,
			phpVersion: '8.3',
			sortOrder: 1000 * ( index + 1 ),
		} ) );
		Object.assign( config.preferences, {
			sidebarSiteSort: 'status',
			sidebarPins: [ 'site:pin' ],
			sidebarSections: [
				{ id: 'clients', name: 'Clients', siteIds: [ 'first', 'second', 'moved' ] },
			],
		} );
	} );
	const change = {
		type: 'reorderSite' as const,
		siteId: 'moved',
		sectionId: 'clients',
		order: [ 'second', 'moved', 'first' ],
	};
	await writeUserPreferences( { sidebarSectionChange: change }, { sitesRoot: configDir } );
	const after = await readConfig();
	expect( after.preferences ).toMatchObject( {
		sidebarSiteSort: 'status',
		sidebarPins: [ 'site:pin' ],
		sidebarSections: [
			{ id: 'clients', siteIds: [ 'first', 'second', 'moved' ], siteSort: 'manual' },
		],
	} );
	expect( after.sites.map( ( site ) => site.sortOrder ) ).toEqual( [ 3000, 2000, 4000, 1000 ] );
	await expect(
		writeUserPreferences(
			{ sidebarSectionChange: { ...change, siteId: 'pin' } },
			{ sitesRoot: configDir }
		)
	).rejects.toThrow();
	await expect(
		writeUserPreferences(
			{
				sidebarSectionChange: {
					...change,
					sectionId: undefined,
				},
			},
			{ sitesRoot: configDir }
		)
	).rejects.toThrow();
	expect( await readConfig() ).toEqual( after );
} );

it( 'preserves inherited section sorting when Sites changes and saves chat ranks independently', async () => {
	const context = { sitesRoot: configDir };
	await updateConfig( ( { preferences } ) => {
		preferences.sidebarSiteSort = 'status';
		preferences.sidebarChatSort = 'updated';
		preferences.sidebarChatOrder = { other: [ 'older', 'newer' ] };
		preferences.sidebarSections = [
			{ id: 'clients', name: 'Clients', siteIds: [ 'client' ] },
			{ id: 'work', name: 'Work', siteIds: [ 'other' ] },
		];
	} );
	await writeUserPreferences( { sidebarSiteSort: 'name' }, context );
	await writeUserPreferences(
		{
			sidebarSectionChange: {
				type: 'reorderChats',
				siteId: 'client',
				chatIds: [ 'first', 'second' ],
				order: [ 'second', 'first' ],
			},
		},
		context
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarSiteSort: 'name',
		sidebarChatSort: 'updated',
		sidebarChatOrder: { other: [ 'older', 'newer' ], client: [ 'second', 'first' ] },
		sidebarSections: [
			{ id: 'clients', siteSort: 'status', chatSort: 'manual' },
			{ id: 'work', siteSort: 'status', chatSort: 'updated' },
		],
	} );
} );

it( 'inserts a site beside its anchor after the destination order changes', async () => {
	const context = { sitesRoot: configDir };
	await updateConfig( ( config ) => {
		config.sites = [ 'first', 'second', 'third', 'moved' ].map( ( id, index ) => ( {
			id,
			name: id,
			path: path.join( configDir, id ),
			port: 8900 + index,
			phpVersion: '8.3',
			sortOrder: 1000 * ( index + 1 ),
		} ) );
		config.preferences.sidebarSiteSort = 'manual';
		config.preferences.sidebarSections = [
			{ id: 'destination', name: 'Destination', siteIds: [ 'first', 'second', 'third' ] },
			{ id: 'source', name: 'Source', siteIds: [ 'moved' ] },
		];
	} );
	const pendingDrop = userPreferencesPatchSchema.parse( {
		sidebarSectionChange: {
			type: 'reorderSite',
			sectionId: 'destination',
			siteId: 'moved',
			order: [ 'first', 'second', 'moved', 'third' ],
			insertion: { anchorSiteId: 'second', position: 'after' },
		},
	} );

	await writeUserPreferences(
		{
			sidebarSectionChange: {
				type: 'reorderSite',
				sectionId: 'destination',
				siteId: 'third',
				order: [ 'third', 'first', 'second' ],
			},
		},
		context
	);
	await writeUserPreferences( pendingDrop, context );

	const after = await readConfig();
	expect( after.sites.map( ( site ) => site.sortOrder ) ).toEqual( [ 2000, 3000, 1000, 4000 ] );
	expect( after.preferences.sidebarSections ).toMatchObject( [
		{ id: 'destination', name: 'Destination', siteIds: [ 'first', 'second', 'third', 'moved' ] },
		{ id: 'source', name: 'Source', siteIds: [] },
	] );
} );

it( 'switches only the destination to manual order when inserting a live site', async () => {
	const context = { sitesRoot: configDir };
	const ranks = [ 'work-one', 'local-one', 'work-two', 'local-two', 'wpcom:31', 'wpcom:32' ];
	await updateConfig( ( { preferences } ) => {
		preferences.sidebarSiteSort = 'name';
		preferences.sidebarSiteOrder = ranks;
		preferences.sidebarSections = [
			{
				id: 'clients',
				name: 'Clients',
				siteIds: [ 'local-one', 'local-two', 'wpcom:31' ],
				siteSort: 'domain',
			},
			{
				id: 'work',
				name: 'Work',
				siteIds: [ 'work-one', 'work-two', 'wpcom:32' ],
				siteSort: 'status',
			},
		];
	} );
	await writeUserPreferences(
		{
			sidebarSectionChange: {
				type: 'reorderSite',
				sectionId: 'clients',
				siteId: 'wpcom:32',
				order: [ 'local-two', 'local-one', 'wpcom:32' ],
				workspaceOrder: ranks,
				insertion: { anchorSiteId: 'local-two', position: 'before' },
			},
		},
		context
	);
	expect( await readUserPreferences( context ) ).toMatchObject( {
		sidebarSiteSort: 'name',
		sidebarSiteOrder: [ 'work-one', 'wpcom:32', 'local-two', 'work-two', 'local-one', 'wpcom:31' ],
		sidebarSections: [
			{
				id: 'clients',
				siteSort: 'manual',
				siteIds: [ 'local-one', 'local-two', 'wpcom:31', 'wpcom:32' ],
			},
			{ id: 'work', siteSort: 'status', siteIds: [ 'work-one', 'work-two' ] },
		],
	} );
} );

it( 'saves a mixed sidebar order and retains rows hidden during a drag', async () => {
	const context = { sitesRoot: configDir };
	await updateConfig( ( { preferences } ) => {
		preferences.sidebarSiteOrder = [ 'local-one', 'wpcom:31', 'local-two', 'wpcom:32' ];
	} );
	await writeUserPreferences(
		userPreferencesPatchSchema.parse( {
			sidebarSectionChange: {
				type: 'reorderSite',
				siteId: 'wpcom:32',
				order: [ 'wpcom:32', 'wpcom:31' ],
				workspaceOrder: [ 'local-one', 'wpcom:31', 'local-two', 'wpcom:32' ],
			},
		} ),
		context
	);
	const after = await readUserPreferences( context );
	expect( after.sidebarSiteOrder ).toEqual( [ 'local-one', 'wpcom:32', 'local-two', 'wpcom:31' ] );
	expect( after.sidebarSiteSort ).toBe( 'manual' );
} );

it( 'defaults to queue and supports setting and resetting the follow-up behavior', async () => {
	const context = { sitesRoot: configDir };
	expect( ( await readUserPreferences( context ) ).followUpBehavior ).toBe( 'queue' );
	await writeUserPreferences(
		userPreferencesPatchSchema.parse( { followUpBehavior: 'steer' } ),
		context
	);
	expect( ( await readUserPreferences( context ) ).followUpBehavior ).toBe( 'steer' );
	await writeUserPreferences( { followUpBehavior: null }, context );
	expect( ( await readUserPreferences( context ) ).followUpBehavior ).toBe( 'queue' );
} );

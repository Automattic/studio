import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getConfigPath, readConfig, updateConfig } from '../config/store';
import {
	connectPublishingSite,
	recordRemoteSitePublish,
	forgetRemoteSite,
	getRemoteSites,
	hasSignedOutConnections,
	recordDatabaseRestore,
	rememberRemoteSite,
	removeRemoteSite,
	saveRemoteSite,
} from '../remote-sites';
import { listAccountSites, openLiveSite } from '../../sites/remote-sites';
import type { ProviderSites } from '@studio/providers';
import type { SyncSite } from '../../types/sync';

// As the account's site list returns it: without sync times.
const listedSite: SyncSite = {
	id: 1,
	localSiteId: '',
	name: 'Live',
	url: 'https://live.example.com',
	isStaging: false,
	isPressable: false,
	syncSupport: 'syncable',
	lastPullTimestamp: null,
	lastPushTimestamp: null,
};

const signIn = ( id: number ) => ( {
	token: 'token',
	expiresAt: Date.now() + 60_000,
	user: { id, email: 'user@example.com', displayName: 'User' },
} );

let configDir: string;

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-remote-sites-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
	writeFileSync(
		getConfigPath(),
		JSON.stringify( {
			version: 1,
			providers: { configs: { wpcom: signIn( 7 ) } },
			sites: [ { id: 'local-a', name: 'Site', path: '/sites/a', port: 8881, phpVersion: '8.3' } ],
		} )
	);
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'keeps publish intent across refreshes and failed launches until explicitly cleared', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', { ...listedSite, launchAfterPush: true } );
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'push' } );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].launchAfterPush ).toBe( true );
	await rememberRemoteSite(
		'wpcom',
		'local-a',
		{ ...listedSite, launchAfterPush: false },
		{ synced: 'push' }
	);
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].launchAfterPush ).toBe( false );
} );

it( 'records each sync and keeps the times of the others', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'pull' } );
	await rememberRemoteSite(
		'wpcom',
		'local-a',
		{ ...listedSite, name: 'Renamed' },
		{ synced: 'push' }
	);

	const [ site ] = await getRemoteSites( 'wpcom', 'local-a' );
	expect( site ).toMatchObject( {
		name: 'Renamed',
		localSiteId: 'local-a',
		syncSupport: 'already-connected',
		lastPullTimestamp: expect.any( String ),
		lastPushTimestamp: expect.any( String ),
	} );
} );

it( 'records when a sync made the databases match, and keeps it through file-only syncs', async () => {
	const databaseSyncedAt = Date.parse( '2026-11-01T10:00:00.000Z' );
	const lastDatabaseSyncTimestamp = '2026-11-01T10:00:00.000Z';
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'pull', databaseSyncedAt } );
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toMatchObject( [
		{ lastDatabaseSyncTimestamp },
	] );

	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'push' } );
	const [ pushedFiles ] = await getRemoteSites( 'wpcom', 'local-a' );
	expect( pushedFiles.lastPushTimestamp ).not.toBeNull();
	expect( pushedFiles.lastDatabaseSyncTimestamp ).toBe( lastDatabaseSyncTimestamp );
} );

it( 'starts recording database syncs on a connection saved before them from its last sync', async () => {
	const lastPullTimestamp = '2026-11-01T10:00:00.000Z';
	await updateConfig( ( config ) => {
		config.sites[ 0 ].connections = [
			{
				provider: 'wpcom',
				account: '7',
				site: { id: 1, name: 'Live' },
				lastPullTimestamp,
				lastPushTimestamp: null,
			},
		];
	} );

	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'push' } );

	const [ site ] = await getRemoteSites( 'wpcom', 'local-a' );
	expect( site.lastDatabaseSyncTimestamp ).toBe( lastPullTimestamp );
} );

it( 'lists only the signed-in account’s WordPress.com connections', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 8 );
	} );

	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toEqual( [] );
	await rememberRemoteSite( 'wpcom', 'local-a', { ...listedSite, id: 2 } );
	expect( ( await getRemoteSites( 'wpcom' ) ).map( ( site ) => site.id ) ).toEqual( [ 2 ] );
	expect(
		( await readConfig() ).sites[ 0 ].connections?.map( ( { account } ) => account )
	).toEqual( [ '7', '8' ] );

	await updateConfig( ( { providers } ) => {
		delete providers.configs.wpcom;
	} );
	expect( await getRemoteSites( 'wpcom' ) ).toEqual( [] );
	expect( await hasSignedOutConnections( 'wpcom', 'local-a' ) ).toBe( true );
} );

it( 'reports signed-out connections only when no account is signed in', async () => {
	expect( await hasSignedOutConnections( 'wpcom', 'local-a' ) ).toBe( false );
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	expect( await hasSignedOutConnections( 'wpcom', 'local-a' ) ).toBe( false );
} );

it( 'keeps the Spaces a site publishes to, and forgets them', async () => {
	const space = {
		id: 'spc_1',
		name: 'Site',
		url: 'https://site.space.fast',
		slug: 'site',
		teamId: 't',
	};
	await rememberRemoteSite( 'spacefast', 'local-a', space, { synced: 'push' } );
	await rememberRemoteSite( 'spacefast', 'local-a', { ...space, name: 'Renamed' } );

	expect( await getRemoteSites( 'spacefast', 'local-a' ) ).toEqual( [
		{
			...space,
			name: 'Renamed',
			localSiteId: 'local-a',
			localVersionId: null,
			lastPushTimestamp: expect.any( String ),
			lastPullTimestamp: null,
		},
	] );

	await forgetRemoteSite( 'spacefast', 'local-a', 'spc_1' );
	expect( await getRemoteSites( 'spacefast', 'local-a' ) ).toEqual( [] );
	expect( ( await readConfig() ).sites[ 0 ] ).not.toHaveProperty( 'connections' );
} );

it( 'keeps a full-transfer baseline through metadata refreshes and invalidates it after a partial transfer', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, {
		synced: 'push',
		localVersionId: 'full-version',
	} );
	await rememberRemoteSite( 'wpcom', 'local-a', { ...listedSite, name: 'Updated name' } );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].localVersionId ).toBe(
		'full-version'
	);
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, {
		synced: 'pull',
		localVersionId: null,
	} );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].localVersionId ).toBeNull();
} );

it( 'replaces only the current publishing destination and preserves previews and other accounts', async () => {
	await updateConfig( ( { sites } ) => {
		sites[ 0 ].connections = [
			{
				provider: 'wpcom',
				account: '8',
				preview: true,
				site: { id: 91 },
				localVersionId: 'preview-version',
				lastPullTimestamp: null,
				lastPushTimestamp: null,
			},
		];
	} );
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 8 );
	} );
	await rememberRemoteSite( 'wpcom', 'local-a', { ...listedSite, id: 8 } );
	await connectPublishingSite( 'spacefast', 'local-a', {
		id: 'space',
		name: 'Static',
		url: 'https://example.space.fast',
		slug: 'example',
		teamId: 'team',
	} );
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toEqual( [] );
	expect( ( await readConfig() ).sites[ 0 ].connections ).toContainEqual(
		expect.objectContaining( { preview: true, localVersionId: 'preview-version' } )
	);
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 7 );
	} );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) ).map( ( remote ) => remote.id ) ).toEqual( [
		1,
	] );
	expect( await getRemoteSites( 'spacefast', 'local-a' ) ).toHaveLength( 1 );
} );

it( 'keeps the previous destination until the checkout site is published successfully', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	const checkout = { ...listedSite, id: 2, launchAfterPush: true };
	await connectPublishingSite( 'wpcom', 'local-a', checkout );
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toHaveLength( 2 );
	await recordRemoteSitePublish(
		'wpcom',
		'local-a',
		{ ...checkout, launchAfterPush: false },
		'published-version'
	);
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toMatchObject( [
		{ id: 2, localVersionId: 'published-version', launchAfterPush: false },
	] );
} );

it( 'updates an existing destination without dropping other legacy connections', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	await rememberRemoteSite( 'wpcom', 'local-a', { ...listedSite, id: 2 } );
	await recordRemoteSitePublish( 'wpcom', 'local-a', listedSite, 'new-version' );
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toHaveLength( 2 );
} );

it( 'records when a published push included the database', async () => {
	const copiedAt = '2026-11-01T10:00:00.000Z';
	await recordRemoteSitePublish(
		'wpcom',
		'local-a',
		listedSite,
		'new-version',
		Date.parse( copiedAt )
	);
	const [ site ] = await getRemoteSites( 'wpcom', 'local-a' );
	expect( site.lastDatabaseSyncTimestamp ).toBe( copiedAt );
} );

it( 'keeps existing connections when a new destination is pushed from the CLI', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite );
	await recordRemoteSitePublish(
		'spacefast',
		'local-a',
		{
			id: 'space',
			name: 'Static',
			url: 'https://example.space.fast',
			slug: 'example',
			teamId: 'team',
		},
		'new-version'
	);
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) ).map( ( remote ) => remote.id ) ).toEqual( [
		1,
	] );
	expect( await getRemoteSites( 'spacefast', 'local-a' ) ).toMatchObject( [
		{ id: 'space', localVersionId: 'new-version' },
	] );
} );

const server: ProviderSites[ 'ssh' ] = {
	id: 'deploy@example.com:/var/www/html',
	name: 'Server',
	url: 'https://server.example.com',
	contentDir: '/var/www/html/wp-content',
};

const ssh = { id: 'ssh', sites: { list: async () => [] } } as unknown as Parameters<
	typeof listAccountSites
>[ 0 ];

it( 'marks only pending preview IDs, even when the preview points to a live site', async () => {
	const provider = {
		id: 'wpcom',
		sites: {
			list: async () => [
				{ ...listedSite, id: 1 },
				{ ...listedSite, id: 2 },
			],
			previews: { list: async () => [ { id: 2, liveSiteId: 1 } ] },
		},
	} as unknown as typeof ssh;
	expect( ( await listAccountSites( provider ) ).map( ( site ) => site.preview && true ) ).toEqual(
		[ undefined, true ]
	);
} );

it( 'falls back to this account’s unexpired previews when the preview list fails', async () => {
	await updateConfig( ( config ) => {
		const snapshot = {
			userId: 7,
			localSiteId: 'local-a',
			atomicSiteId: 1,
			date: Date.now(),
			url: 'example.com',
		};
		config.snapshots.push(
			snapshot,
			{ ...snapshot, atomicSiteId: 2, userId: 8 },
			{ ...snapshot, atomicSiteId: 3, expiresAt: 1 }
		);
	} );
	const provider = {
		id: 'wpcom',
		sites: {
			list: async () => [ 1, 2, 3 ].map( ( id ) => ( { ...listedSite, id } ) ),
			previews: {
				list: async () => {
					throw new Error( 'offline' );
				},
			},
		},
	} as unknown as typeof ssh;
	expect(
		( await listAccountSites( provider ) )
			.filter( ( site ) => site.preview )
			.map( ( site ) => site.id )
	).toEqual( [ 1 ] );
} );

it( 'keeps the full account picker and scopes sidebar choices to each signed-in user', async () => {
	const wpcom = {
		id: 'wpcom',
		sites: { list: async () => [ listedSite, { ...listedSite, id: 2 } ] },
	} as unknown as typeof ssh;
	const sidebar = async () => ( await listAccountSites( wpcom ) ).map( ( site ) => site.inSidebar );

	await connectPublishingSite( 'wpcom', 'local-a', listedSite );
	expect( await sidebar() ).toEqual( [ false, false ] );
	await saveRemoteSite( 'wpcom', listedSite );
	await saveRemoteSite( 'wpcom', listedSite );
	expect( ( await readConfig() ).remoteSites ).toHaveLength( 1 );
	expect( await sidebar() ).toEqual( [ true, false ] );

	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 8 );
	} );
	expect( await sidebar() ).toEqual( [ false, false ] );
	await saveRemoteSite( 'wpcom', listedSite );
	await removeRemoteSite( 'wpcom', listedSite.id );
	expect( await sidebar() ).toEqual( [ false, false ] );

	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 7 );
	} );
	expect( await sidebar() ).toEqual( [ true, false ] );
	await removeRemoteSite( 'wpcom', listedSite.id );
	expect( await sidebar() ).toEqual( [ false, false ] );
	expect( await getRemoteSites( 'wpcom', 'local-a' ) ).toHaveLength( 1 );
} );

it( 'lists only the servers kept in live mode, and leaves connections when one is removed', async () => {
	await connectPublishingSite( 'ssh', 'local-a', server );
	expect( await listAccountSites( ssh ) ).toEqual( [] );
	await saveRemoteSite( 'ssh', server );
	expect( await listAccountSites( ssh ) ).toEqual( [ server ] );
	await removeRemoteSite( 'ssh', server.id );
	expect( await listAccountSites( ssh ) ).toEqual( [] );
	expect( await getRemoteSites( 'ssh', 'local-a' ) ).toHaveLength( 1 );
} );

it( 'opens a site a local site is connected to, by its ID or its URL', async () => {
	const openLive = vi.fn( async () => undefined );
	const provider = {
		id: 'ssh',
		sites: { list: async () => [], openLive },
	} as unknown as typeof ssh;
	await connectPublishingSite( 'ssh', 'local-a', server );
	await openLiveSite( provider, server.id );
	await openLiveSite( provider, 'HTTPS://server.example.com/' );
	expect( openLive ).toHaveBeenCalledTimes( 2 );
	expect( openLive ).toHaveBeenLastCalledWith(
		undefined,
		expect.objectContaining( server ),
		undefined
	);
	await expect( openLiveSite( provider, 'other.example.com' ) ).rejects.toThrow(
		'Studio has no SSH site other.example.com.'
	);
} );

it( 'falls back to the account’s site list when a connected site can’t be opened', async () => {
	const fresh = { ...server, name: 'Fresh' };
	const list = vi.fn( async () => [ fresh ] );
	const openLive = vi.fn( async ( _config: unknown, site: { name: string } ) =>
		site.name === 'Fresh' ? ( { close: async () => {} } as never ) : undefined
	);
	const provider = { id: 'ssh', sites: { list, openLive } } as unknown as typeof ssh;
	await connectPublishingSite( 'ssh', 'local-a', server );
	expect( await openLiveSite( provider, server.id ) ).toBeDefined();
	expect( list ).toHaveBeenCalledTimes( 1 );
	expect( openLive ).toHaveBeenLastCalledWith(
		undefined,
		expect.objectContaining( fresh ),
		undefined
	);
	// The connection keeps the fresh record, which the next turn opens without the list.
	await openLiveSite( provider, server.id );
	expect( list ).toHaveBeenCalledTimes( 1 );
} );

it( 'shows active cloud previews once and remembers removal per WordPress.com account', async () => {
	const list = vi.fn().mockResolvedValue( [
		{ id: 1, originId: 'cloud:abc', expiresAt: Date.now() + 86400000 },
		{ id: 2, originId: 'local-a', expiresAt: Date.now() + 86400000 },
		{ id: 3, originId: 'cloud:expired', expiresAt: 1 },
		{ id: 5, originId: 'cloud:missing' },
	] );
	const wpcom = {
		id: 'wpcom',
		sites: {
			list: async () => [ 1, 2, 3, 4 ].map( ( id ) => ( { ...listedSite, id } ) ),
			previews: { list },
		},
	} as unknown as typeof ssh;
	const visible = async () =>
		( await listAccountSites( wpcom ) )
			.filter( ( site ) => site.inSidebar )
			.map( ( site ) => site.id );
	expect( await visible() ).toEqual( [ 1 ] );
	const account = await listAccountSites( wpcom );
	expect( account[ 1 ] ).toMatchObject( {
		inSidebar: false,
		preview: { expired: false, expiresAt: expect.any( Number ) },
	} );
	expect( account[ 2 ].preview?.expired ).toBe( true );
	expect( account[ 3 ].preview ).toBeUndefined();
	expect( ( await readConfig() ).remoteSites ).toEqual( [] );
	await removeRemoteSite( 'wpcom', 1 );
	expect( await visible() ).toEqual( [] );
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 8 );
	} );
	expect( await visible() ).toEqual( [ 1 ] );
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = signIn( 7 );
	} );
	expect( await visible() ).toEqual( [] );
	await saveRemoteSite( 'wpcom', listedSite );
	expect( await visible() ).toEqual( [ 1 ] );
	const expiresAt = Date.now() + 86400000;
	await updateConfig( ( { snapshots } ) => {
		for ( const userId of [ 7, 8 ] )
			snapshots.push( {
				userId,
				date: Date.now(),
				localSiteId: 'local-a',
				atomicSiteId: userId - 5,
				url: 'site' + userId + '.example',
				expiresAt,
			} );
	} );
	list.mockRejectedValueOnce( new Error( 'Previews unavailable' ) );
	const fallback = await listAccountSites( wpcom );
	expect( fallback[ 0 ].inSidebar ).toBe( true );
	expect( fallback[ 1 ] ).toMatchObject( {
		inSidebar: false,
		preview: { expiresAt, expired: false },
	} );
	expect( fallback[ 2 ].preview ).toBeUndefined();
} );

it( 'remembers a restored live database until the next sync that includes it', async () => {
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, {
		synced: 'pull',
		databaseSyncedAt: 1,
	} );
	await recordDatabaseRestore( 'wpcom', 'local-a', listedSite.id );
	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, { synced: 'push' } );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].databaseRestored ).toBe( true );

	await rememberRemoteSite( 'wpcom', 'local-a', listedSite, {
		synced: 'push',
		databaseSyncedAt: 2,
	} );
	expect( ( await getRemoteSites( 'wpcom', 'local-a' ) )[ 0 ].databaseRestored ).toBeUndefined();
} );

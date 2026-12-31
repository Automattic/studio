import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getConfigPath, readConfig, updateConfig } from '../config/store';
import {
	daysSinceFirstLaunchBucket,
	getActivationTracksProps,
	getOrCreateFirstLaunchAt,
} from '../first-launch';
import { getOrCreateAnalyticsInstallId, identifyTracksEvent } from '../install';
import { TRACKS_EVENTS } from '../record-tracks-event';

const DAY_MS = 86_400_000;

let configDir: string;

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-first-launch-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
	vi.useRealTimers();
} );

it.each( [
	[ 0, '0' ],
	[ DAY_MS - 1, '0' ],
	[ DAY_MS, '1-7' ],
	[ 7 * DAY_MS, '1-7' ],
	[ 7 * DAY_MS + DAY_MS - 1, '1-7' ],
	[ 8 * DAY_MS, '8-28' ],
	[ 28 * DAY_MS, '8-28' ],
	[ 28 * DAY_MS + DAY_MS - 1, '8-28' ],
	[ 29 * DAY_MS, '28+' ],
] as const )( 'buckets %d ms after first launch as %s', ( elapsed, bucket ) => {
	const firstLaunchAt = 1_700_000_000_000;
	expect( daysSinceFirstLaunchBucket( firstLaunchAt, firstLaunchAt + elapsed ) ).toBe( bucket );
} );

it( 'stores the first-launch time on the first run and reuses it later', async () => {
	vi.useFakeTimers();
	vi.setSystemTime( 1_700_000_000_000 );

	const first = await getOrCreateFirstLaunchAt();
	vi.setSystemTime( 1_700_000_000_000 + 3 * DAY_MS );
	const second = await getOrCreateFirstLaunchAt();

	expect( first ).toBe( 1_700_000_000_000 );
	expect( second ).toBe( first );
	expect( ( await readConfig() ).install.firstLaunchAt ).toBe( first );
} );

it( 'reuses a stored first-launch time instead of writing a new one', async () => {
	await updateConfig( ( { install } ) => {
		install.firstLaunchAt = 1_600_000_000_000;
	} );

	expect( await getOrCreateFirstLaunchAt() ).toBe( 1_600_000_000_000 );
} );

it( 'reuses the CLI first-launch stat time on an older install', async () => {
	const launchedAt = 1_650_000_000_000;
	await updateConfig( ( { stats } ) => {
		stats.lastBump[ 'studio-cli-lch-1st-app' ] = { darwin: launchedAt };
	} );

	expect( await getOrCreateFirstLaunchAt() ).toBe( launchedAt );
	expect( ( await readConfig() ).install.firstLaunchAt ).toBe( launchedAt );
} );

it( 'adds the coarse bucket to activation events and leaves other events unchanged', async () => {
	vi.useFakeTimers();
	vi.setSystemTime( 1_700_000_000_000 );
	await getOrCreateFirstLaunchAt();
	vi.setSystemTime( 1_700_000_000_000 + 2 * DAY_MS );

	await expect( getActivationTracksProps( TRACKS_EVENTS.PREVIEW_SITE_CREATE ) ).resolves.toEqual( {
		days_since_first_launch_bucket: '1-7',
		within_7d_of_first_launch: true,
	} );
	await expect( getActivationTracksProps( TRACKS_EVENTS.SYNC_PUSH ) ).resolves.toEqual( {
		days_since_first_launch_bucket: '1-7',
		within_7d_of_first_launch: true,
	} );
	await expect( getActivationTracksProps( TRACKS_EVENTS.SITE_EXPORT ) ).resolves.toEqual( {
		days_since_first_launch_bucket: '1-7',
		within_7d_of_first_launch: true,
	} );
	await expect( getActivationTracksProps( TRACKS_EVENTS.SITE_START ) ).resolves.toEqual( {} );
} );

it( 'keeps signed-in activation props free of the install id and the raw timestamp', async () => {
	const installId = await getOrCreateAnalyticsInstallId();
	vi.useFakeTimers();
	vi.setSystemTime( 1_700_000_000_000 );
	const firstLaunchAt = await getOrCreateFirstLaunchAt();
	await updateConfig( ( { providers, preferences } ) => {
		providers.configs.wpcom = {
			token: 'token',
			expiresAt: Date.now() + 60_000,
			user: { id: 123, email: 'user@example.com', displayName: 'User' },
		};
		preferences.usageNoticeSeen = true;
	} );

	const activation = await getActivationTracksProps( TRACKS_EVENTS.SYNC_PUSH );
	const { identity, props } = await identifyTracksEvent( {
		...activation,
		site_id: 'site-uuid',
	} );
	const payload = JSON.stringify( { identity, props } );

	expect( identity ).toEqual( { type: 'wpcom:user_id', id: '123' } );
	expect( props.days_since_first_launch_bucket ).toBe( '0' );
	expect( props.within_7d_of_first_launch ).toBe( true );
	expect( payload ).not.toContain( installId );
	expect( payload ).not.toContain( String( firstLaunchAt ) );
	expect( props ).not.toHaveProperty( 'analyticsId' );
	expect( props ).not.toHaveProperty( 'install_id' );
	expect( props ).not.toHaveProperty( 'firstLaunchAt' );
} );

it( 'reuses the config file time for an older install that has no first-launch stat', async () => {
	writeFileSync(
		getConfigPath(),
		JSON.stringify( {
			version: 2,
			install: { analyticsId: 'existing-install' },
			stats: { lastBump: {} },
		} )
	);
	const before = Date.now();

	const recovered = await getOrCreateFirstLaunchAt();

	expect( recovered ).toBeGreaterThan( 0 );
	expect( recovered ).toBeLessThanOrEqual( before + 5_000 );
	expect( ( await readConfig() ).install.firstLaunchAt ).toBe( recovered );
} );

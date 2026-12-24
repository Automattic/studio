import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as reprintClient from 'cli/lib/pull/reprint-client';
import { markFilesPulled } from 'cli/lib/pull/pull-selection';
import { emptyReprintMetadata } from 'cli/lib/pull/reprint-metadata';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { fetchSyncableSites } from 'cli/lib/sync-api';
import { applyReprintPull, downloadReprintPull, planReprintPull } from '../pull';
import type { SyncSite } from '@studio/common/types/sync';

// This file contains integration-style tests that reload the CLI module graph
// and perform multiple atomic config writes. Those can exceed the default
// timeout on CI.
vi.setConfig( { testTimeout: 15_000 } );

// Runs both halves of a Reprint pull, as `studio pull` does.
async function runFullPull( ...args: Parameters< typeof planReprintPull > ) {
	const plan = planReprintPull( ...args );
	await downloadReprintPull( plan );
	await applyReprintPull( plan );
}

// Reprint metadata for a remote whose preflight reported where wp-content and core are, as on
// WordPress.com.
const knownContentDirMetadata = {
	...emptyReprintMetadata,
	sourceSite: {
		...emptyReprintMetadata.sourceSite,
		contentDirectory: '/srv/htdocs/wp-content',
		wordpressAbsolutePath: '/wordpress/core/7.1.4/',
	},
};

// The WordPress version the core a stubbed `pull-files` downloads runs.
const PULLED_CORE_VERSION = '7.1.4';

// Leaves core where Reprint puts it: at the remote's ABSPATH inside the site folder, as on
// WordPress.com. It comes with the remote's wp-config.php, which the site must not take.
function writePulledCore( sitePath: string ) {
	const core = path.join( sitePath, 'wordpress', 'core', PULLED_CORE_VERSION );
	fs.mkdirSync( path.join( core, 'wp-includes' ), { recursive: true } );
	fs.mkdirSync( path.join( core, 'wp-admin' ), { recursive: true } );
	fs.writeFileSync(
		path.join( core, 'wp-includes', 'version.php' ),
		`<?php\n$wp_version = '${ PULLED_CORE_VERSION }';\n`
	);
	fs.writeFileSync( path.join( core, 'wp-admin', 'index.php' ), '<?php // pulled' );
	fs.writeFileSync( path.join( core, 'wp-login.php' ), '<?php // pulled' );
	fs.writeFileSync( path.join( core, 'wp-config.php' ), '<?php // remote config' );
}

// Stands in for Reprint. A `pull-files` that selects core downloads it into the site folder.
function stubReprint( sitePath: string, onCommand?: ( args: string[] ) => void ) {
	return vi
		.spyOn( reprintClient, 'runReprintCommandUntilComplete' )
		.mockImplementation( async ( args ) => {
			onCommand?.( args );
			if ( args[ 0 ] === 'pull-files' && args.some( ( arg ) => arg.endsWith( '=:wp-core:' ) ) ) {
				writePulledCore( sitePath );
			}
			return { stdout: '{"ok":true}', stderr: '', exitCode: 0 };
		} );
}

// Returns the logger action `studio pull` last reported, which decides whether the pull can be
// cancelled (`canCancelPull`). Call it after loading the pull, so it spies on the same `Logger`.
async function trackLoggerAction() {
	const { Logger } = await import( 'cli/logger' );
	let action: string | undefined;
	const reportStart = Logger.prototype.reportStart;
	vi.spyOn( Logger.prototype, 'reportStart' ).mockImplementation( function (
		this: InstanceType< typeof Logger< string > >,
		next,
		message
	) {
		action = next;
		return reportStart.call( this, next, message );
	} );
	return () => action;
}

vi.mock( '@studio/common/lib/auth-token', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/auth-token') >() ),
	readAuthToken: vi.fn(),
} ) );
vi.mock( 'cli/lib/sqlite-integration', () => ( {
	keepSqliteIntegrationUpdated: vi.fn(),
	needsSqliteSetup: vi.fn( () => true ),
} ) );
// The sites here aren't real WordPress folders; the store has its own tests.
vi.mock( 'cli/lib/checkpoints' );
vi.mock( 'cli/lib/pull/reprint-key', () => ( {
	ensureReprintKey: vi.fn(),
	reprintKeyArgs: () => [ '--private-key-path=/machine/reprint-key.pem' ],
} ) );
vi.mock( 'cli/lib/sync-api', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('cli/lib/sync-api') >();
	return {
		...actual,
		fetchSyncableSites: vi.fn(),
		wpcomSites: {
			...actual.wpcomSites,
			pull: {
				...actual.wpcomSites.pull,
				openExporter: vi.fn( async ( _config: unknown, { url }: { url: string } ) => ( {
					apiUrl: `${ url }?reprint-api-jetpack`,
					hasKey: true,
				} ) ),
			},
		},
	};
} );

/**
 * A minimal valid site record (as produced by `studio create`):
 * has identity + port + php version but no pull-specific fields.
 */
function makeSiteRecord( over: Record< string, unknown > = {} ): Record< string, unknown > {
	return {
		id: 'site-1',
		name: 'Test Site',
		path: '/tmp/test-site',
		port: 8901,
		phpVersion: '8.3',
		status: 'ready',
		isWpAutoUpdating: true,
		enableHttps: false,
		...over,
	};
}

function mockWpComPullSource( url = 'https://example.com' ): SyncSite {
	const token = {
		accessToken: 'access-token',
		id: 1,
		email: 'user@example.com',
		displayName: 'User',
		expiresIn: 1209600,
		expirationTime: Date.now() + 1209600000,
	};
	const site: SyncSite = {
		id: 22,
		name: 'Example',
		url,
		localSiteId: '',
		isStaging: false,
		isPressable: false,
		syncSupport: 'syncable',
		lastPullTimestamp: null,
		lastPushTimestamp: null,
	};

	vi.mocked( readAuthToken ).mockResolvedValue( token );
	vi.mocked( fetchSyncableSites ).mockResolvedValue( [ site ] );

	return site;
}

/** Seeds `~/.studio/config.json` (under the fake home) with the given sites. */
function seedConfigSites( homeDir: string, sites: Record< string, unknown >[] ): void {
	const configDir = path.join( homeDir, '.studio' );
	fs.mkdirSync( configDir, { recursive: true } );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	fs.writeFileSync(
		path.join( configDir, 'config.json' ),
		JSON.stringify( { version: 1, sites } )
	);
}

function readSeededConfig( homeDir: string ): {
	sites: ( Record< string, unknown > & { id: string } )[];
} {
	return JSON.parse( fs.readFileSync( path.join( homeDir, '.studio', 'config.json' ), 'utf-8' ) );
}

describe( 'CLI: studio pull single pull phase', () => {
	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'pulls files and the database into the site folder, then merges the local wp-content back on a first pull', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		const localWpContent = path.join( technicalSiteDirectory, 'local-wp-content' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		// The blank install's wp-content, with a plugin only the local site has.
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ), {
			recursive: true,
		} );

		let siteWpContentDuringDownload: boolean | undefined;
		let localPluginDuringDownload: boolean | undefined;
		const reprint = stubReprint( sitePath, ( args ) => {
			if ( args[ 0 ] === 'pull-files' ) {
				siteWpContentDuringDownload = fs.existsSync( path.join( sitePath, 'wp-content' ) );
				localPluginDuringDownload = fs.existsSync(
					path.join( localWpContent, 'plugins', 'local-plugin' )
				);
			}
		} );

		const metadata = {
			version: 1,
			importKey: 'abc',
			normalizedUrl: 'https://example.com/',
			siteName: 'example',
			sitePath,
			technicalSiteDirectory,
			stateDirectory,
			stage: 'initialized',
			localUrl: 'http://localhost:8881',
			remoteSiteUrl: 'https://example.com',
		} as never;

		await runFullPull(
			metadata,
			'https://example.com/?reprint-api-jetpack',
			false,
			true,
			{},
			knownContentDirMetadata
		);

		// The pipeline runs as separate commands so the selection can skip steps. The site runs on
		// its own wp-config.php and Studio's SQLite drop-in, so no Reprint runtime is set up.
		const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
		expect( commands ).toEqual( [ 'pull-files', 'pull-db', 'merge-wp-content' ] );

		const [ filesArgs, dbArgs, mergeArgs ] = reprint.mock.calls.map(
			( call ) => call[ 0 ] as string[]
		);
		// wp-content and only the WordPress core the remote runs, straight into the site folder.
		// The blank install's files stay, so the first pull keeps them too.
		expect( filesArgs ).toEqual( [
			'pull-files',
			'https://example.com/?reprint-api-jetpack',
			'--include=:wp-content:',
			'--include=:wp-core:',
			'--remap',
			':wp-content:',
			':fs-root:/wp-content',
			'--mode=mirror',
			'--on-fs-root-nonempty=preserve-local',
			'--exclude-host-plugins',
			'--no-adaptive',
			'--private-key-path=/machine/reprint-key.pem',
			`--state-dir=${ stateDirectory }`,
			`--fs-root=${ sitePath }`,
		] );
		expect( dbArgs ).toEqual( [
			'pull-db',
			'https://example.com/?reprint-api-jetpack',
			'--target-engine=sqlite',
			`--target-sqlite-path=${ path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' ) }`,
			'--new-site-url=http://localhost:8881',
			'--exclude-host-plugins',
			'--no-adaptive',
			'--private-key-path=/machine/reprint-key.pem',
			`--state-dir=${ stateDirectory }`,
			`--fs-root=${ sitePath }`,
		] );
		// The pulled wp-content has to win over the blank install's, which `preserve-local` would
		// keep, so the download runs with the site's own set aside. The merge then brings back
		// what only the site had, with the same rules the pull used.
		expect( siteWpContentDuringDownload ).toBe( false );
		expect( localPluginDuringDownload ).toBe( true );
		expect( mergeArgs ).toEqual( [
			'merge-wp-content',
			'https://example.com/?reprint-api-jetpack',
			`--from=${ localWpContent }`,
			'--remap',
			':wp-content:',
			':fs-root:/wp-content',
			`--state-dir=${ stateDirectory }`,
			`--fs-root=${ sitePath }`,
		] );
		expect( fs.existsSync( localWpContent ) ).toBe( false );

		// The pulled core replaces the site's at its root; the site keeps no copy of the remote's
		// folder layout, nor the remote's wp-config.php.
		expect(
			fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' )
		).toContain( PULLED_CORE_VERSION );
		expect( fs.existsSync( path.join( sitePath, 'wp-login.php' ) ) ).toBe( true );
		expect( fs.existsSync( path.join( sitePath, 'wp-config.php' ) ) ).toBe( false );
		expect( fs.existsSync( path.join( sitePath, 'wordpress' ) ) ).toBe( false );

		// The merge kept the remote's db.php, so the SQLite drop-in goes back on the site before it
		// starts.
		expect( keepSqliteIntegrationUpdated ).toHaveBeenCalledExactlyOnceWith( sitePath );
		const [ sqliteSetupOrder ] = vi.mocked( keepSqliteIntegrationUpdated ).mock.invocationCallOrder;
		expect( sqliteSetupOrder ).toBeGreaterThan( reprint.mock.invocationCallOrder[ 2 ] );

		for ( const call of reprint.mock.calls ) {
			expect( call[ 2 ] ).toEqual( {
				progressLabel: expect.any( String ),
				verboseCommands: false,
			} );
		}

		// No Studio-owned progress file is written: resume is by derivation
		// (reprint's own `.import-state.json` + the site's `status`), so the
		// pull is always re-invoked rather than skipped via a stage cursor.
		expect( fs.existsSync( path.join( technicalSiteDirectory, 'pull.json' ) ) ).toBe( false );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( 'pulls into the MySQL database of a site that runs on one', async () => {
		const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-import-mysql-' ) );
		const sitePath = path.join( root, 'site' );
		const stateDirectory = path.join( root, 'state' );
		fs.mkdirSync( path.join( sitePath, 'wp-content' ), { recursive: true } );
		fs.mkdirSync( stateDirectory );
		const reprint = stubReprint( sitePath );
		const mysql = { host: 'localhost:/tmp/mysql.sock', user: 'root', password: 's', name: 'site' };

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory: root,
				stateDirectory,
				localUrl: 'http://localhost:8881',
				mysql,
			} as never,
			'https://example.com/?reprint-api-jetpack',
			false,
			false,
			{},
			knownContentDirMetadata
		);

		const dbArgs = reprint.mock.calls
			.map( ( [ args ] ) => args )
			.find( ( [ command ] ) => command === 'pull-db' );
		expect( dbArgs?.filter( ( arg ) => arg.startsWith( '--target-' ) ) ).toEqual( [
			'--target-engine=mysql',
			'--target-host=localhost:/tmp/mysql.sock',
			'--target-port=3306',
			'--target-user=root',
			'--target-pass=s',
			'--target-db=site',
		] );
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( "leaves the site's database in place through a re-pull that excludes it", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-nodb-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		const sqlitePath = path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
		fs.mkdirSync( path.dirname( sqlitePath ), { recursive: true } );
		fs.writeFileSync( sqlitePath, 'local database' );

		// Reprint's mirror deletes only paths an earlier pull wrote, and `pull-db` writes the database
		// outside that index, so a pull killed during `pull-files` must find the database in place.
		let databaseDuringPullFiles: string | undefined;
		const reprint = stubReprint( sitePath, ( args ) => {
			if ( args[ 0 ] === 'pull-files' ) {
				databaseDuringPullFiles = fs.readFileSync( sqlitePath, 'utf8' );
			}
		} );

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory,
				stateDirectory,
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			false,
			{ skipDatabase: true },
			knownContentDirMetadata
		);

		const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
		// A re-pull has no local wp-content to merge back.
		expect( commands ).toEqual( [ 'pull-files' ] );
		expect( databaseDuringPullFiles ).toBe( 'local database' );
		expect( fs.readFileSync( sqlitePath, 'utf8' ) ).toBe( 'local database' );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( "downloads core again when a retried re-pull finds the remote's core changed", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-core-changed-' )
		);
		const metadata = {
			sitePath: path.join( technicalSiteDirectory, 'site' ),
			technicalSiteDirectory,
			stateDirectory: path.join( technicalSiteDirectory, 'state' ),
			localUrl: 'http://localhost:8881',
		};
		fs.mkdirSync( path.join( metadata.sitePath, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( metadata.sitePath, 'wp-includes', 'version.php' ),
			"<?php\n$wp_version = '7.1.3';\n"
		);
		// The failed attempt pulled its files while the remote ran another version, so the core this
		// attempt needs was never downloaded.
		markFilesPulled( metadata );
		const reprint = stubReprint( metadata.sitePath );

		try {
			await runFullPull(
				metadata,
				'https://example.com/?reprint-api-jetpack',
				false,
				false,
				{},
				knownContentDirMetadata
			);

			const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
			// Reprint refuses `pull-files` while a `pull-db` can resume, so core comes after it.
			expect( commands ).toEqual( [ 'pull-db', 'pull-files' ] );
			expect(
				fs.readFileSync( path.join( metadata.sitePath, 'wp-includes', 'version.php' ), 'utf8' )
			).toContain( PULLED_CORE_VERSION );
		} finally {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		}
	} );

	it( 'keeps the pulled wp-content in the site when a first pull resumes after its files', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-resume-merged-' )
		);
		const metadata = {
			sitePath: path.join( technicalSiteDirectory, 'site' ),
			technicalSiteDirectory,
			stateDirectory: path.join( technicalSiteDirectory, 'state' ),
			localUrl: 'http://localhost:8881',
		};
		// The failed attempt downloaded the remote's wp-content and merged the site's back into it.
		const pulledPlugin = path.join(
			metadata.sitePath,
			'wp-content',
			'plugins',
			'pulled',
			'pulled.php'
		);
		fs.mkdirSync( path.dirname( pulledPlugin ), { recursive: true } );
		fs.writeFileSync( pulledPlugin, '<?php // pulled' );
		writePulledCore( metadata.sitePath );
		markFilesPulled( metadata );
		const reprint = stubReprint( metadata.sitePath );

		try {
			await runFullPull(
				metadata,
				'https://example.com/?reprint-api-jetpack',
				false,
				true,
				{},
				knownContentDirMetadata
			);

			const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
			expect( commands ).toEqual( [ 'pull-db' ] );
			expect( fs.readFileSync( pulledPlugin, 'utf8' ) ).toBe( '<?php // pulled' );
			expect( fs.existsSync( path.join( technicalSiteDirectory, 'local-wp-content' ) ) ).toBe(
				false
			);
		} finally {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		}
	} );

	it( 'threads --only into pull-files for a folder-restricted pull', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-only-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.writeFileSync(
			path.join( stateDirectory, '.import-state.json' ),
			JSON.stringify( { preflight: { data: {} } } )
		);

		const reprint = stubReprint( sitePath );

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory,
				stateDirectory,
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			false,
			{ fileOnlyPaths: [ ':wp-plugins:', '/srv/htdocs/wp-content/plugins/akismet' ] },
			knownContentDirMetadata
		);

		const filesArgs = reprint.mock.calls[ 0 ][ 0 ] as string[];
		expect( filesArgs[ 0 ] ).toBe( 'pull-files' );
		expect( filesArgs ).toContain( '--only=:wp-plugins:' );
		expect( filesArgs ).toContain( '--only=/srv/htdocs/wp-content/plugins/akismet' );
		expect( filesArgs ).not.toContain( '--filter=essential-files' );
		// The database step still runs (only files were restricted).
		const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
		expect( commands ).toContain( 'pull-db' );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( "places the pulled core over the site's own on a repeat pull, keeping the site's wp-config.php", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-core-' )
		);
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( path.join( sitePath, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( sitePath, 'wp-includes', 'version.php' ),
			"<?php\n$wp_version = '7.1.3';\n"
		);
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php // local config' );
		const reprint = stubReprint( sitePath );

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory,
				stateDirectory: path.join( technicalSiteDirectory, 'state' ),
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			false,
			{},
			knownContentDirMetadata
		);

		const calls = reprint.mock.calls.map( ( call ) => call[ 0 ] as string[] );
		expect( calls.map( ( args ) => args[ 0 ] ) ).toEqual( [ 'pull-files', 'pull-db' ] );
		expect( calls[ 0 ] ).toContain( '--include=:wp-core:' );
		// The mirror keeps the files the user added since the last pull.
		expect( calls[ 0 ] ).toContain( '--on-fs-root-nonempty=preserve-local' );
		expect(
			fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' )
		).toContain( PULLED_CORE_VERSION );
		expect( fs.readFileSync( path.join( sitePath, 'wp-config.php' ), 'utf8' ) ).toBe(
			'<?php // local config'
		);
		expect( fs.existsSync( path.join( sitePath, 'wordpress' ) ) ).toBe( false );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( "places the core the pull wrote at the remote's ABSPATH, leaving other WordPress copies in the site folder", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-abspath-' )
		);
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		const backup = path.join( sitePath, 'aaa-backup' );
		fs.mkdirSync( path.join( backup, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( backup, 'wp-includes', 'version.php' ),
			"<?php\n$wp_version = '6.0';\n"
		);
		fs.writeFileSync( path.join( backup, 'wp-login.php' ), '<?php // backup' );
		fs.writeFileSync( path.join( sitePath, 'notes.txt' ), 'local notes' );
		stubReprint( sitePath );

		try {
			await runFullPull(
				{
					sitePath,
					technicalSiteDirectory,
					stateDirectory: path.join( technicalSiteDirectory, 'state' ),
					localUrl: 'http://localhost:8881',
				},
				'https://example.com/?reprint-api-jetpack',
				false,
				false,
				{},
				{
					...knownContentDirMetadata,
					sourceSite: {
						...knownContentDirMetadata.sourceSite,
						wordpressVersion: PULLED_CORE_VERSION,
					},
				}
			);

			expect(
				fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' )
			).toContain( PULLED_CORE_VERSION );
			expect( fs.readFileSync( path.join( sitePath, 'wp-login.php' ), 'utf8' ) ).toBe(
				'<?php // pulled'
			);
			expect(
				fs.readFileSync( path.join( backup, 'wp-includes', 'version.php' ), 'utf8' )
			).toContain( "'6.0'" );
			expect( fs.readFileSync( path.join( backup, 'wp-login.php' ), 'utf8' ) ).toBe(
				'<?php // backup'
			);
			expect( fs.readFileSync( path.join( sitePath, 'notes.txt' ), 'utf8' ) ).toBe( 'local notes' );
			expect( fs.existsSync( path.join( sitePath, 'wordpress' ) ) ).toBe( false );
		} finally {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		}
	} );

	it( 'finishes placing core on resume after a pull stopped partway through it', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-core-resume-' )
		);
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( path.join( sitePath, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( sitePath, 'wp-includes', 'version.php' ),
			"<?php\n$wp_version = '7.1.3';\n"
		);
		fs.writeFileSync( path.join( sitePath, 'wp-login.php' ), '<?php // old' );
		stubReprint( sitePath );
		const pull = () =>
			runFullPull(
				{
					sitePath,
					technicalSiteDirectory,
					stateDirectory: path.join( technicalSiteDirectory, 'state' ),
					localUrl: 'http://localhost:8881',
				},
				'https://example.com/?reprint-api-jetpack',
				false,
				false,
				{},
				{
					...knownContentDirMetadata,
					sourceSite: {
						...knownContentDirMetadata.sourceSite,
						wordpressVersion: PULLED_CORE_VERSION,
					},
				}
			);
		// The pull stops after it has moved some of the pulled core into place.
		const rename = fs.renameSync;
		let moves = 0;
		const renameSpy = vi.spyOn( fs, 'renameSync' ).mockImplementation( ( from, to ) => {
			if ( ++moves === 3 ) {
				throw new Error( 'stopped' );
			}
			rename( from, to );
		} );

		try {
			await expect( pull() ).rejects.toThrow( 'stopped' );
			renameSpy.mockRestore();
			await pull();

			expect(
				fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' )
			).toContain( PULLED_CORE_VERSION );
			expect( fs.readFileSync( path.join( sitePath, 'wp-login.php' ), 'utf8' ) ).toBe(
				'<?php // pulled'
			);
			expect( fs.readFileSync( path.join( sitePath, 'wp-admin', 'index.php' ), 'utf8' ) ).toBe(
				'<?php // pulled'
			);
			expect( fs.existsSync( path.join( sitePath, 'wordpress' ) ) ).toBe( false );
		} finally {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		}
	} );

	describe( 'core selection', () => {
		const remoteVersion = PULLED_CORE_VERSION;
		let technicalSiteDirectory: string;
		let sitePath: string;

		const writeOwnCore = ( version: string ) => {
			fs.mkdirSync( path.join( sitePath, 'wp-includes' ), { recursive: true } );
			fs.writeFileSync(
				path.join( sitePath, 'wp-includes', 'version.php' ),
				`<?php\n$wp_version = '${ version }';\n`
			);
		};

		const siteCoreVersion = () =>
			fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' );

		const pull = async ( isFirstPull: boolean, selection = {} ) => {
			const reprint = stubReprint( sitePath );
			await runFullPull(
				{
					sitePath,
					technicalSiteDirectory,
					stateDirectory: path.join( technicalSiteDirectory, 'state' ),
					localUrl: 'http://localhost:8881',
				},
				'https://example.com/?reprint-api-jetpack',
				false,
				isFirstPull,
				selection,
				{
					...emptyReprintMetadata,
					sourceSite: {
						...emptyReprintMetadata.sourceSite,
						contentDirectory: '/srv/htdocs/wp-content',
						wordpressAbsolutePath: '/wordpress/core/7.1.4/',
						wordpressVersion: remoteVersion,
					},
				}
			);
			return reprint.mock.calls.map( ( call ) => call[ 0 ] as string[] );
		};

		beforeEach( () => {
			technicalSiteDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-core-' ) );
			sitePath = path.join( technicalSiteDirectory, 'site' );
		} );

		afterEach( () => {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		} );

		it( "keeps the site's own core when it runs the remote's version", async () => {
			writeOwnCore( remoteVersion );

			const calls = await pull( true );

			expect( calls[ 0 ] ).toContain( '--include=:wp-content:' );
			expect( calls[ 0 ] ).not.toContain( '--include=:wp-core:' );
			expect( siteCoreVersion() ).toContain( remoteVersion );
		} );

		it( "pulls core and places it over the site's when the site runs another version", async () => {
			writeOwnCore( '7.1.3' );

			const calls = await pull( false );

			expect( calls[ 0 ] ).toContain( '--include=:wp-core:' );
			expect( siteCoreVersion() ).toContain( remoteVersion );
		} );

		it( 'leaves core out of a selective pull that keeps it', async () => {
			writeOwnCore( remoteVersion );

			const calls = await pull( true, { fileOnlyPaths: [ ':wp-content:/plugins' ] } );

			expect( calls[ 0 ].filter( ( arg ) => arg.startsWith( '--only=' ) ) ).toEqual( [
				'--only=:wp-content:/plugins',
			] );
		} );

		it( 'adds core to a selective pull when the versions differ', async () => {
			writeOwnCore( '7.1.3' );

			const calls = await pull( false, { fileOnlyPaths: [ ':wp-content:/plugins' ] } );

			expect( calls[ 0 ].filter( ( arg ) => arg.startsWith( '--only=' ) ) ).toEqual( [
				'--only=:wp-core:',
				'--only=:wp-content:/plugins',
			] );
			expect( siteCoreVersion() ).toContain( remoteVersion );
		} );

		it( "pulls no files in a database-only pull of a site that runs the remote's core", async () => {
			writeOwnCore( remoteVersion );

			const calls = await pull( true, { databaseOnly: true } );

			expect( calls.map( ( args ) => args[ 0 ] ) ).toEqual( [ 'pull-db' ] );
		} );

		it( "pulls only core in a database-only first pull when the versions differ, leaving the site's wp-content in place", async () => {
			writeOwnCore( '7.1.3' );
			fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ), {
				recursive: true,
			} );

			const calls = await pull( true, { databaseOnly: true } );

			expect( calls.map( ( args ) => args[ 0 ] ) ).toEqual( [ 'pull-files', 'pull-db' ] );
			expect( calls[ 0 ].filter( ( arg ) => arg.startsWith( '--only=' ) ) ).toEqual( [
				'--only=:wp-core:',
			] );
			expect( siteCoreVersion() ).toContain( remoteVersion );
			expect(
				fs.existsSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ) )
			).toBe( true );
		} );

		it( 'only pulls the database when files are skipped, even when the versions differ', async () => {
			writeOwnCore( '7.1.3' );

			const calls = await pull( false, { skipFiles: true } );

			expect( calls.map( ( args ) => args[ 0 ] ) ).toEqual( [ 'pull-db' ] );
			expect( siteCoreVersion() ).toContain( '7.1.3' );
			expect( keepSqliteIntegrationUpdated ).not.toHaveBeenCalled();
		} );
	} );

	it( 'uses only the selected directories when uploads are omitted', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-skip-uploads-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );

		const reprint = stubReprint( sitePath );

		await runFullPull(
			{
				stateDirectory,
				sitePath,
				technicalSiteDirectory,
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			false,
			{ fileOnlyPaths: [ ':wp-content:/plugins', ':wp-content:/themes' ] },
			knownContentDirMetadata
		);

		const filesArgs = reprint.mock.calls[ 0 ][ 0 ] as string[];
		expect( filesArgs ).toContain( '--only=:wp-content:/plugins' );
		expect( filesArgs ).toContain( '--only=:wp-content:/themes' );
		expect( filesArgs ).not.toContain( '--exclude=:wp-uploads:' );
		expect( filesArgs ).not.toContain( '--filter=essential-files' );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( "leaves Reprint's damaged state for Reprint to recover", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-damaged-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.writeFileSync(
			path.join( stateDirectory, '.import-state.json' ),
			JSON.stringify( { command: 'files-pull', status: 'complete', preflight: { data: {} } } )
		);
		// Damage: the remote index is there but the local index is gone.
		fs.writeFileSync( path.join( stateDirectory, '.import-remote-index.jsonl' ), '{"p":1}\n' );

		const reprint = stubReprint( sitePath );

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory,
				stateDirectory,
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			true,
			{},
			knownContentDirMetadata
		);

		// Reprint owns recovery of its state. Studio must not delete its private state files
		// behind its back.
		expect( fs.existsSync( path.join( stateDirectory, '.import-remote-index.jsonl' ) ) ).toBe(
			true
		);
		expect(
			JSON.parse( fs.readFileSync( path.join( stateDirectory, '.import-state.json' ), 'utf-8' ) )
		).toEqual( { command: 'files-pull', status: 'complete', preflight: { data: {} } } );
		expect( ( reprint.mock.calls[ 0 ][ 0 ] as string[] )[ 0 ] ).toBe( 'pull-files' );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( 'ignores the selection sidecar unless the resolved selection is passed in', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-sidecar-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.writeFileSync(
			path.join( stateDirectory, '.import-state.json' ),
			JSON.stringify( { preflight: { data: {} } } )
		);
		// Selection captured in the sidecar, but the pull must ignore it for now.
		fs.writeFileSync(
			path.join( stateDirectory, 'selection.json' ),
			JSON.stringify( {
				skipDatabase: true,
				fileOnlyPaths: [ ':wp-plugins:', '/srv/htdocs/wp-content/plugins/akismet' ],
			} )
		);

		const reprint = stubReprint( sitePath );

		await runFullPull(
			{
				sitePath,
				technicalSiteDirectory,
				stateDirectory,
				localUrl: 'http://localhost:8881',
			},
			'https://example.com/?reprint-api-jetpack',
			false,
			true,
			{},
			knownContentDirMetadata
		);

		const passedArgs = reprint.mock.calls[ 0 ][ 0 ] as string[];
		expect( passedArgs ).not.toContain( '--no-db' );
		expect( passedArgs.some( ( a ) => a.startsWith( '--only' ) ) ).toBe( false );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	describe( 'when preflight exposes no content dir', () => {
		let technicalSiteDirectory: string;

		const sitePath = () => path.join( technicalSiteDirectory, 'site' );

		const session = () => ( {
			sitePath: sitePath(),
			technicalSiteDirectory,
			stateDirectory: path.join( technicalSiteDirectory, 'state' ),
			localUrl: 'http://localhost:8881',
		} );

		const siteSqlitePath = () => path.join( sitePath(), 'wp-content', 'database', '.ht.sqlite' );

		beforeEach( () => {
			technicalSiteDirectory = fs.mkdtempSync(
				path.join( os.tmpdir(), 'studio-pull-no-content-dir-' )
			);
		} );

		afterEach( () => {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		} );

		it.each( [
			[ 'a full pull', {} ],
			[ 'a pull of every file without the database', { skipDatabase: true } ],
		] )( 'refuses %s instead of pulling every file on the remote', ( _name, selection ) => {
			const reprint = vi.spyOn( reprintClient, 'runReprintCommandUntilComplete' );

			expect( () =>
				planReprintPull(
					session(),
					'https://example.com/?reprint-api-jetpack',
					false,
					true,
					selection
				)
			).toThrow( "Could not determine the remote site's wp-content directory" );
			expect( reprint ).not.toHaveBeenCalled();
		} );

		it( "still pulls only the database on a re-pull, into the site's wp-content", async () => {
			const reprint = stubReprint( sitePath() );

			await runFullPull( session(), 'https://example.com/?reprint-api-jetpack', false, false, {
				skipFiles: true,
			} );

			const calls = reprint.mock.calls.map( ( call ) => call[ 0 ] as string[] );
			expect( calls.map( ( args ) => args[ 0 ] ) ).toEqual( [ 'pull-db' ] );
			expect( calls[ 0 ] ).toContain( `--target-sqlite-path=${ siteSqlitePath() }` );
		} );

		it( 'still runs a database-only first pull, which pulls only core', async () => {
			const reprint = stubReprint( sitePath() );

			await downloadReprintPull(
				planReprintPull( session(), 'https://example.com/?reprint-api-jetpack', false, true, {
					databaseOnly: true,
				} )
			);

			const calls = reprint.mock.calls.map( ( call ) => call[ 0 ] as string[] );
			expect( calls[ 0 ][ 0 ] ).toBe( 'pull-files' );
			expect(
				calls[ 0 ].filter(
					( arg ) => arg.startsWith( '--only=' ) || arg.startsWith( '--include=' )
				)
			).toEqual( [ '--only=:wp-core:' ] );
			expect( calls[ 1 ] ).toContain( `--target-sqlite-path=${ siteSqlitePath() }` );
		} );
	} );

	it( 'propagates the reprint error and writes no progress file (resume is by derivation)', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-fail-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.writeFileSync(
			path.join( stateDirectory, '.import-state.json' ),
			JSON.stringify( { preflight: { data: {} } } )
		);

		vi.spyOn( reprintClient, 'runReprintCommandUntilComplete' ).mockRejectedValue(
			new Error( 'reprint exited with code 1' )
		);

		const metadata = {
			version: 1,
			importKey: 'fail',
			normalizedUrl: 'https://example.com/',
			siteName: 'example',
			sitePath,
			technicalSiteDirectory,
			stateDirectory,
			stage: 'initialized' as const,
			localUrl: 'http://localhost:8881',
			remoteSiteUrl: 'https://example.com',
		};

		await expect(
			runFullPull(
				metadata as never,
				'https://example.com/?reprint-api-jetpack',
				false,
				true,
				{},
				knownContentDirMetadata
			)
		).rejects.toThrow( 'reprint exited with code 1' );

		// No progress file is written on failure either — a re-run resumes by
		// re-invoking the idempotent pull, not by reading a stage cursor.
		expect( fs.existsSync( path.join( technicalSiteDirectory, 'pull.json' ) ) ).toBe( false );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );

	it( 'resumes an interrupted pull-db without running pull-files again, then merges the local wp-content it set aside', async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-resume-' )
		);
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		const localWpContent = path.join( technicalSiteDirectory, 'local-wp-content' );
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ), {
			recursive: true,
		} );

		// The first pull-db stops partway. Reprint then refuses `pull-files` until pull-db resumes.
		let pullDbFails = true;
		const reprint = stubReprint( sitePath, ( args ) => {
			if ( args[ 0 ] === 'pull-db' && pullDbFails ) {
				pullDbFails = false;
				throw new Error( 'SQL execution error at statement 2' );
			}
		} );

		const metadata = {
			sitePath,
			technicalSiteDirectory,
			stateDirectory,
			localUrl: 'http://localhost:8881',
		};
		const pull = () =>
			runFullPull(
				metadata,
				'https://example.com/?reprint-api-jetpack',
				false,
				true,
				{},
				knownContentDirMetadata
			);

		await expect( pull() ).rejects.toThrow( 'SQL execution error' );
		// The site's own wp-content waits, set aside, for the merge.
		expect( fs.existsSync( path.join( localWpContent, 'plugins', 'local-plugin' ) ) ).toBe( true );
		reprint.mockClear();
		await pull();

		const commands = reprint.mock.calls.map( ( call ) => ( call[ 0 ] as string[] )[ 0 ] );
		expect( commands ).toEqual( [ 'pull-db', 'merge-wp-content' ] );
		expect( reprint.mock.calls[ 1 ][ 0 ] ).toContain( `--from=${ localWpContent }` );
		expect( fs.existsSync( localWpContent ) ).toBe( false );

		fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
	} );
} );

describe( 'CLI: studio pull requires an existing site', () => {
	let fakeHome: string;

	afterEach( () => {
		vi.restoreAllMocks();
		vi.resetModules();
		if ( fakeHome ) {
			fs.rmSync( fakeHome, { recursive: true, force: true } );
		}
	} );

	/**
	 * Loads a fresh `pull` module whose config + pulls directories
	 * are anchored to a throwaway home, so the real `runCommand` never
	 * touches the developer's machine.
	 */
	async function loadRunCommandWithFakeHome() {
		fakeHome = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-existing-home-' ) );

		vi.resetModules();
		vi.doMock( 'os', async () => {
			const actual = await vi.importActual< typeof import('os') >( 'os' );
			return {
				...actual,
				default: { ...actual, homedir: () => fakeHome },
				homedir: () => fakeHome,
			};
		} );

		const mod = await import( '../pull' );
		return mod;
	}

	function pullsRoot() {
		return path.join( fakeHome, '.studio', 'pulls' );
	}

	it( 'errors when no Studio site exists at --path, before touching the remote', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		const sitePath = path.join( fakeHome, 'Studio', 'Missing-Site' );

		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' );

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow(
			'The specified directory is not added to Studio.'
		);

		// The site lookup fails up front, so the remote is never contacted and
		// no pull directory is created.
		expect( reprintSpy ).not.toHaveBeenCalled();
		expect( fs.existsSync( pullsRoot() ) ).toBe( false );
	} );

	it( 'pulls into the site resolved by --path, sourcing identity from the record and creating no new site', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [
			makeSiteRecord( { id: 'existing-id', name: 'Existing Site', path: sitePath } ),
		] );

		// Fail the first reprint call (preflight) so the pull stops before any
		// runtime is wired onto the record — we only assert it got past the
		// site lookup and drove the pipeline off the resolved record.
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockRejectedValue( new Error( 'stop after preflight' ) );
		const logSpy = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow();

		// The pipeline reached the remote (preflight is its first reprint call).
		expect( reprintSpy ).toHaveBeenCalled();
		expect( reprintSpy.mock.calls[ 0 ][ 0 ][ 0 ] ).toBe( 'preflight' );

		// The machine's key is installed on the remote, and preflight signs with it.
		const { ensureReprintKey } = await import( 'cli/lib/pull/reprint-key' );
		expect( ensureReprintKey ).toHaveBeenCalledWith(
			expect.objectContaining( {
				wpComSite: expect.objectContaining( { id: 22 } ),
				wpComToken: expect.objectContaining( { accessToken: 'access-token' } ),
			} )
		);
		expect( reprintSpy.mock.calls[ 0 ][ 0 ] ).toContain(
			'--private-key-path=/machine/reprint-key.pem'
		);

		// Messaging is driven off the existing record's name and path.
		const logged = logSpy.mock.calls.flat().join( '\n' );
		expect( logged ).toContain( 'Pulling "Existing Site"' );
		expect( logged ).toContain( sitePath );

		// No Studio-owned progress file is written — resume is by derivation.
		expect( fs.existsSync( path.join( pullsRoot(), 'existing-id', 'pull.json' ) ) ).toBe( false );

		// No second site was created. The single record keeps its pull
		// location (`technicalSiteDirectory`, recorded at pull start so `studio
		// delete` can clean it up even though this pull never reached the
		// linking step). Its status is untouched: the site is only marked
		// `pulling`/`pull-failed` once preflight succeeds and the pull starts
		// writing into the site directory, so a preflight-stage failure leaves
		// the record as it was (`ready`).
		const config = readSeededConfig( fakeHome );
		expect( config.sites ).toHaveLength( 1 );
		expect( config.sites[ 0 ].id ).toBe( 'existing-id' );
		expect( config.sites[ 0 ].status ).toBe( 'ready' );
		expect( config.sites[ 0 ].technicalSiteDirectory ).toBe(
			path.join( pullsRoot(), 'existing-id' )
		);
	} );

	it( 'says what it would pull on a dry run, before reaching the remote', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [ makeSiteRecord( { name: 'Existing Site', path: sitePath } ) ] );
		const reprint = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi.spyOn( reprint, 'runReprintCommandUntilComplete' );
		const logged = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );

		await expect(
			runCommand( sitePath, 'https://example.com', false, { skipDatabase: true }, undefined, {
				dryRun: true,
			} )
		).resolves.toBeUndefined();

		expect( logged.mock.calls.flat().join( '\n' ) ).toContain(
			'Pull Example (https://example.com) into "Existing Site"\nEnvironment: Production\nReplaces in the local site: files'
		);
		const { ensureReprintKey } = await import( 'cli/lib/pull/reprint-key' );
		expect( ensureReprintKey ).not.toHaveBeenCalled();
		expect( reprintSpy ).not.toHaveBeenCalled();
		expect( fs.existsSync( pullsRoot() ) ).toBe( false );
		const { saveCheckpointBefore } = await import( 'cli/lib/checkpoints' );
		expect( saveCheckpointBefore ).not.toHaveBeenCalled();
	} );

	it( 'finds the remote site when it is named with its provider', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		const site = mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [ makeSiteRecord( { name: 'Existing Site', path: sitePath } ) ] );
		const logged = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );

		await runCommand( sitePath, `wpcom:${ site.id }`, false, undefined, undefined, {
			dryRun: true,
		} );

		expect( logged.mock.calls.flat().join( '\n' ) ).toContain(
			'Pull Example (https://example.com) into "Existing Site"'
		);
	} );

	it( 'reports the Reprint source environment without inferring it from wpcomstaging.com', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		const source = mockWpComPullSource( 'https://example.wpcomstaging.com' );
		source.environmentType = 'production';
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [ makeSiteRecord( { path: sitePath } ) ] );
		const reprint = await import( 'cli/lib/pull/reprint-client' );
		vi.spyOn( reprint, 'runReprintCommandUntilComplete' ).mockRejectedValue(
			new Error( 'stop at preflight' )
		);
		const logged = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );
		await expect( runCommand( sitePath, source.url, false ) ).rejects.toThrow();
		expect( logged.mock.calls.flat().join( '\n' ) ).toContain(
			'Remote environment: {"isStaging":false,"environmentType":"production"}'
		);
	} );

	it( 'tells the app that a pull which failed at the remote left the site unchanged', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [ makeSiteRecord( { id: 'existing-id', path: sitePath } ) ] );
		const reprint = await import( 'cli/lib/pull/reprint-client' );
		vi.spyOn( reprint, 'runReprintCommandUntilComplete' ).mockRejectedValue(
			new Error( 'connection refused' )
		);
		const syncActivity = await import( 'cli/lib/sync-activity' );
		const reportSyncActivity = vi.spyOn( syncActivity, 'reportSyncActivity' );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow();

		expect( reportSyncActivity.mock.calls.at( -1 ) ).toEqual( [
			'existing-id',
			expect.objectContaining( { kind: 'error', direction: 'pull', localChangesApplied: false } ),
		] );
	} );

	it( 'exits non-zero when the remote site cannot be reached', async () => {
		const { commandHandler } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Existing-Site' );
		seedConfigSites( fakeHome, [
			makeSiteRecord( { id: 'existing-id', name: 'Existing Site', path: sitePath } ),
		] );
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		vi.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' ).mockRejectedValue(
			new Error( 'connection refused' )
		);
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		try {
			await commandHandler( {
				path: sitePath,
				remoteSite: 'https://example.com',
				verbose: false,
			} as Parameters< typeof commandHandler >[ 0 ] );

			// The host app reads the exit code to tell a failed pull from a successful one.
			expect( process.exitCode ).toBe( 1 );
		} finally {
			process.exitCode = undefined;
		}
	} );
} );

describe( 'CLI: studio pull delta re-pull of a completed pull', () => {
	let fakeHome: string;

	afterEach( () => {
		vi.restoreAllMocks();
		vi.resetModules();
		if ( fakeHome ) {
			fs.rmSync( fakeHome, { recursive: true, force: true } );
		}
	} );

	/**
	 * Same throwaway-home harness as the confirmation tests: anchors
	 * PULLS_ROOT and the Studio sites root to a temp directory so the
	 * real runCommand never touches the developer's machine.
	 */
	async function loadRunCommandWithFakeHome() {
		fakeHome = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-repull-home-' ) );

		vi.resetModules();
		vi.doMock( 'os', async () => {
			const actual = await vi.importActual< typeof import('os') >( 'os' );
			return {
				...actual,
				default: { ...actual, homedir: () => fakeHome },
				homedir: () => fakeHome,
			};
		} );

		const mod = await import( '../pull' );
		return mod;
	}

	it( 'runs a delta re-pull for a site that already completed a full import', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();

		const pullsRoot = path.join( fakeHome, '.studio', 'pulls' );
		// The pull directory is keyed by siteId now.
		const technicalSiteDirectory = path.join( pullsRoot, 'completed-id' );
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( fakeHome, 'Studio', 'My-Completed-Site' );

		// The local site is resolved by --path against the CLI config record.
		// `importComplete: true` is the durable marker that a full pull already
		// happened — it (not a pull.json stage) is what makes this a delta.
		seedConfigSites( fakeHome, [
			makeSiteRecord( {
				id: 'completed-id',
				name: 'My Completed Site',
				path: sitePath,
				importComplete: true,
				status: 'ready',
			} ),
		] );

		// Seed the prior pull's non-empty site directory and a cached preflight
		// response. There is no pull.json any more.
		fs.mkdirSync( stateDirectory, { recursive: true } );
		fs.mkdirSync( sitePath, { recursive: true } );
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php // flattened output' );
		fs.writeFileSync(
			path.join( stateDirectory, 'preflight.json' ),
			JSON.stringify( { siteurl: 'https://example.com' } )
		);

		// Fail the first reprint invocation so the re-pull stops right after
		// the preflight cache is dropped — we assert on the persisted state,
		// not on a full pipeline run.
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockRejectedValue( new Error( 'stop after repull reset' ) );
		const logSpy = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect( runCommand( sitePath, undefined, false ) ).rejects.toThrow();

		// A delta re-pull re-enters the pipeline (preflight is its first call)
		// rather than short-circuiting on the existing import.
		expect( reprintSpy ).toHaveBeenCalled();
		expect( reprintSpy.mock.calls[ 0 ][ 0 ][ 0 ] ).toBe( 'preflight' );

		const config = readSeededConfig( fakeHome );
		// The durable importComplete marker is preserved across the re-pull…
		expect( config.sites[ 0 ].importComplete ).toBe( true );
		// …and a preflight-stage failure leaves the site's status untouched: it
		// is only marked `pulling`/`pull-failed` once preflight succeeds and the
		// re-pull begins writing into the site directory.
		expect( config.sites[ 0 ].status ).toBe( 'ready' );

		// The cached preflight was dropped so connectivity is re-verified.
		expect( fs.existsSync( path.join( stateDirectory, 'preflight.json' ) ) ).toBe( false );

		// The non-empty site directory was not clobbered.
		expect( fs.existsSync( path.join( sitePath, 'wp-config.php' ) ) ).toBe( true );

		// The user sees delta-update messaging, not a no-op success.
		expect( logSpy.mock.calls.flat().join( '\n' ) ).toContain( 'Updating "My Completed Site"' );
	} );

	it( 'runs an essential-files reprint pull for a completed site without forcing, marking it pulling before the download', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();

		const sitePath = path.join( fakeHome, 'Studio', 'Stale-Filter-Site' );

		seedConfigSites( fakeHome, [
			makeSiteRecord( {
				id: 'stale-filter-id',
				name: 'Stale Filter Site',
				path: sitePath,
				importComplete: true,
				status: 'ready',
			} ),
		] );
		// Reprint creates the state directory; its commands are mocked here.
		fs.mkdirSync( path.join( fakeHome, '.studio', 'pulls', 'stale-filter-id', 'state' ), {
			recursive: true,
		} );

		const currentAction = await trackLoggerAction();
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockImplementation( async ( args ) => {
				if ( args[ 0 ] === 'preflight' ) {
					return {
						stdout: JSON.stringify( {
							data: {
								ok: true,
								database: {
									wp: {
										siteurl: 'https://example.com',
										table_prefix: 'wp_',
									},
								},
								php: { version: '8.3' },
							},
						} ),
						stderr: '',
						exitCode: 0,
					};
				}

				if ( args[ 0 ] === 'pull-metadata' ) {
					return {
						stdout: JSON.stringify( knownContentDirMetadata ),
						stderr: '',
						exitCode: 0,
					};
				}

				if ( args[ 0 ] === 'pull-files' ) {
					expect( args ).not.toContain( '--filter=essential-files' );
					// The site already runs from the folder a re-pull downloads into.
					expect( readSeededConfig( fakeHome ).sites[ 0 ].status ).toBe( 'pulling' );
					expect( currentAction() ).toBe( 'updateSite' );
					throw new Error( 'stop after files pull invocation' );
				}

				throw new Error( `Unexpected reprint command: ${ args[ 0 ] }` );
			} );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow(
			/stop after files pull invocation/
		);

		expect( reprintSpy.mock.calls.map( ( call ) => call[ 0 ][ 0 ] ) ).toEqual( [
			'preflight',
			'pull-metadata',
			'pull-files',
		] );
	} );

	it.each( [
		[ 'preflight', 'remote_backup' ],
		[ 'pull-files', 'remote_backup' ],
		[ 'pull-db', 'remote_backup' ],
	] )(
		'records an uncoded failure in %s as the step it happened in',
		async ( failingCommand, failureReason ) => {
			const { runCommand } = await loadRunCommandWithFakeHome();
			mockWpComPullSource();
			const sitePath = path.join( fakeHome, 'Studio', 'Failing-Site' );
			seedConfigSites( fakeHome, [
				makeSiteRecord( {
					id: 'failing-id',
					name: 'Failing Site',
					path: sitePath,
					importComplete: true,
					status: 'ready',
				} ),
			] );
			fs.mkdirSync( path.join( fakeHome, '.studio', 'pulls', 'failing-id', 'state' ), {
				recursive: true,
			} );

			const tracks = await import( 'cli/lib/tracks' );
			const recordTracksEvent = vi
				.spyOn( tracks, 'recordTracksEvent' )
				.mockResolvedValue( undefined );
			const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
			vi.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' ).mockImplementation(
				async ( args ) => {
					if ( args[ 0 ] === failingCommand ) {
						throw new Error( `${ failingCommand } crashed` );
					}
					const stdout =
						args[ 0 ] === 'preflight'
							? JSON.stringify( { data: { ok: true, php: { version: '8.3' } } } )
							: JSON.stringify( knownContentDirMetadata );
					return { stdout, stderr: '', exitCode: 0 };
				}
			);
			vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
			vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

			await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow();

			expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
				tracks.TRACKS_EVENTS.SYNC_PULL,
				expect.objectContaining( { success: false, failure_reason: failureReason } )
			);
		}
	);
} );

describe( 'CLI: studio pull first-pull selective sync', () => {
	let fakeHome: string;

	afterEach( () => {
		vi.restoreAllMocks();
		vi.resetModules();
		if ( fakeHome ) {
			fs.rmSync( fakeHome, { recursive: true, force: true } );
		}
	} );

	async function loadRunCommandWithFakeHome() {
		fakeHome = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-first-selective-' ) );

		vi.resetModules();
		vi.doMock( 'os', async () => {
			const actual = await vi.importActual< typeof import('os') >( 'os' );
			return {
				...actual,
				default: { ...actual, homedir: () => fakeHome },
				homedir: () => fakeHome,
			};
		} );

		const mod = await import( '../pull' );
		return mod;
	}

	it( 'refuses a full first pull when preflight exposes no content dir, before asking to confirm or changing the site', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Broken-Remote-Site' );
		seedConfigSites( fakeHome, [
			makeSiteRecord( { id: 'broken-id', name: 'Broken Remote Site', path: sitePath } ),
		] );
		fs.mkdirSync( path.join( fakeHome, '.studio', 'pulls', 'broken-id', 'state' ), {
			recursive: true,
		} );

		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockImplementation( async ( args ) => {
				const stdout =
					args[ 0 ] === 'preflight'
						? JSON.stringify( { data: { ok: true, php: { version: '8.3' } } } )
						: JSON.stringify( emptyReprintMetadata );
				return { stdout, stderr: '', exitCode: 0 };
			} );
		const review = vi.fn( async () => true );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect(
			runCommand( sitePath, 'https://example.com', false, undefined, undefined, { review } )
		).rejects.toThrow( "Could not determine the remote site's wp-content directory" );

		expect( review ).not.toHaveBeenCalled();
		expect( reprintSpy.mock.calls.map( ( call ) => call[ 0 ][ 0 ] ) ).toEqual( [
			'preflight',
			'pull-metadata',
		] );
		expect( readSeededConfig( fakeHome ).sites[ 0 ].status ).toBe( 'ready' );
	} );

	it( 'checks the remote again on the next pull after refusing one for its unknown content dir', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();
		const sitePath = path.join( fakeHome, 'Studio', 'Fixed-Remote-Site' );
		seedConfigSites( fakeHome, [
			makeSiteRecord( { id: 'fixed-id', name: 'Fixed Remote Site', path: sitePath } ),
		] );
		fs.mkdirSync( path.join( fakeHome, '.studio', 'pulls', 'fixed-id', 'state' ), {
			recursive: true,
		} );

		// The remote loads WordPress again once it's fixed, which its next preflight reports.
		let remoteFixed = false;
		let preflightReport = emptyReprintMetadata;
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockImplementation( async ( args ) => {
				if ( args[ 0 ] === 'preflight' ) {
					preflightReport = remoteFixed ? knownContentDirMetadata : emptyReprintMetadata;
					return {
						stdout: JSON.stringify( { data: { ok: true, php: { version: '8.3' } } } ),
						stderr: '',
						exitCode: 0,
					};
				}
				if ( args[ 0 ] === 'pull-metadata' ) {
					return { stdout: JSON.stringify( preflightReport ), stderr: '', exitCode: 0 };
				}
				throw new Error( `stop at ${ args[ 0 ] }` );
			} );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow(
			"Could not determine the remote site's wp-content directory"
		);
		remoteFixed = true;
		reprintSpy.mockClear();

		await expect( runCommand( sitePath, 'https://example.com', false ) ).rejects.toThrow(
			'stop at pull-files'
		);
		expect( reprintSpy.mock.calls.map( ( call ) => call[ 0 ][ 0 ] ) ).toEqual( [
			'preflight',
			'pull-metadata',
			'pull-files',
		] );
	} );

	it( 'accepts --only/--skip-database on a first pull, adds core, merges local content, and marks the site pulling before the download', async () => {
		const { runCommand } = await loadRunCommandWithFakeHome();
		mockWpComPullSource();

		const pullsRoot = path.join( fakeHome, '.studio', 'pulls' );
		const technicalSiteDirectory = path.join( pullsRoot, 'fresh-id' );
		const stateDirectory = path.join( technicalSiteDirectory, 'state' );
		const sitePath = path.join( fakeHome, 'Studio', 'My-Fresh-Site' );

		seedConfigSites( fakeHome, [
			makeSiteRecord( {
				id: 'fresh-id',
				name: 'My Fresh Site',
				path: sitePath,
				status: 'ready',
			} ),
		] );

		// The `studio create` install this first pull runs against: a real
		// wp-content with local changes plus the SQLite database.
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ), {
			recursive: true,
		} );
		fs.writeFileSync(
			path.join( sitePath, 'wp-content', 'plugins', 'local-plugin', 'plugin.php' ),
			'<?php // local'
		);
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'database' ), { recursive: true } );
		fs.writeFileSync( path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' ), 'local-db' );

		fs.mkdirSync( stateDirectory, { recursive: true } );
		const localWpContent = path.join( technicalSiteDirectory, 'local-wp-content' );

		let operationDuringPull: unknown;
		let statusDuringDownload: unknown;
		let actionDuringDownload: unknown;
		let siteWpContentDuringDownload: boolean | undefined;
		const currentAction = await trackLoggerAction();
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		const reprintSpy = vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockImplementation( async ( args ) => {
				if ( args[ 0 ] === 'preflight' ) {
					return {
						stdout: JSON.stringify( {
							data: {
								ok: true,
								database: { wp: { siteurl: 'https://example.com', table_prefix: 'wp_' } },
								php: { version: '8.3' },
							},
						} ),
						stderr: '',
						exitCode: 0,
					};
				}
				if ( args[ 0 ] === 'pull-metadata' ) {
					return {
						stdout: JSON.stringify( {
							...emptyReprintMetadata,
							sourceSite: {
								...emptyReprintMetadata.sourceSite,
								contentDirectory: '/srv/htdocs/wp-content',
							},
						} ),
						stderr: '',
						exitCode: 0,
					};
				}
				if ( args[ 0 ] === 'pull-files' ) {
					operationDuringPull = readSeededConfig( fakeHome ).sites[ 0 ].operation;
					statusDuringDownload = readSeededConfig( fakeHome ).sites[ 0 ].status;
					actionDuringDownload = currentAction();
					siteWpContentDuringDownload = fs.existsSync( path.join( sitePath, 'wp-content' ) );
					return { stdout: '{"ok":true}', stderr: '', exitCode: 0 };
				}
				if ( args[ 0 ] === 'merge-wp-content' ) {
					// Keeping the unselected local plugin and the kept database is
					// Reprint's job, through the merge this asks for.
					expect( args ).toContain( `--from=${ localWpContent }` );
					throw new Error( 'stop at merge-wp-content' );
				}
				throw new Error( `Unexpected reprint command: ${ args[ 0 ] }` );
			} );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect(
			runCommand( sitePath, 'https://example.com', false, {
				only: [ 'themes', 'plugins/jetpack' ],
				skipDatabase: true,
			} )
		).rejects.toThrow( /stop at merge-wp-content/ );

		expect( operationDuringPull ).toMatchObject( { kind: 'import' } );
		// Reprint downloads straight into the site folder, so the download already changes the
		// site, with its own wp-content set aside.
		expect( statusDuringDownload ).toBe( 'pulling' );
		expect( actionDuringDownload ).toBe( 'updateSite' );
		expect( siteWpContentDuringDownload ).toBe( false );
		const config = readSeededConfig( fakeHome );
		expect( config.sites[ 0 ].operation ).toBeUndefined();
		expect( config.sites[ 0 ].status ).toBe( 'pull-failed' );
		// A failed merge leaves the site's own content set aside for the next attempt to merge.
		expect( fs.readFileSync( path.join( localWpContent, 'database', '.ht.sqlite' ), 'utf8' ) ).toBe(
			'local-db'
		);

		// No pull-db: the database was skipped. CLI selections do not need a
		// remote tree lookup.
		expect( reprintSpy.mock.calls.map( ( call ) => call[ 0 ][ 0 ] ) ).toEqual( [
			'preflight',
			'pull-metadata',
			'pull-files',
			'merge-wp-content',
		] );

		// The include-list carries the core the remote runs plus the selection.
		const filesArgs = reprintSpy.mock.calls[ 2 ][ 0 ] as string[];
		expect( filesArgs ).toContain( '--only=:wp-core:' );
		expect( filesArgs ).toContain( '--only=:wp-content:/themes' );
		expect( filesArgs ).toContain( '--only=:wp-content:/plugins/jetpack' );

		// The persisted sidecar records the selection a resume reuses. Whether to pull core is
		// decided on each run.
		const sidecar = JSON.parse(
			fs.readFileSync( path.join( stateDirectory, 'selection.json' ), 'utf-8' )
		);
		expect( sidecar.fileOnlyPaths ).toEqual( [
			':wp-content:/themes',
			':wp-content:/plugins/jetpack',
		] );
		expect( sidecar.skipDatabase ).toBe( true );
	} );
} );

describe( 'CLI: studio pull of a running site', () => {
	let fakeHome: string;

	afterEach( () => {
		vi.restoreAllMocks();
		vi.resetModules();
		if ( fakeHome ) {
			fs.rmSync( fakeHome, { recursive: true, force: true } );
		}
	} );

	/**
	 * Loads `pull` against a throwaway home, with the site's server running and the steps that
	 * need a real server or network mocked. `events` records the server stop and the Reprint
	 * commands in the order they ran.
	 */
	async function loadPullOfRunningSite() {
		fakeHome = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-running-' ) );

		vi.resetModules();
		vi.doMock( 'os', async () => {
			const actual = await vi.importActual< typeof import('os') >( 'os' );
			return {
				...actual,
				default: { ...actual, homedir: () => fakeHome },
				homedir: () => fakeHome,
			};
		} );
		vi.doMock( 'cli/lib/wordpress-server-manager', async ( importOriginal ) => ( {
			...( await importOriginal< typeof import('cli/lib/wordpress-server-manager') >() ),
			isServerRunning: vi.fn( async () => ( { pid: 123, status: 'online' } ) ),
			stopWordPressServer: vi.fn(),
		} ) );
		vi.doMock( 'cli/lib/pull/pulled-site-server', () => ( { startPulledSite: vi.fn() } ) );
		vi.doMock( 'cli/lib/preview-sites', () => ( {
			wpcomPreviews: { list: vi.fn( async () => [] ) },
		} ) );
		vi.doMock( 'cli/lib/site-versions', () => ( { getSiteVersion: vi.fn( async () => 'v1' ) } ) );
		vi.doMock( '@studio/common/lib/remote-sites', () => ( { rememberRemoteSite: vi.fn() } ) );

		const pull = await import( '../pull' );
		const server = await import( 'cli/lib/wordpress-server-manager' );
		const { startPulledSite } = await import( 'cli/lib/pull/pulled-site-server' );
		return { runCommand: pull.runCommand, server, startPulledSite };
	}

	// The site runs the remote's core unless `coreVersion` says otherwise.
	function seedSite(
		over: Record< string, unknown > = {},
		{ coreVersion = PULLED_CORE_VERSION }: { coreVersion?: string } = {}
	) {
		const sitePath = path.join( fakeHome, 'Studio', 'Running-Site' );
		fs.mkdirSync( path.join( sitePath, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( sitePath, 'wp-includes', 'version.php' ),
			`<?php\n$wp_version = '${ coreVersion }';\n`
		);
		seedConfigSites( fakeHome, [
			makeSiteRecord( {
				id: 'running-id',
				name: 'Running Site',
				path: sitePath,
				latestCliPid: 123,
				...over,
			} ),
		] );
		fs.mkdirSync( path.join( fakeHome, '.studio', 'pulls', 'running-id', 'state' ), {
			recursive: true,
		} );
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'database' ), { recursive: true } );
		fs.writeFileSync( path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' ), 'local-db' );
		return sitePath;
	}

	async function stubReprintCommands(
		sitePath: string,
		events: string[],
		{ failAt }: { failAt?: string } = {}
	) {
		const reprintClientMod = await import( 'cli/lib/pull/reprint-client' );
		return vi
			.spyOn( reprintClientMod, 'runReprintCommandUntilComplete' )
			.mockImplementation( async ( args ) => {
				if ( args[ 0 ] === 'preflight' ) {
					return {
						stdout: JSON.stringify( { data: { ok: true, php: { version: '8.3' } } } ),
						stderr: '',
						exitCode: 0,
					};
				}
				if ( args[ 0 ] === 'pull-metadata' ) {
					return {
						stdout: JSON.stringify( {
							...knownContentDirMetadata,
							sourceSite: {
								...knownContentDirMetadata.sourceSite,
								wordpressVersion: PULLED_CORE_VERSION,
							},
						} ),
						stderr: '',
						exitCode: 0,
					};
				}
				events.push( args[ 0 ] );
				if ( args[ 0 ] === failAt ) {
					throw new Error( `stop at ${ failAt }` );
				}
				if ( args[ 0 ] === 'pull-files' && args.some( ( arg ) => arg.endsWith( '=:wp-core:' ) ) ) {
					writePulledCore( sitePath );
				}
				return { stdout: '{"ok":true}', stderr: '', exitCode: 0 };
			} );
	}

	it( "stops a running site's server before a first pull moves its wp-content aside, and starts it at the end", async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite();
		const events: string[] = [];
		vi.mocked( server.stopWordPressServer ).mockImplementation( async () => {
			events.push(
				fs.existsSync( path.join( sitePath, 'wp-content' ) ) ? 'stop' : 'stop after the move'
			);
		} );
		vi.mocked( startPulledSite ).mockImplementation( async () => {
			events.push( 'start' );
		} );
		await stubReprintCommands( sitePath, events );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await runCommand( sitePath, 'https://example.com', false, { only: [ 'themes' ] } );

		expect( events ).toEqual( [ 'stop', 'pull-files', 'pull-db', 'merge-wp-content', 'start' ] );
		expect( server.stopWordPressServer ).toHaveBeenCalledWith( 'running-id' );
		expect( startPulledSite ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 'running-id' } ),
			expect.anything(),
			{ restart: true }
		);
		const record = readSeededConfig( fakeHome ).sites[ 0 ];
		expect( record.status ).toBe( 'ready' );
		expect( record.latestCliPid ).toBeUndefined();
	} );

	it( 'stops a server started during preflight before a first pull moves the site', async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite();
		const events: string[] = [];
		const reprintCommand = await stubReprintCommands( sitePath, events );
		// Stopped when the pull begins; something starts it while preflight runs.
		vi.mocked( server.isServerRunning ).mockImplementation( async () =>
			reprintCommand.mock.calls.some( ( [ args ] ) => args[ 0 ] === 'preflight' )
				? ( { pid: 123, status: 'online' } as never )
				: ( undefined as never )
		);
		vi.mocked( server.stopWordPressServer ).mockImplementation( async () => {
			events.push( 'stop' );
		} );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await runCommand( sitePath, 'https://example.com', false, { only: [ 'themes' ] } );

		expect( events ).toEqual( [ 'stop', 'pull-files', 'pull-db', 'merge-wp-content' ] );
		expect( startPulledSite ).toHaveBeenCalledWith( expect.anything(), expect.anything(), {
			restart: true,
		} );
	} );

	it( "leaves the server stopped when a first pull fails after stopping it, as a pull-failed site can't start", async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite();
		const events: string[] = [];
		await stubReprintCommands( sitePath, events, { failAt: 'pull-files' } );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await expect(
			runCommand( sitePath, 'https://example.com', false, { only: [ 'themes' ] } )
		).rejects.toThrow( /stop at pull-files/ );

		expect( server.stopWordPressServer ).toHaveBeenCalledOnce();
		expect( startPulledSite ).not.toHaveBeenCalled();
		expect( readSeededConfig( fakeHome ).sites[ 0 ].status ).toBe( 'pull-failed' );
	} );

	it( 'keeps the server running through a re-pull, which moves nothing in the site folder', async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite( { importComplete: true } );
		const events: string[] = [];
		await stubReprintCommands( sitePath, events );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await runCommand( sitePath, 'https://example.com', false );

		expect( events ).toEqual( [ 'pull-files', 'pull-db' ] );
		expect( server.stopWordPressServer ).not.toHaveBeenCalled();
		expect( startPulledSite ).toHaveBeenCalledWith( expect.anything(), expect.anything(), {
			restart: false,
		} );
	} );

	it( 'keeps the server running through a re-pull that excludes the database, leaving it in place', async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite( { importComplete: true } );
		const events: string[] = [];
		await stubReprintCommands( sitePath, events );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await runCommand( sitePath, 'https://example.com', false, { skipDatabase: true } );

		expect( events ).toEqual( [ 'pull-files' ] );
		expect( server.stopWordPressServer ).not.toHaveBeenCalled();
		expect( startPulledSite ).toHaveBeenCalledWith( expect.anything(), expect.anything(), {
			restart: false,
		} );
		expect(
			fs.readFileSync( path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' ), 'utf8' )
		).toBe( 'local-db' );
	} );
	it( "stops a running site's server for a re-pull that replaces its core, and starts it at the end", async () => {
		const { runCommand, server, startPulledSite } = await loadPullOfRunningSite();
		mockWpComPullSource();
		const sitePath = seedSite( { importComplete: true }, { coreVersion: '7.1.3' } );
		const events: string[] = [];
		vi.mocked( server.stopWordPressServer ).mockImplementation( async () => {
			events.push( 'stop' );
		} );
		vi.mocked( startPulledSite ).mockImplementation( async () => {
			events.push( 'start' );
		} );
		await stubReprintCommands( sitePath, events );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );

		await runCommand( sitePath, 'https://example.com', false );

		expect( events ).toEqual( [ 'stop', 'pull-files', 'pull-db', 'start' ] );
		expect(
			fs.readFileSync( path.join( sitePath, 'wp-includes', 'version.php' ), 'utf8' )
		).toContain( PULLED_CORE_VERSION );
		// Not running once stopped, so `startPulledSite` starts it.
		expect( startPulledSite ).toHaveBeenCalledWith( expect.anything(), expect.anything(), {
			restart: false,
		} );
	} );
} );

describe( 'CLI: studio pull when a file in the site folder is open', () => {
	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it.each( [ 'EPERM', 'EBUSY', 'EACCES' ] )(
		'says what to close when moving wp-content aside fails with %s',
		async ( code ) => {
			const technicalSiteDirectory = fs.mkdtempSync(
				path.join( os.tmpdir(), 'studio-import-pull-locked-' )
			);
			const sitePath = path.join( technicalSiteDirectory, 'site' );
			fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins' ), { recursive: true } );
			const reprint = stubReprint( sitePath );
			vi.spyOn( fs, 'renameSync' ).mockImplementation( () => {
				throw Object.assign( new Error( `${ code }: operation not permitted, rename` ), {
					code,
				} );
			} );

			try {
				const plan = planReprintPull(
					{
						sitePath,
						technicalSiteDirectory,
						stateDirectory: path.join( technicalSiteDirectory, 'state' ),
						localUrl: 'http://localhost:8881',
					} as never,
					'https://example.com/?reprint-api-jetpack',
					false,
					true,
					{},
					knownContentDirMetadata
				);
				const error = await downloadReprintPull( plan ).catch( ( caught: Error ) => caught );

				expect( ( error as Error ).message ).toBe(
					`Could not move ${ path.join(
						sitePath,
						'wp-content'
					) }. Another program may have a file in it open: close any editor, terminal or file browser using the site folder, then run the pull again.`
				);
				expect( reprint ).not.toHaveBeenCalled();
			} finally {
				vi.restoreAllMocks();
				fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
			}
		}
	);
} );

describe( 'CLI: studio pull of a site on another volume than ~/.studio', () => {
	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( "moves the site's wp-content aside by copying it, keeping its links as links", async () => {
		const technicalSiteDirectory = fs.mkdtempSync(
			path.join( os.tmpdir(), 'studio-import-pull-exdev-' )
		);
		const sitePath = path.join( technicalSiteDirectory, 'site' );
		const localWpContent = path.join( technicalSiteDirectory, 'local-wp-content' );
		fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'local-plugin' ), {
			recursive: true,
		} );
		fs.writeFileSync(
			path.join( sitePath, 'wp-content', 'plugins', 'local-plugin', 'plugin.php' ),
			'<?php // local'
		);
		fs.symlinkSync(
			'../../srv/wordpress/plugins/akismet',
			path.join( sitePath, 'wp-content', 'plugins', 'akismet' )
		);
		stubReprint( sitePath );
		// A rename between the site folder and the pull's folder crosses volumes.
		const rename = fs.renameSync;
		const inSite = ( file: fs.PathLike ) =>
			! path.relative( sitePath, String( file ) ).startsWith( '..' );
		vi.spyOn( fs, 'renameSync' ).mockImplementation( ( from, to ) => {
			if ( inSite( from ) !== inSite( to ) ) {
				throw Object.assign( new Error( 'EXDEV: cross-device link not permitted, rename' ), {
					code: 'EXDEV',
				} );
			}
			rename( from, to );
		} );

		try {
			await downloadReprintPull(
				planReprintPull(
					{
						sitePath,
						technicalSiteDirectory,
						stateDirectory: path.join( technicalSiteDirectory, 'state' ),
						localUrl: 'http://localhost:8881',
					},
					'https://example.com/?reprint-api-jetpack',
					false,
					true,
					{},
					knownContentDirMetadata
				)
			);

			expect( fs.existsSync( path.join( sitePath, 'wp-content' ) ) ).toBe( false );
			expect(
				fs.readFileSync(
					path.join( localWpContent, 'plugins', 'local-plugin', 'plugin.php' ),
					'utf8'
				)
			).toBe( '<?php // local' );
			// Windows stores a relative link's target with its own separators.
			expect( fs.readlinkSync( path.join( localWpContent, 'plugins', 'akismet' ) ) ).toBe(
				path.join( '..', '..', 'srv', 'wordpress', 'plugins', 'akismet' )
			);
			expect( fs.readdirSync( technicalSiteDirectory ).sort() ).toEqual( [
				'local-wp-content',
				'site',
				'state',
			] );
		} finally {
			fs.rmSync( technicalSiteDirectory, { recursive: true, force: true } );
		}
	} );
} );

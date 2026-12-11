import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { PHPMYADMIN_DOWNLOAD_URL, PHPMYADMIN_VERSION } from '@wp-playground/tools';
import fs from 'fs-extra';
import { Response } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadServerFiles } from './server-files.ts';
import { zipFiles } from './zip-files.ts';

const VERSION_CHECK = 'https://api.wordpress.org/core/version-check/1.7/';
const RELEASE_LOOKUP =
	'https://api.github.com/repos/automattic/wp-cli-sqlite-command/releases/latest';
const SQLITE_COMMAND =
	'https://github.com/Automattic/wp-cli-sqlite-command/releases/download/v1.2.0/command.zip';
const WORDPRESS = 'https://wordpress.org/wordpress-6.9.2.zip';
const LATEST = 'https://wordpress.org/latest.zip';
const VERSION_FILE = 'latest/wordpress/wp-includes/version.php';
const OUTPUTS = [
	VERSION_FILE,
	'sqlite-database-integration/load.php',
	'wp-cli/wp-cli.phar',
	'sqlite-command/command.php',
	'phpmyadmin.zip',
	'wordpress-importer.zip',
	'simply-static.zip',
	'reprint/reprint.phar',
];

const urlHash = ( url ) => createHash( 'sha256' ).update( url ).digest( 'hex' );

async function makeZip( dir, name, files ) {
	const root = path.join( dir, name );
	for ( const [ file, contents ] of Object.entries( files ) ) {
		await fs.outputFile( path.join( root, file ), contents );
	}
	const archive = `${ root }.zip`;
	await zipFiles( archive, root, Object.keys( files ) );
	return fs.readFile( archive );
}

describe( 'downloadServerFiles', () => {
	let dir;
	let options;
	let fetcher;
	let offers;
	let wordpressBytes;
	let failLookup;
	let failDownloads;
	let missingVersionedZip;
	let warn;

	const output = ( relative ) => path.join( options.outputDir, relative );
	const manifest = () => fs.readJson( output( 'manifest.json' ) );
	const assetRequests = () =>
		fetcher.mock.calls
			.map( ( [ url ] ) => url )
			.filter( ( url ) => ! [ VERSION_CHECK, RELEASE_LOOKUP ].includes( url ) );
	const run = () => downloadServerFiles( options );

	beforeEach( async () => {
		dir = await fs.mkdtemp( path.join( os.tmpdir(), 'server-files-test-' ) );
		vi.stubEnv( 'STUDIO_FORCE_DOWNLOAD', '' );
		vi.spyOn( console, 'log' ).mockImplementation( () => {} );
		warn = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
		options = {
			cacheDir: path.join( dir, 'cache' ),
			outputDir: path.join( dir, 'wp-files' ),
			processingFiles: [ path.join( dir, 'processing.ts' ) ],
			packageJsonPath: ( name ) => path.join( dir, 'packages', name, 'package.json' ),
		};
		await fs.writeFile( options.processingFiles[ 0 ], 'original processing code' );
		for ( const name of [ '@wp-playground/tools', 'archiver', 'yauzl' ] ) {
			await fs.outputJson( options.packageJsonPath( name ), { version: '1.0.0' } );
		}
		offers = [
			{ response: 'autoupdate', version: '6.8' },
			{ response: 'upgrade', version: '6.9.2' },
			{ response: 'latest', version: '7.0' },
		];
		failLookup = new Set();
		failDownloads = false;
		wordpressBytes = await makeZip( dir, 'wordpress', {
			'wordpress/wp-includes/version.php': "<?php $wp_version = '6.9.2';",
		} );
		const archives = new Map( [
			[
				PHPMYADMIN_DOWNLOAD_URL,
				await makeZip( dir, 'pma', {
					[ `phpMyAdmin-${ PHPMYADMIN_VERSION }-english/index.php` ]: '<?php',
				} ),
			],
			[ SQLITE_COMMAND, await makeZip( dir, 'command', { 'command.php': '<?php' } ) ],
			[
				'https://github.com/WordPress/sqlite-database-integration/releases/download/v3.2.0/plugin-sqlite-database-integration.zip',
				await makeZip( dir, 'sqlite', { 'plugin-sqlite-database-integration/load.php': '<?php' } ),
			],
		] );
		const pluginZip = await makeZip( dir, 'plugin', { 'plugin/plugin.php': '<?php' } );
		missingVersionedZip = false;
		fetcher = vi.fn( async ( url ) => {
			if ( failLookup.has( url ) ) {
				throw new Error( 'Offline' );
			}
			if ( url === VERSION_CHECK ) {
				return Response.json( { offers } );
			}
			if ( url === RELEASE_LOOKUP ) {
				return Response.json( {
					tag_name: 'v1.2.0',
					assets: [ { browser_download_url: SQLITE_COMMAND } ],
				} );
			}
			if ( failDownloads ) {
				return new Response( null, { status: 403 } );
			}
			if ( missingVersionedZip && url.startsWith( 'https://wordpress.org/wordpress-' ) ) {
				return new Response( null, { status: 404 } );
			}
			if ( url === LATEST || url.startsWith( 'https://wordpress.org/wordpress-' ) ) {
				return new Response( wordpressBytes );
			}
			if ( archives.has( url ) ) {
				return new Response( archives.get( url ) );
			}
			return new Response( url.endsWith( '.zip' ) ? pluginZip : `download: ${ url }` );
		} );
		options.fetch = fetcher;
	} );

	afterEach( async () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		await fs.remove( dir );
	} );

	it( 'downloads the first eligible WordPress version and retains the CLI manifest fields', async () => {
		await run();
		expect( assetRequests()[ 0 ] ).toBe( WORDPRESS );
		expect( await manifest() ).toMatchObject( {
			wordpressVersion: '6.9.2',
			phpMyAdminHash: expect.stringMatching( /^[a-f0-9]{16}$/ ),
			sources: { wordpress: { url: WORDPRESS } },
		} );
	} );

	it( 'skips current outputs without downloading or re-extracting', async () => {
		await run();
		const marker = output( 'latest/wordpress/marker' );
		await fs.writeFile( marker, 'untouched' );
		const age = new Date( '2001-01-01' );
		await fs.utimes( output( 'manifest.json' ), age, age );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [] );
		expect( await fs.readFile( marker, 'utf8' ) ).toBe( 'untouched' );
		expect( ( await fs.stat( output( 'manifest.json' ) ) ).mtimeMs ).toBe( age.getTime() );
	} );

	it( 'rebuilds a new checkout from the download cache without requesting any assets', async () => {
		await run();
		options.outputDir = path.join( dir, 'another-checkout' );
		fetcher.mockClear();
		await run();
		expect( fetcher.mock.calls.map( ( [ url ] ) => url ).sort() ).toEqual(
			[ VERSION_CHECK, RELEASE_LOOKUP ].sort()
		);
		for ( const file of OUTPUTS ) {
			expect( await fs.pathExists( output( file ) ) ).toBe( true );
		}
	} );

	it( 'bypasses both skip and cache with STUDIO_FORCE_DOWNLOAD=1', async () => {
		await run();
		const firstDownloads = assetRequests();
		fetcher.mockClear();
		vi.stubEnv( 'STUDIO_FORCE_DOWNLOAD', '1' );
		await run();
		expect( assetRequests() ).toEqual( firstDownloads );
	} );

	it( 'keeps existing outputs when the lookups and WordPress fallback download fail', async () => {
		await run();
		const before = await manifest();
		failLookup.add( VERSION_CHECK ).add( RELEASE_LOOKUP );
		failDownloads = true;
		await run();
		expect( warn ).toHaveBeenCalledWith( expect.stringContaining( '[wordpress]' ) );
		expect( warn ).toHaveBeenCalledWith(
			'[sqlite-command] Error: Offline; keeping existing files'
		);
		expect( await manifest() ).toEqual( before );
	} );

	it( 'fails when a needed output is missing and cannot be resolved or downloaded', async () => {
		await run();
		await fs.remove( output( 'sqlite-command' ) );
		failLookup.add( RELEASE_LOOKUP );
		failDownloads = true;
		await expect( run() ).rejects.toThrow( /v1\.1\.13.*403/ );
	} );

	it( 'repatches only phpMyAdmin from cache when the installed tools version changes', async () => {
		await run();
		const before = await manifest();
		await fs.writeFile( output( 'phpmyadmin.zip' ), 'unpatched' );
		await fs.outputJson( options.packageJsonPath( '@wp-playground/tools' ), { version: '2.0.0' } );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [] );
		const after = await manifest();
		expect( after.sources.phpmyadmin.key ).not.toBe( before.sources.phpmyadmin.key );
		expect( after.phpMyAdminHash ).toBe( before.phpMyAdminHash );
		expect( { ...after.sources, phpmyadmin: before.sources.phpmyadmin } ).toEqual( before.sources );
	} );

	it( 'reprocesses all outputs from cache when the script hash changes', async () => {
		await run();
		const before = await manifest();
		const age = new Date( '2001-01-01' );
		for ( const file of OUTPUTS ) {
			await fs.utimes( output( file ), age, age );
		}
		await fs.writeFile( options.processingFiles[ 0 ], 'updated processing code' );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [] );
		const after = await manifest();
		for ( const [ name, source ] of Object.entries( before.sources ) ) {
			expect( after.sources[ name ].key ).not.toBe( source.key );
		}
		for ( const file of OUTPUTS ) {
			expect( ( await fs.stat( output( file ) ) ).mtimeMs ).toBeGreaterThan( age.getTime() );
		}
	} );

	it( 'restores a missing key output even when its destination and manifest match', async () => {
		await run();
		await fs.remove( output( VERSION_FILE ) );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [] );
		expect( await fs.readFile( output( VERSION_FILE ), 'utf8' ) ).toContain( '6.9.2' );
	} );

	it( 'falls back to latest.zip without caching or skipping the mutable URL', async () => {
		failLookup.add( VERSION_CHECK );
		await run();
		expect( assetRequests()[ 0 ] ).toBe( LATEST );
		expect( await fs.pathExists( path.join( options.cacheDir, urlHash( LATEST ) ) ) ).toBe( false );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [ LATEST ] );
	} );

	it( 'evicts old WordPress releases and unused cache files after 30 days', async () => {
		await run();
		const cached = ( name ) => path.join( options.cacheDir, name );
		const oldWordPress = cached( path.join( 'wordpress-6.9.2.zip', urlHash( WORDPRESS ) ) );
		const stale = cached( urlHash( 'https://example.test/unused.zip' ) );
		const fresh = cached( urlHash( 'https://example.test/recent.zip' ) );
		await fs.writeFile( stale, 'expired' );
		await fs.writeFile( fresh, 'recent' );
		const expired = new Date( Date.now() - 31 * 24 * 60 * 60 * 1000 );
		await fs.utimes( stale, expired, expired );
		expect( await fs.pathExists( oldWordPress ) ).toBe( true );
		offers = [ { response: 'latest', version: '6.10' } ];
		wordpressBytes = await makeZip( dir, 'wordpress-new', {
			'wordpress/wp-includes/version.php': "<?php $wp_version = '6.10';",
		} );
		await run();
		expect( await fs.pathExists( oldWordPress ) ).toBe( false );
		expect( await fs.pathExists( stale ) ).toBe( false );
		expect( await fs.pathExists( fresh ) ).toBe( true );
		expect(
			await fs.pathExists(
				cached(
					path.join( 'wordpress-6.10.zip', urlHash( 'https://wordpress.org/wordpress-6.10.zip' ) )
				)
			)
		).toBe( true );
	} );
	it( 'replaces a damaged cached download instead of failing every install', async () => {
		await run();
		const cached = path.join( options.cacheDir, 'wordpress-6.9.2.zip', urlHash( WORDPRESS ) );
		await fs.writeFile( cached, 'truncated' );
		options.outputDir = path.join( dir, 'another-checkout' );
		fetcher.mockClear();
		await run();
		expect( assetRequests() ).toEqual( [ WORDPRESS ] );
		expect( await fs.readFile( output( VERSION_FILE ), 'utf8' ) ).toContain( '6.9.2' );
		expect( await fs.readFile( cached ) ).toEqual( wordpressBytes );
	} );

	it( 'falls back to latest.zip when the versioned WordPress zip is unavailable', async () => {
		missingVersionedZip = true;
		await run();
		expect( assetRequests() ).toContain( LATEST );
		expect( ( await manifest() ).sources.wordpress.url ).toBe( LATEST );
		expect( await fs.readFile( output( VERSION_FILE ), 'utf8' ) ).toContain( '6.9.2' );
	} );

	it( 'refuses to install or cache an HTML page served in place of a plugin zip', async () => {
		const importer = 'https://downloads.wordpress.org/plugin/wordpress-importer.0.9.5.zip';
		const original = fetcher.getMockImplementation();
		fetcher.mockImplementation( async ( url, init ) =>
			url === importer ? new Response( '<!DOCTYPE html><p>Error</p>' ) : original( url, init )
		);
		await expect( run() ).rejects.toThrow( /not a valid \.zip/ );
		expect( await fs.pathExists( path.join( options.cacheDir, urlHash( importer ) ) ) ).toBe(
			false
		);
	} );

	it( 'removes staging directories and temp files left by an interrupted run', async () => {
		await run();
		const staging = output( '.wordpress-abc123' );
		const temp = output( 'wp-cli/wp-cli.phar.0b8f2a7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.tmp' );
		await fs.outputFile( path.join( staging, 'download.zip' ), 'partial' );
		await fs.outputFile( temp, 'partial' );
		await run();
		expect( await fs.pathExists( staging ) ).toBe( false );
		expect( await fs.pathExists( temp ) ).toBe( false );
		expect( await fs.pathExists( output( 'wp-cli/wp-cli.phar' ) ) ).toBe( true );
	} );
} );

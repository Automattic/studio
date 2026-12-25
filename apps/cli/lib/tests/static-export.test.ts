import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWpCliCommand, WpCliResponse } from 'cli/lib/run-wp-cli-command';
import { writeZip } from 'cli/tests/zip-fixture';
import { exportStaticSite } from '../static-export';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const bundle = vi.hoisted( () => ( { dir: '' } ) );

vi.mock( 'cli/lib/dependency-management/paths', () => ( {
	getBundledSimplyStaticZipPath: () => path.join( bundle.dir, 'simply-static.zip' ),
	getBundledStaticExportScriptPath: () => path.join( bundle.dir, 'static-export.php' ),
} ) );

vi.mock( 'cli/lib/run-wp-cli-command', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/run-wp-cli-command') >() ),
	runWpCliCommand: vi.fn(),
} ) );

const roots: string[] = [];

function tempDir(): string {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-static-export-' ) );
	roots.push( dir );
	return dir;
}

beforeAll( async () => {
	bundle.dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-static-export-bundle-' ) );
	await writeZip( path.join( bundle.dir, 'simply-static.zip' ), {
		'simply-static/simply-static.php': '<?php',
	} );
	fs.writeFileSync( path.join( bundle.dir, 'static-export.php' ), '<?php' );
} );

afterAll( () => fs.rmSync( bundle.dir, { recursive: true, force: true } ) );

function createSite(): ConfigSite {
	const sitePath = tempDir();
	fs.mkdirSync( path.join( sitePath, 'wp-content', 'database' ), { recursive: true } );
	const database = new DatabaseSync(
		path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' )
	);
	database.exec( 'CREATE TABLE wp_options (option_name TEXT)' );
	database.close();

	return { id: 'site-id', name: 'Site', path: sitePath, port: 8881 } as ConfigSite;
}

const stagingDirs = ( site: ConfigSite ) =>
	fs.readdirSync( site.path ).filter( ( name ) => name.startsWith( '.studio-static-export' ) );

// Stands in for the PHP driver: writes the export where Simply Static would.
function mockWpCli( exitCode = 0 ) {
	vi.mocked( runWpCliCommand ).mockImplementation( async ( site, args ) => {
		const driver = ( args as string[] )[ 1 ].replace( '--require=', '' );
		const stagingDir = path.join( site.path, path.dirname( driver ) );
		const config = JSON.parse( fs.readFileSync( path.join( stagingDir, 'config.json' ), 'utf8' ) );
		const snapshot = new DatabaseSync( path.join( stagingDir, config.databaseFile ) );
		snapshot.exec( "INSERT INTO wp_options VALUES ('simply-static')" );
		snapshot.close();
		fs.mkdirSync( path.join( stagingDir, 'output' ) );
		fs.writeFileSync( path.join( stagingDir, 'output', 'index.html' ), config.sourceUrl );
		fs.writeFileSync( path.join( stagingDir, 'skipped.json' ), '["http://localhost:8881/a.js"]' );

		return {
			response: new WpCliResponse(
				Readable.from( [ 'Fetched 3 of 3 pages/files\n' ] ),
				Readable.from( [ exitCode ? 'Error: boom' : '' ] ),
				Promise.resolve( exitCode )
			),
			[ Symbol.dispose ]() {},
		};
	} );
}

afterEach( () => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
	for ( const root of roots.splice( 0 ) ) {
		fs.rmSync( root, { recursive: true, force: true } );
	}
} );

describe( 'exportStaticSite', () => {
	it( 'exports through the staged driver without touching the site database', async () => {
		const site = createSite();
		const outputDir = path.join( tempDir(), 'out' );
		const progress: string[] = [];
		mockWpCli();

		const result = await exportStaticSite( {
			site,
			sourceUrl: 'http://localhost:8881',
			outputDir,
			onProgress: ( message ) => progress.push( message ),
		} );

		expect( result ).toEqual( { skippedUrls: [ 'http://localhost:8881/a.js' ] } );

		expect( runWpCliCommand ).toHaveBeenCalledWith( site, [
			'--no-color',
			expect.stringMatching( /^--require=\.studio-static-export-\w+\/static-export\.php$/ ),
			'--skip-plugins=simply-static',
			'studio-static-export',
		] );
		expect( fs.readFileSync( path.join( outputDir, 'index.html' ), 'utf8' ) ).toBe(
			'http://localhost:8881'
		);
		expect( progress ).toEqual( [ 'Fetched 3 of 3 pages/files' ] );
		expect( stagingDirs( site ) ).toEqual( [] );

		const database = new DatabaseSync(
			path.join( site.path, 'wp-content', 'database', '.ht.sqlite' )
		);
		expect( database.prepare( 'SELECT COUNT(*) AS count FROM wp_options' ).get() ).toEqual( {
			count: 0,
		} );
		database.close();
	} );

	it( 'moves the finished export over an explicitly replaceable folder', async () => {
		const site = createSite();
		const outputDir = tempDir();
		fs.writeFileSync( path.join( outputDir, 'old.html' ), 'old' );
		mockWpCli();
		const rename = vi.spyOn( fs.promises, 'rename' );

		await exportStaticSite( {
			site,
			sourceUrl: 'http://localhost:8881',
			outputDir,
			overwrite: true,
		} );

		expect( rename ).toHaveBeenCalledWith(
			expect.stringContaining( '.studio-static-export-' ),
			outputDir
		);
		expect( fs.readdirSync( outputDir ) ).toEqual( [ 'index.html' ] );
		expect( stagingDirs( site ) ).toEqual( [] );
	} );

	it.each( [ 'EXDEV', 'EACCES', 'EPERM', 'EBUSY' ] )(
		'copies when a move fails with %s',
		async ( code ) => {
			const site = createSite();
			const outputDir = path.join( tempDir(), 'new', 'out' );
			mockWpCli();
			vi.spyOn( fs.promises, 'rename' ).mockRejectedValueOnce(
				Object.assign( new Error(), { code } )
			);

			await exportStaticSite( { site, sourceUrl: 'http://localhost:8881', outputDir } );

			expect( fs.readFileSync( path.join( outputDir, 'index.html' ), 'utf8' ) ).toBe(
				'http://localhost:8881'
			);
			expect( stagingDirs( site ) ).toEqual( [] );
		}
	);

	it( 'keeps a hard-linked file independent of the original', async () => {
		const site = createSite();
		const outputDir = tempDir();
		const original = path.join( site.path, 'asset.txt' );
		fs.writeFileSync( original, 'original' );
		mockWpCli();

		await exportStaticSite( {
			site,
			sourceUrl: 'http://localhost:8881',
			outputDir,
			onProgress: () =>
				fs.linkSync(
					original,
					path.join( site.path, stagingDirs( site )[ 0 ], 'output', 'asset.txt' )
				),
		} );

		fs.writeFileSync( path.join( outputDir, 'asset.txt' ), 'changed' );
		expect( fs.readFileSync( original, 'utf8' ) ).toBe( 'original' );
	} );

	it( 'does not remove files added to an empty destination during the crawl', async () => {
		const site = createSite();
		const outputDir = tempDir();
		const keep = path.join( outputDir, 'index.html' );
		mockWpCli();

		await expect(
			exportStaticSite( {
				site,
				sourceUrl: 'http://localhost:8881',
				outputDir,
				onProgress: () => fs.writeFileSync( keep, 'new' ),
			} )
		).rejects.toThrow();

		expect( fs.readFileSync( keep, 'utf8' ) ).toBe( 'new' );
		expect( stagingDirs( site ) ).toEqual( [] );
	} );

	it( 'reports a failed export and cleans up the staging directory', async () => {
		const site = createSite();
		mockWpCli( 1 );

		await expect(
			exportStaticSite( {
				site,
				sourceUrl: 'http://localhost:8881',
				outputDir: path.join( tempDir(), 'out' ),
			} )
		).rejects.toThrow( 'Static export failed: Error: boom' );
		expect( stagingDirs( site ) ).toEqual( [] );
	} );

	it( 'refuses output directories that overlap the site or are not empty', async () => {
		const site = createSite();
		const nonEmpty = tempDir();
		fs.writeFileSync( path.join( nonEmpty, 'keep.txt' ), '' );

		for ( const outputDir of [ site.path, path.dirname( site.path ), nonEmpty ] ) {
			await expect(
				exportStaticSite( { site, sourceUrl: 'http://localhost:8881', outputDir } )
			).rejects.toThrow();
		}
		expect( runWpCliCommand ).not.toHaveBeenCalled();
		expect( fs.existsSync( path.join( nonEmpty, 'keep.txt' ) ) ).toBe( true );
	} );
} );

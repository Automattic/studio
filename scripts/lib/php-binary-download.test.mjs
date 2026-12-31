import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { fetch, Response } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadPhpBinary } from './php-binary-download.ts';

vi.mock( 'undici', async ( importOriginal ) => ( {
	...( await importOriginal() ),
	fetch: vi.fn(),
} ) );

const bytes = Buffer.from( 'PHP archive fixture' );
const hash = ( value ) => createHash( 'sha256' ).update( value ).digest( 'hex' );
const info = {
	url: 'https://example.test/php.zip',
	sha: hash( bytes ),
	patchVersion: '8.4.1',
	packageId: '8.4.1',
};

describe( 'downloadPhpBinary', () => {
	let dir;
	let cacheDir;
	let cached;
	let destination;
	let warn;

	const run = () => downloadPhpBinary( info, destination, 'linux-x64' );

	beforeEach( async () => {
		dir = await fs.mkdtemp( path.join( os.tmpdir(), 'php-binary-download-test-' ) );
		cacheDir = path.join( dir, 'cache' );
		cached = path.join( cacheDir, hash( info.url ) );
		destination = path.join( dir, 'php.zip' );
		vi.stubEnv( 'STUDIO_DOWNLOAD_CACHE_DIR', cacheDir );
		vi.stubEnv( 'STUDIO_FORCE_DOWNLOAD', '' );
		vi.spyOn( console, 'log' ).mockImplementation( () => {} );
		warn = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
		vi.spyOn( process.stdout, 'write' ).mockReturnValue( true );
		fetch.mockReset().mockImplementation( async () => new Response( bytes ) );
	} );

	afterEach( async () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		await fs.remove( dir );
	} );

	it( 'downloads a missing package and caches it by URL hash', async () => {
		await run();
		expect( fetch ).toHaveBeenCalledExactlyOnceWith( info.url, expect.any( Object ) );
		expect( await fs.readFile( destination ) ).toEqual( bytes );
		expect( await fs.readFile( cached ) ).toEqual( bytes );
	} );

	it( 'uses a verified cache entry without a request and refreshes its age', async () => {
		await fs.outputFile( cached, bytes );
		const yesterday = new Date( Date.now() - 24 * 60 * 60 * 1000 );
		await fs.utimes( cached, yesterday, yesterday );
		await run();
		expect( fetch ).not.toHaveBeenCalled();
		expect( await fs.readFile( destination ) ).toEqual( bytes );
		expect( ( await fs.stat( cached ) ).mtimeMs ).toBeGreaterThan( yesterday.getTime() );
	} );

	it( 'discards a damaged cache entry and replaces it with a verified download', async () => {
		await fs.outputFile( cached, 'damaged' );
		fetch.mockImplementationOnce( async () => {
			expect( await fs.pathExists( cached ) ).toBe( false );
			return new Response( bytes );
		} );
		await run();
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( await fs.readFile( destination ) ).toEqual( bytes );
		expect( await fs.readFile( cached ) ).toEqual( bytes );
	} );

	it( 'rejects an incorrect download without caching it', async () => {
		fetch.mockResolvedValueOnce( new Response( 'wrong package' ) );
		await expect( run() ).rejects.toThrow( 'SHA-256 mismatch' );
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( await fs.pathExists( cached ) ).toBe( false );
	} );

	it( 'bypasses cache reads and writes with STUDIO_FORCE_DOWNLOAD=1', async () => {
		await fs.outputFile( cached, bytes );
		const old = new Date( '2001-01-01' );
		await fs.utimes( cached, old, old );
		vi.stubEnv( 'STUDIO_FORCE_DOWNLOAD', '1' );
		await run();
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( await fs.readFile( destination ) ).toEqual( bytes );
		expect( ( await fs.stat( cached ) ).mtimeMs ).toBe( old.getTime() );
	} );

	it( 'prunes entries unused for over 30 days', async () => {
		await fs.outputFile( cached, bytes );
		const expired = new Date( Date.now() - 31 * 24 * 60 * 60 * 1000 );
		await fs.utimes( cached, expired, expired );
		await run();
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( ( await fs.stat( cached ) ).mtimeMs ).toBeGreaterThan( expired.getTime() );
	} );

	it( 'warns and downloads when the cache directory cannot be read', async () => {
		await fs.writeFile( cacheDir, 'not a directory' );
		await run();
		expect( warn ).toHaveBeenCalledWith(
			expect.stringContaining( 'Could not use the download cache' )
		);
		expect( fetch ).toHaveBeenCalledTimes( 1 );
		expect( await fs.readFile( destination ) ).toEqual( bytes );
	} );

	it( 'keeps the verified download when publishing the cache entry fails', async () => {
		vi.spyOn( fs, 'rename' ).mockRejectedValueOnce( new Error( 'Cache is read-only' ) );
		await run();
		expect( warn ).toHaveBeenCalledWith(
			expect.stringContaining( 'Could not write to the download cache' )
		);
		expect( await fs.readFile( destination ) ).toEqual( bytes );
		expect( await fs.readdir( cacheDir ) ).toEqual( [] );
	} );
} );

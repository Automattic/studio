import fs from 'fs';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';
import {
	calculateDirectorySizeForArchive,
	confineToRoot,
	readLastLines,
} from '@studio/common/lib/fs-utils';

describe( 'calculateDirectorySizeForArchive', () => {
	let tempDir: string;

	beforeEach( () => {
		tempDir = fs.mkdtempSync( path.join( os.tmpdir(), 'fs-utils-test-' ) );
	} );

	afterEach( () => {
		fs.rmSync( tempDir, { recursive: true, force: true } );
	} );

	it( 'sums the sizes of the directory contents', async () => {
		fs.writeFileSync( path.join( tempDir, 'a.php' ), '12345' );
		fs.mkdirSync( path.join( tempDir, 'nested' ) );
		fs.writeFileSync( path.join( tempDir, 'nested', 'b.php' ), '123' );

		await expect( calculateDirectorySizeForArchive( tempDir ) ).resolves.toBe( 8 );
	} );

	it( 'skips a dangling symlink instead of failing the size calculation', async () => {
		fs.writeFileSync( path.join( tempDir, 'a.php' ), '12345' );
		// A broken symlink whose target was never created — mirrors the WP Cloud
		// `advanced-cache.php` drop-in that a reprint pull leaves dangling.
		fs.symlinkSync(
			path.join( tempDir, 'wordpress/drop-ins/advanced-cache.php' ),
			path.join( tempDir, 'advanced-cache.php' )
		);
		const warnSpy = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );

		await expect( calculateDirectorySizeForArchive( tempDir ) ).resolves.toBe( 5 );
		expect( warnSpy ).toHaveBeenCalledWith( expect.stringContaining( 'advanced-cache.php' ) );

		warnSpy.mockRestore();
	} );

	it( 'counts the contents of a symlinked directory', async () => {
		fs.mkdirSync( path.join( tempDir, 'site' ) );
		fs.mkdirSync( path.join( tempDir, 'target' ) );
		fs.writeFileSync( path.join( tempDir, 'target', 'plugin.php' ), '1234567' );
		fs.symlinkSync(
			path.join( tempDir, 'target' ),
			path.join( tempDir, 'site', 'linked' ),
			'junction'
		);

		await expect( calculateDirectorySizeForArchive( path.join( tempDir, 'site' ) ) ).resolves.toBe(
			7
		);
	} );

	it( 'stops at a symlink back to a parent directory', async () => {
		fs.mkdirSync( path.join( tempDir, 'nested' ) );
		fs.writeFileSync( path.join( tempDir, 'nested', 'a.php' ), '12345' );
		fs.symlinkSync( tempDir, path.join( tempDir, 'nested', 'loop' ), 'junction' );

		await expect( calculateDirectorySizeForArchive( tempDir ) ).resolves.toBe( 5 );
	} );
} );

describe( 'confineToRoot', () => {
	const root = path.join( os.tmpdir(), 'studio-sites' );

	it( 'returns the resolved path for the root itself and its descendants', () => {
		expect( confineToRoot( root, root ) ).toBe( path.resolve( root ) );
		expect( confineToRoot( root, path.join( root, 'my-site' ) ) ).toBe(
			path.resolve( root, 'my-site' )
		);
	} );

	it( 'normalizes traversal segments that stay inside the root', () => {
		expect( confineToRoot( root, path.join( root, 'a', '..', 'b' ) ) ).toBe(
			path.resolve( root, 'b' )
		);
	} );

	it( 'returns null for traversal escapes and unrelated paths', () => {
		expect( confineToRoot( root, path.join( root, '..', 'secret' ) ) ).toBeNull();
		expect( confineToRoot( root, '/etc/passwd' ) ).toBeNull();
		expect( confineToRoot( root, `${ root }-other` ) ).toBeNull();
	} );

	it( 'resolves relative candidates against the root, not the cwd', () => {
		expect( confineToRoot( root, 'my-site' ) ).toBe( path.resolve( root, 'my-site' ) );
	} );
} );

describe( 'readLastLines', () => {
	let logPath: string;

	beforeEach( () => {
		const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-log-' ) );
		logPath = path.join( dir, 'debug.log' );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		fs.rmSync( path.dirname( logPath ), { recursive: true, force: true } );
	} );

	it( 'distinguishes a missing log from an empty one', () => {
		expect( readLastLines( logPath, 50 ) ).toBeUndefined();
		fs.writeFileSync( logPath, '' );
		expect( readLastLines( logPath, 50 ) ).toEqual( [] );
	} );

	it( 'reads complete non-blank lines without loading the whole log', () => {
		const end = Buffer.concat( [
			Buffer.from( '\n  Warning ⚠️  \r\n\t\r\nFatal error' ),
			Buffer.from( [ 0xff ] ),
		] );
		// Start the 64 KiB tail in the middle of the four-byte character.
		const prefix = Buffer.from( '📦' + 'x'.repeat( 64 * 1024 - end.length - 2 ) );
		fs.writeFileSync( logPath, Buffer.concat( [ prefix, end ] ) );
		const readFile = vi.spyOn( fs, 'readFileSync' );

		expect( readLastLines( logPath, 2 ) ).toEqual( [ '  Warning ⚠️  \r', 'Fatal error\ufffd' ] );
		expect( readFile ).not.toHaveBeenCalled();
	} );

	it( 'keeps the entire first requested line when it crosses the tail boundary', () => {
		const long = '警告'.repeat( 20000 );
		fs.writeFileSync( logPath, `old\n${ long }\n \nlast\n` );
		expect( readLastLines( logPath, 2 ) ).toEqual( [ long, 'last' ] );
	} );

	it( 'falls back to the complete log on a short read', () => {
		fs.writeFileSync( logPath, 'old\n'.repeat( 20000 ) + 'final\n' );
		vi.spyOn( fs, 'readSync' ).mockReturnValueOnce( 0 );
		expect( readLastLines( logPath, 1 ) ).toEqual( [ 'final' ] );
	} );
} );

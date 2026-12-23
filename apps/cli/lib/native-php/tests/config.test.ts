import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultPhpArgs, getNativePhpIniContents } from 'cli/lib/native-php/config';

const ASCII_PHP_BINARY_PATH = '/Users/studio/.studio/php-bin/8.4/php';
const spawnSyncMock = vi.hoisted( () => vi.fn() );
const phpBinary = vi.hoisted( () => ( { path: '' } ) );

vi.mock( 'node:child_process', () => {
	const mockedModule = { spawnSync: spawnSyncMock };
	return { ...mockedModule, default: mockedModule };
} );

vi.mock( 'cli/lib/dependency-management/paths', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/dependency-management/paths') >() ),
	getPhpBinaryPath: () => phpBinary.path,
} ) );

const originalPlatform = process.platform;

function setPlatform( platform: NodeJS.Platform ) {
	Object.defineProperty( process, 'platform', { value: platform } );
}

beforeEach( () => {
	phpBinary.path = ASCII_PHP_BINARY_PATH;
} );

afterEach( () => {
	setPlatform( originalPlatform );
	vi.resetAllMocks();
} );

describe( 'getNativePhpIniContents', () => {
	it( 'disables the request time limit so the cli-server SAPI 30s default does not apply', () => {
		const contents = getNativePhpIniContents( '8.4' );

		expect( contents.split( /\r?\n/ ) ).toContain( 'max_execution_time=0' );
	} );

	it( 'leaves extension loading to the statically linked binary on macOS and Linux', () => {
		setPlatform( 'darwin' );

		const contents = getNativePhpIniContents( '8.4' );

		expect( contents ).not.toContain( 'extension=soap' );
	} );

	it( 'loads SOAP from the DLL that ships in the Windows package', () => {
		setPlatform( 'win32' );

		const contents = getNativePhpIniContents( '8.4' );

		expect( contents.split( /\r?\n/ ) ).toContain( 'extension=soap' );
	} );

	it( 'points php.ini and extension_dir at the short name of a non-ASCII Windows path', () => {
		setPlatform( 'win32' );
		phpBinary.path = '/Users/José/.studio/php-bin/8.4/php';
		spawnSyncMock.mockReturnValue( { stdout: '/Users/JOS~1/.studio/php-bin/8.4\r\n' } );
		vi.spyOn( fs, 'existsSync' ).mockReturnValue( true );

		const contents = getNativePhpIniContents( '8.4' );
		const args = getDefaultPhpArgs( '8.4' );

		expect( contents.split( /\r?\n/ ) ).toContain(
			'extension_dir="/Users/JOS~1/.studio/php-bin/8.4/ext"'
		);
		expect( args.slice( 0, 2 ) ).toEqual( [
			'-c',
			path.join( '/Users/JOS~1/.studio/php-bin/8.4', 'php.ini' ),
		] );
	} );

	it( 'points the CA bundle at the real php-bin when it is reached through a link', () => {
		const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-php-ini-' ) );
		const realDir = path.join( root, 'real' );
		const linkedDir = path.join( root, 'linked' );
		fs.mkdirSync( realDir );
		fs.symlinkSync( realDir, linkedDir, 'junction' );
		phpBinary.path = path.join( linkedDir, 'php' );

		try {
			const caBundlePath = path
				.join( fs.realpathSync( realDir ), 'ca-bundle.crt' )
				.replace( /\\/g, '/' );

			expect( getNativePhpIniContents( '8.4' ) ).toContain( `curl.cainfo="${ caBundlePath }"` );
		} finally {
			fs.rmSync( root, { recursive: true, force: true } );
		}
	} );

	describe( 'without a usable 8.3 short name', () => {
		let root: string;
		let realDir: string;
		const originalProgramData = process.env.ProgramData;

		beforeEach( () => {
			root = fs.realpathSync( fs.mkdtempSync( path.join( os.tmpdir(), 'studio-php-junction-' ) ) );
			realDir = path.join( root, 'José', 'php-bin', '8.4' );
			fs.mkdirSync( realDir, { recursive: true } );
			process.env.ProgramData = path.join( root, 'ProgramData' );
			phpBinary.path = path.join( realDir, 'php' );
		} );

		afterEach( () => {
			process.env.ProgramData = originalProgramData;
			fs.rmSync( root, { recursive: true, force: true } );
		} );

		function getExtensionDir(): string | undefined {
			const line = getNativePhpIniContents( '8.4' )
				.split( /\r?\n/ )
				.find( ( entry ) => entry.startsWith( 'extension_dir=' ) );
			return line?.slice( 'extension_dir="'.length, -1 );
		}

		function expectJunctionToRealDir( extensionDir: string | undefined ) {
			// extension_dir uses forward slashes, as php.ini wants on Windows.
			const junctionDir = path.dirname( path.normalize( extensionDir ?? '' ) );
			expect( path.dirname( junctionDir ) ).toBe(
				path.join( root, 'ProgramData', 'Studio', 'php-paths' )
			);
			expect( fs.realpathSync.native( junctionDir ) ).toBe( fs.realpathSync.native( realDir ) );
		}

		it( 'rejects a short name cmd printed with ? for unrepresentable characters', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( {
				stdout: `${ path.join( root, '????', 'php-bin', '8.4' ) }\r\n`,
			} );

			expectJunctionToRealDir( getExtensionDir() );
		} );

		it( 'rejects a short name that does not exist', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( {
				stdout: `${ path.join( root, 'MISSING~9', 'php-bin', '8.4' ) }\r\n`,
			} );

			expectJunctionToRealDir( getExtensionDir() );
		} );

		it( 'links an ASCII junction to the real directory when cmd prints the long path', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( { stdout: `${ realDir }\r\n` } );

			expectJunctionToRealDir( getExtensionDir() );
		} );

		it( 'reuses a junction that already points at the real directory', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( { stdout: '' } );
			const first = getExtensionDir();
			const symlinkSpy = vi.spyOn( fs, 'symlinkSync' );

			expect( getExtensionDir() ).toBe( first );
			expect( symlinkSpy ).not.toHaveBeenCalled();
		} );

		it( 'repoints a junction left pointing at another directory', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( { stdout: '' } );
			const junctionDir = path.dirname( path.normalize( getExtensionDir() ?? '' ) );
			const otherDir = path.join( root, 'other' );
			fs.mkdirSync( otherDir );
			fs.unlinkSync( junctionDir );
			fs.symlinkSync( otherDir, junctionDir, 'junction' );

			expectJunctionToRealDir( getExtensionDir() );
		} );

		it( 'keeps the long path when the junction cannot be created', () => {
			setPlatform( 'win32' );
			spawnSyncMock.mockReturnValue( { stdout: '' } );
			vi.spyOn( fs, 'symlinkSync' ).mockImplementation( () => {
				throw new Error( 'EPERM' );
			} );

			expect( getExtensionDir() ).toBe( `${ realDir.replace( /\\/g, '/' ) }/ext` );
		} );
	} );

	it( 'keeps an ASCII Windows extension_dir as is', () => {
		setPlatform( 'win32' );

		const contents = getNativePhpIniContents( '8.4' );

		expect( contents ).toContain( 'extension_dir="/Users/studio/.studio/php-bin/8.4/ext"' );
		expect( spawnSyncMock ).not.toHaveBeenCalled();
	} );
} );

describe( 'getDefaultPhpArgs', () => {
	function getOpcacheDirectives( args: string[] ): string[] {
		return args.filter( ( arg ) => arg.startsWith( 'opcache.' ) );
	}

	it.each( [ 'darwin', 'linux', 'win32' ] as const )(
		'writes no opcache file cache on %s',
		( platform ) => {
			setPlatform( platform );
			const args = [ getDefaultPhpArgs( '8.4', { workerIndex: 0 } ), getDefaultPhpArgs( '8.4' ) ];

			expect( args.flat().join( ' ' ) ).not.toContain( 'opcache.file_cache' );
			expect( args.flat().join( ' ' ) ).not.toContain( 'opcache.enable_cli' );
		}
	);

	it( 'gives every Windows server worker spawn its own opcache segment', () => {
		setPlatform( 'win32' );
		const ids = [ 0, 1, 0 ].map( ( workerIndex ) =>
			getOpcacheDirectives( getDefaultPhpArgs( '8.4', { workerIndex } ) )
		);

		expect( ids.flat() ).toHaveLength( 3 );
		expect( new Set( ids.flat() ).size ).toBe( 3 );
		expect( getOpcacheDirectives( getDefaultPhpArgs( '8.4' ) ) ).toEqual( [] );
	} );

	it( 'omits Xdebug directives by default', () => {
		const args = getDefaultPhpArgs( '8.4' );

		expect( args.join( ' ' ) ).not.toContain( 'xdebug' );
	} );

	it( 'starts an Xdebug session on every request when enabled', () => {
		const args = getDefaultPhpArgs( '8.4', { enableXdebug: true } );

		expect( args ).toContain( 'xdebug.mode=debug' );
		expect( args ).toContain( 'xdebug.start_with_request=yes' );
	} );
} );

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultPhpArgs } from 'cli/lib/native-php/config';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { deleteSiteOpcache } from 'cli/lib/wp-cli-php-ini';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const spawnMock = vi.hoisted( () => vi.fn() );

vi.mock( 'node:child_process', () => {
	const mockedModule = { spawn: spawnMock, spawnSync: vi.fn() };
	return { ...mockedModule, default: mockedModule };
} );

vi.mock( 'cli/lib/dependency-management/paths', () => ( {
	getPhpBinaryPath: () => '/fake/php',
	getWpCliPharPath: () => '/fake/wp-cli.phar',
	getSqliteCommandPath: () => '/fake/sqlite-command',
	getBundledSendmailScriptPath: () => '/fake/sendmail.php',
} ) );

vi.mock( 'cli/lib/dependency-management/php-binary', () => ( {
	ensurePhpBinaryAvailable: vi.fn().mockResolvedValue( undefined ),
} ) );

vi.mock( 'cli/lib/native-php/php-process', () => ( {
	DETACH_FOR_GROUP_KILL: false,
	getPhpChildEnv: () => ( {} ),
	killPhpProcessTree: vi.fn(),
	reapPhpTreeOnInterrupt: () => () => {},
} ) );

vi.mock( '@studio/common/lib/mu-plugins', () => ( {
	writeStudioMuPlugins: vi.fn().mockResolvedValue( undefined ),
} ) );

const site: ConfigSite = {
	id: 'site-1',
	name: 'Site',
	path: '/fake/site',
	port: 8881,
	fileAccess: 'site-directory',
	phpVersion: '8.5',
};

const originalPlatform = process.platform;

function fakeChild() {
	const child = new EventEmitter() as EventEmitter & Record< string, unknown >;
	child.stdout = new PassThrough();
	child.stderr = new PassThrough();
	child.exitCode = null;
	child.signalCode = null;
	child.killed = false;
	queueMicrotask( () => child.emit( 'spawn' ) );
	return child;
}

beforeEach( () => {
	spawnMock.mockImplementation( () => fakeChild() );
} );

afterEach( () => {
	Object.defineProperty( process, 'platform', { value: originalPlatform } );
} );

describe( 'opcache file cache', () => {
	it( 'is on for WP-CLI, ahead of the phar, in a directory the site owns', async () => {
		using command = await runWpCliCommand( site, [ 'plugin', 'list' ] );
		void command;

		const [ , argv ] = spawnMock.mock.calls[ 0 ] as [ string, string[] ];
		const fileCacheArg = argv.find( ( arg ) => arg.startsWith( 'opcache.file_cache=' ) );
		expect( argv ).toEqual(
			expect.arrayContaining( [ 'opcache.enable_cli=1', 'opcache.file_cache_only=1' ] )
		);
		expect( fileCacheArg ).toBeDefined();
		const directory = fileCacheArg!.slice( 'opcache.file_cache='.length ).replace( /"/g, '' );
		expect( fs.statSync( directory ).isDirectory() ).toBe( true );
		expect( path.basename( directory ) ).toBe( site.id );
		// The phar must come after the -d flags, or PHP treats them as script arguments.
		expect( argv.indexOf( '/fake/wp-cli.phar' ) ).toBeGreaterThan(
			argv.indexOf( 'opcache.file_cache_only=1' )
		);
	} );

	it( "is off when the site's cache path isn't a directory PHP can write to", async () => {
		using first = await runWpCliCommand( site, [ 'option', 'get', 'home' ] );
		void first;
		const [ , firstArgv ] = spawnMock.mock.calls.at( -1 ) as [ string, string[] ];
		const directory = firstArgv
			.find( ( arg ) => arg.startsWith( 'opcache.file_cache=' ) )!
			.slice( 'opcache.file_cache='.length )
			.replace( /"/g, '' );
		fs.rmSync( directory, { recursive: true } );
		fs.writeFileSync( directory, '' );

		using second = await runWpCliCommand( site, [ 'option', 'get', 'home' ] );
		void second;
		fs.rmSync( directory );

		const [ , argv ] = spawnMock.mock.calls.at( -1 ) as [ string, string[] ];
		expect( argv.join( ' ' ) ).not.toContain( 'opcache' );
	} );

	it( "removes an older version's directory only once it's gone a week unused", async () => {
		vi.stubGlobal( '__STUDIO_CLI_VERSION__', '2.5.0' );
		const root = path.join( process.env.DEV_CONFIG_DIR!, 'opcache' );
		const weekAgo = new Date( Date.now() - 8 * 24 * 60 * 60 * 1000 );
		for ( const version of [ '2.3.0', '2.4.0', '9.0.0' ] ) {
			fs.mkdirSync( path.join( root, version ), { recursive: true } );
			fs.utimesSync( path.join( root, version ), weekAgo, weekAgo );
		}
		fs.utimesSync( path.join( root, '2.4.0' ), new Date(), new Date() );

		using command = await runWpCliCommand( site, [ 'option', 'get', 'home' ] );
		void command;
		vi.unstubAllGlobals();

		expect( fs.readdirSync( root ) ).toEqual(
			expect.arrayContaining( [ '2.4.0', '2.5.0', '9.0.0' ] )
		);
		expect( fs.readdirSync( root ) ).not.toContain( '2.3.0' );
	} );

	it( "is removed with the site, leaving other sites' caches", async () => {
		using first = await runWpCliCommand( site, [ 'option', 'get', 'home' ] );
		using second = await runWpCliCommand( { ...site, id: 'site-2' }, [ 'option', 'get', 'home' ] );
		void first;
		void second;
		const directories = spawnMock.mock.calls.slice( -2 ).map( ( [ , argv ] ) =>
			( argv as string[] )
				.find( ( arg ) => arg.startsWith( 'opcache.file_cache=' ) )!
				.slice( 'opcache.file_cache='.length )
				.replace( /"/g, '' )
		);

		deleteSiteOpcache( site.id );

		expect( fs.existsSync( directories[ 0 ] ) ).toBe( false );
		expect( fs.existsSync( directories[ 1 ] ) ).toBe( true );
	} );

	it.each( [ 'darwin', 'linux', 'win32' ] as const )(
		'is off for site server workers on %s',
		( platform ) => {
			Object.defineProperty( process, 'platform', { value: platform } );

			const args = getDefaultPhpArgs( '8.4', { workerIndex: 0 } ).join( ' ' );

			expect( args ).not.toContain( 'opcache.file_cache' );
			expect( args ).not.toContain( 'opcache.enable_cli' );
		}
	);
} );

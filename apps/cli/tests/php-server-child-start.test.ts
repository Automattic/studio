import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import nock from 'nock';
import { afterEach, expect, it, vi } from 'vitest';
import { requestSetAdminCredentials } from 'cli/lib/admin-credentials';
import { runBlueprint } from 'cli/lib/native-php/blueprints';
import { runPhpCommand, spawnPhpProcess, stopPhpChild } from 'cli/lib/native-php/php-process';
import { writeSiteUrlPrependFile } from 'cli/lib/native-php/site-setup';
import { getSiteDatabasePath } from 'cli/lib/sqlite-collations';
import { childMessageFromProcessManagerSchema } from 'cli/lib/types/wordpress-server-ipc';
import type { AddressInfo } from 'node:net';

const backends = new Map< EventEmitter, http.Server >();
let answerRequest: http.RequestListener = ( _req, res ) => res.end( 'WordPress' );

vi.mock( 'cli/lib/native-php/php-process', () => ( {
	runPhpCommand: vi.fn( async () => ( { stdout: '0' } ) ),
	spawnPhpProcess: vi.fn( ( [ , address ]: string[] ) => {
		const child = new EventEmitter();
		const server = http.createServer( ( req, res ) => answerRequest( req, res ) );
		backends.set( child, server );
		server.listen( Number( address.split( ':' )[ 1 ] ), '127.0.0.1', () => child.emit( 'spawn' ) );
		return child;
	} ),
	killAllLivePhpProcesses: vi.fn(),
	stopPhpChild: vi.fn( async ( child: EventEmitter ) => {
		const server = backends.get( child )!;
		await new Promise< void >( ( resolve ) => server.close( () => resolve() ) );
		backends.delete( child );
	} ),
} ) );
vi.mock( 'cli/lib/native-php/site-setup', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/native-php/site-setup') >() ),
	ensureWpConfig: vi.fn(),
	writeSiteUrlPrependFile: vi.fn( () => '/tmp/prepend.php' ),
} ) );
vi.mock( '@studio/common/lib/mu-plugins', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/mu-plugins') >() ),
	writeStudioMuPlugins: vi.fn(),
} ) );
vi.mock( 'cli/lib/native-php/phpmyadmin', () => ( {
	writeNativePhpMyAdminWpEnv: vi.fn(),
	getNativePhpMyAdminWpEnvPath: vi.fn( () => '/tmp/phpmyadmin-wp-env.php' ),
	getPhpMyAdminSessionPath: vi.fn( () => '/tmp/session' ),
} ) );
vi.mock( 'cli/lib/dependency-management/phpmyadmin', () => ( {
	getPhpMyAdminPath: vi.fn( () => '/tmp/phpmyadmin' ),
	installBundledPhpMyAdmin: vi.fn( async () => {} ),
} ) );
vi.mock( 'cli/lib/native-php/blueprints', () => ( { runBlueprint: vi.fn() } ) );
vi.mock( 'cli/lib/admin-credentials', () => ( { requestSetAdminCredentials: vi.fn() } ) );
vi.mock( '@studio/common/sites/site-email-path', () => ( {
	getSiteEmailDirectory: () => os.tmpdir(),
} ) );

afterEach( async () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
	await Promise.all(
		Array.from(
			backends.values(),
			( server ) =>
				new Promise< void >( ( resolve ) => {
					server.close( () => resolve() );
					server.closeAllConnections();
				} )
		)
	);
	backends.clear();
	answerRequest = ( _req, res ) => res.end( 'WordPress' );
} );

async function withServerChild(
	run: ( child: typeof import('cli/php-server-child') ) => Promise< void >
) {
	vi.resetModules();
	const events = [ 'message', 'disconnect', 'SIGTERM', 'SIGINT', 'exit' ] as const;
	const emitter: EventEmitter = process;
	const listeners = new Map( events.map( ( event ) => [ event, emitter.listeners( event ) ] ) );
	const originalSend = process.send;
	process.send = vi.fn();
	try {
		await run( await import( 'cli/php-server-child' ) );
	} finally {
		process.send = originalSend;
		for ( const event of events ) {
			for ( const listener of emitter.listeners( event ) ) {
				if ( ! listeners.get( event )?.includes( listener ) ) {
					if ( event === 'exit' && listener.name === 'killPhpProcess' ) {
						listener();
					}
					emitter.removeListener( event, listener as ( ...args: unknown[] ) => void );
				}
			}
		}
	}
}

it.each( [
	{ database: true, redirect: undefined, check: false, install: false },
	{ database: true, redirect: '/wp-admin/install.php?step=1', check: false, install: true },
	{
		database: true,
		redirect: 'http://localhost/wp-admin/install.php',
		check: false,
		install: true,
	},
	{ database: true, redirect: '/wp-login.php', check: false, install: false },
	{ database: true, nestedCore: true, check: false, install: false },
	{ database: true, missingLoader: true, check: false, install: false },
	{ database: true, autoPrependFile: 'runtime.php', check: false, install: false },
	{ database: false, redirect: undefined, check: true, install: true },
	{ database: true, blueprint: true, redirect: undefined, check: true, install: true },
] )(
	'starts with $database database, $redirect redirect, blueprint=$blueprint (case %#)',
	async ( scenario ) => {
		const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-start-test-' ) );
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => {
				const redirect = scenario.redirect;
				return new Response( null, {
					status: redirect ? 302 : 200,
					headers: redirect ? { location: redirect } : {},
				} );
			} )
		);
		try {
			if ( ! scenario.nestedCore ) {
				fs.writeFileSync( path.join( sitePath, 'wp-settings.php' ), '' );
			}
			if ( ! scenario.missingLoader ) {
				fs.writeFileSync( path.join( sitePath, 'wp-load.php' ), '' );
			}
			if ( scenario.database ) {
				const databasePath = getSiteDatabasePath( sitePath );
				fs.mkdirSync( path.dirname( databasePath ), { recursive: true } );
				fs.writeFileSync( databasePath, '' );
			}
			await withServerChild( async () => {
				const handleMessage = process.listeners( 'message' ).at( -1 ) as (
					message: object
				) => Promise< void >;
				await handleMessage( {
					messageId: 'test-start',
					topic: 'start-server',
					data: {
						config: {
							siteId: 'test',
							sitePath,
							port: 0,
							fileAccess: 'all-files',
							autoPrependFile: scenario.autoPrependFile,
							...( scenario.blueprint ? { blueprint: { contents: {}, uri: 'test' } } : {} ),
						},
					},
				} );
				const phases = vi
					.mocked( process.send! )
					.mock.calls.map( ( [ message ] ) => message )
					.map( ( message ) =>
						childMessageFromProcessManagerSchema.safeParse( {
							process: { name: 'test', pm_id: 1 },
							raw: message,
						} )
					)
					.flatMap( ( result ) =>
						result.success && result.data.raw.topic === 'start-phase'
							? [ result.data.raw.data ]
							: []
					);
				expect( phases.filter( ( { phase } ) => phase === 'php_workers' ) ).toHaveLength( 1 );
				const probe = vi.mocked( fetch ).mock.calls[ 0 ][ 0 ];
				expect( new URL( String( probe ) ).pathname ).toBe(
					scenario.nestedCore || scenario.missingLoader || scenario.autoPrependFile
						? '/'
						: '/wp-load.php'
				);
				const commands = vi.mocked( runPhpCommand ).mock.calls.map( ( [ args ] ) => args );
				expect(
					commands.some(
						( args ) => args[ 0 ] === '-r' && String( args[ 1 ] ).includes( 'is_blog_installed' )
					)
				).toBe( scenario.check );
				expect(
					commands.some( ( args ) => args[ args.indexOf( 'core' ) + 1 ] === 'install' )
				).toBe( scenario.install );
				expect( runBlueprint ).toHaveBeenCalledTimes( scenario.blueprint ? 1 : 0 );
				expect(
					vi
						.mocked( spawnPhpProcess )
						.mock.calls.map( ( [ , options ] ) => options?.env?.STUDIO_SITE_HOST )
				).toEqual( [ 'localhost' ] );
				expect( requestSetAdminCredentials ).toHaveBeenCalledTimes(
					scenario.install && ! scenario.blueprint ? 0 : 1
				);
			} );
		} finally {
			fs.rmSync( sitePath, { recursive: true, force: true } );
		}
	}
);

it( 'releases surplus workers after idle and serves the next burst on the same listener', async () => {
	const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-idle-test-' ) );
	const idleTimeoutMs = 20;
	// Capture the public server's ephemeral port without reserving a fixed port in the test.
	const createServer = http.createServer;
	const servers = vi
		.spyOn( http, 'createServer' )
		.mockImplementation( ( listener ) => createServer( listener as http.RequestListener ) );
	try {
		nock.enableNetConnect( /^(localhost|127\.0\.0\.1):/ );
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => new Response( null ) )
		);
		vi.useFakeTimers( { toFake: [ 'setTimeout', 'clearTimeout' ] } );
		await withServerChild( async ( { startServer } ) => {
			await startServer(
				{ siteId: 'idle-test', sitePath, port: 0, fileAccess: 'all-files', phpWorkers: 2 },
				new AbortController().signal,
				idleTimeoutMs
			);
			const front = servers.mock.results.find(
				( result ) =>
					( result.value as http.Server ).address() &&
					! [ ...backends.values() ].includes( result.value as http.Server )
			)!.value as http.Server;
			const { port } = front.address() as AddressInfo;
			const request = async () => {
				const [ res ] = await once( http.get( { port, path: '/', agent: false } ), 'response' );
				const chunks: Buffer[] = [];
				for await ( const chunk of res ) {
					chunks.push( chunk );
				}
				expect( res.statusCode ).toBe( 200 );
				expect( Buffer.concat( chunks ).toString() ).toBe( 'WordPress' );
			};
			const burst = () => {
				// Hold the first backend request until both have been dispatched.
				const responses: http.ServerResponse[] = [];
				answerRequest = ( _req, res ) => {
					responses.push( res );
					if ( responses.length === 2 ) {
						responses.forEach( ( response ) => response.end( 'WordPress' ) );
					}
				};
				return Promise.all( [ request(), request() ] );
			};

			await burst();
			const [ primary, surplus ] = backends.keys();
			const surplusClosed = once( backends.get( surplus )!, 'close' );
			await vi.advanceTimersByTimeAsync( idleTimeoutMs );
			await surplusClosed;
			expect( stopPhpChild ).toHaveBeenCalledWith(
				surplus,
				expect.any( Number ),
				expect.any( Function )
			);
			expect( [ ...backends.keys() ] ).toEqual( [ primary ] );
			await burst();
			expect( spawnPhpProcess ).toHaveBeenCalledTimes( 3 );
		} );
	} finally {
		nock.disableNetConnect();
		fs.rmSync( sitePath, { recursive: true, force: true } );
	}
} );

it( 'lets the Site directory jail load the files the router requires', async () => {
	const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-jail-test-' ) );
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => new Response( null ) )
	);
	try {
		await withServerChild( async ( { startServer } ) => {
			await startServer(
				{ siteId: 'jail-test', sitePath, port: 0, fileAccess: 'site-directory' },
				new AbortController().signal,
				60_000
			);
			const phpDirectory = path.resolve( import.meta.dirname, '..', 'php' );
			const router = fs.readFileSync( path.join( phpDirectory, 'router.php' ), 'utf8' );
			const requiredFiles = [ ...router.matchAll( /__DIR__ \. '\/([^']+)'/g ) ].map(
				( [ , file ] ) => path.join( phpDirectory, file )
			);
			expect( requiredFiles ).toContain( path.join( phpDirectory, 'missing-image-size.php' ) );

			const [ , , , openBasedir ] = vi.mocked( writeSiteUrlPrependFile ).mock.calls.at( -1 )!;
			for ( const file of [ path.join( phpDirectory, 'router.php' ), ...requiredFiles ] ) {
				expect( openBasedir ).toContain( file );
			}
			expect( openBasedir ).not.toContain( phpDirectory );
		} );
	} finally {
		fs.rmSync( sitePath, { recursive: true, force: true } );
	}
} );

async function canListen( port: number, host: string ): Promise< boolean > {
	const server = net.createServer();
	try {
		await new Promise< void >( ( resolve, reject ) => {
			server.once( 'error', reject );
			server.listen( port, host, resolve );
		} );
	} catch {
		return false;
	}
	await new Promise< void >( ( resolve ) => server.close( () => resolve() ) );
	return true;
}

async function get( host: string, port: number ): Promise< string > {
	const [ res ] = await once( http.get( { host, port, path: '/', agent: false } ), 'response' );
	const chunks: Buffer[] = [];
	for await ( const chunk of res ) {
		chunks.push( chunk );
	}
	return Buffer.concat( chunks ).toString();
}

async function withProxy(
	port: number,
	run: ( proxyPort: number, child: typeof import('cli/php-server-child') ) => Promise< void >
) {
	const sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-proxy-test-' ) );
	const createServer = http.createServer;
	const servers = vi
		.spyOn( http, 'createServer' )
		.mockImplementation( ( listener ) => createServer( listener as http.RequestListener ) );
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => new Response( null ) )
	);
	nock.enableNetConnect( () => true );
	try {
		await withServerChild( async ( child ) => {
			await child.startServer(
				{ siteId: 'proxy-test', sitePath, port, fileAccess: 'all-files' },
				new AbortController().signal,
				60_000
			);
			const front = servers.mock.results
				.map( ( result ) => result.value as http.Server )
				.find( ( server ) => server.address() && ! [ ...backends.values() ].includes( server ) )!;
			await run( ( front.address() as AddressInfo ).port, child );
		} );
	} finally {
		nock.disableNetConnect();
		fs.rmSync( sitePath, { recursive: true, force: true } );
	}
}

it( 'serves the site on both loopback addresses', async () => {
	const hasIpv6 = await canListen( 0, '::1' );
	await withProxy( 0, async ( port ) => {
		expect( await get( '127.0.0.1', port ) ).toBe( 'WordPress' );
		if ( hasIpv6 ) {
			expect( await get( '::1', port ) ).toBe( 'WordPress' );
		}
	} );
} );

it( 'fails with EADDRINUSE and holds no address when 127.0.0.1 is taken', async () => {
	const blocker = net.createServer();
	await new Promise< void >( ( resolve ) => blocker.listen( 0, '127.0.0.1', resolve ) );
	const { port } = blocker.address() as AddressInfo;
	const hasIpv6 = await canListen( port, '::1' );
	try {
		await expect( withProxy( port, async () => {} ) ).rejects.toMatchObject( {
			code: 'EADDRINUSE',
		} );
		if ( hasIpv6 ) {
			expect( await canListen( port, '::1' ) ).toBe( true );
		}
	} finally {
		await new Promise< void >( ( resolve ) => blocker.close( () => resolve() ) );
	}
} );

it( 'frees both loopback addresses when the server stops', async () => {
	const hasIpv6 = await canListen( 0, '::1' );
	const originalDisconnect = process.disconnect;
	process.disconnect = vi.fn();
	try {
		let proxyPort = 0;
		await withProxy( 0, async ( port ) => {
			proxyPort = port;
			const handleMessage = process.listeners( 'message' ).at( -1 ) as (
				message: object
			) => Promise< void >;
			await handleMessage( { messageId: 'test-stop', topic: 'stop-server', data: {} } );
			expect( await canListen( port, '127.0.0.1' ) ).toBe( true );
			if ( hasIpv6 ) {
				expect( await canListen( port, '::1' ) ).toBe( true );
			}
		} );
		expect( proxyPort ).not.toBe( 0 );
	} finally {
		process.disconnect = originalDisconnect;
	}
} );

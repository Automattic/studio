import fs from 'fs';
import http from 'http';
import net, { type AddressInfo } from 'net';
import os from 'os';
import nodePath from 'path';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import nock from 'nock';
import { vi } from 'vitest';
import {
	isInErrorRecovery,
	isPhpUserError,
	parsePhpError,
	startErrorRecovery,
	stopErrorRecovery,
} from 'src/lib/php-error-recovery';

vi.mock( '@studio/common/lib/config/store', () => ( {
	updateConfig: vi.fn( async () => undefined ),
} ) );

function getFreePort(): Promise< number > {
	return new Promise( ( resolve, reject ) => {
		const srv = http.createServer();
		srv.once( 'error', reject );
		srv.listen( 0, '127.0.0.1', () => {
			const address = srv.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			srv.close( () => resolve( port ) );
		} );
	} );
}

async function startRecoveryOnFreePort(
	start: ( port: number ) => Promise< void >
): Promise< number > {
	for ( let attempt = 1; ; attempt++ ) {
		const port = await getFreePort();
		try {
			await start( port );
			return port;
		} catch ( error ) {
			if ( ! isErrnoException( error ) || error.code !== 'EADDRINUSE' || attempt === 5 ) {
				throw error;
			}
		}
	}
}

function canBind( port: number ): Promise< boolean > {
	return new Promise( ( resolve ) => {
		const srv = http.createServer();
		srv.once( 'error', () => resolve( false ) );
		srv.listen( port, '127.0.0.1', () => srv.close( () => resolve( true ) ) );
	} );
}

function httpGet( port: number ): Promise< { status?: number; owner?: string; body: string } > {
	return new Promise( ( resolve, reject ) => {
		http
			.get( { host: '127.0.0.1', port }, ( res ) => {
				let body = '';
				res.on( 'data', ( chunk ) => ( body += chunk ) );
				res.on( 'end', () =>
					resolve( {
						status: res.statusCode,
						owner: res.headers[ 'x-studio-recovery-site' ] as string,
						body,
					} )
				);
			} )
			.on( 'error', reject );
	} );
}

function activeHandles(): unknown[] {
	return ( process as unknown as { _getActiveHandles: () => unknown[] } )._getActiveHandles();
}

function activeHandleNames(): string[] {
	return activeHandles().map(
		( handle ) => ( handle as { constructor?: { name?: string } } )?.constructor?.name ?? ''
	);
}

function isListeningInThisProcess( port: number ): boolean {
	return activeHandles().some(
		( handle ) =>
			handle instanceof net.Server && ( handle.address() as AddressInfo | null )?.port === port
	);
}

describe( 'isPhpUserError', () => {
	test( 'returns false for non-Error values', () => {
		expect( isPhpUserError( 'boom' ) ).toBe( false );
		expect( isPhpUserError( null ) ).toBe( false );
		expect( isPhpUserError( undefined ) ).toBe( false );
	} );

	test( 'returns false for known infrastructure errors', () => {
		expect( isPhpUserError( new Error( 'listen EADDRINUSE: address already in use' ) ) ).toBe(
			false
		);
		expect( isPhpUserError( new Error( 'Operation aborted' ) ) ).toBe( false );
		expect(
			isPhpUserError(
				new Error( 'Server child process "studio-proxy" exited before becoming ready.' )
			)
		).toBe( false );
	} );

	test( 'treats any other Error as a user PHP error', () => {
		expect(
			isPhpUserError( new Error( 'Failed to start WordPress server: critical error' ) )
		).toBe( true );
	} );
} );

describe( 'parsePhpError', () => {
	test( 'extracts an HTML fatal error with its file location', () => {
		const log =
			'<b>Fatal error</b>:  Uncaught Error: Call to undefined function foo() in /wordpress/wp-content/themes/x/functions.php:12';
		expect( parsePhpError( log ) ).toBe(
			'Fatal error: Uncaught Error: Call to undefined function foo() in wp-content/themes/x/functions.php:12'
		);
	} );

	test( 'extracts an HTML fatal error without a recognizable location', () => {
		expect( parsePhpError( '<b>Fatal error</b>: Something broke' ) ).toBe(
			'Fatal error: Something broke'
		);
	} );

	test( 'extracts a plain-text PHP Fatal error line', () => {
		const log = '[16-Jul-2026] PHP Fatal error:  Uncaught Error: bad thing in file.php on line 5';
		expect( parsePhpError( log ) ).toBe(
			'PHP Fatal error: Uncaught Error: bad thing in file.php on line 5'
		);
	} );

	test( 'extracts the text of a wp-die-message block', () => {
		const log =
			'<div class="wp-die-message"><h1>Error</h1><p>There has been a critical error on this website.</p></div>';
		expect( parsePhpError( log ) ).toBe(
			'WordPress error: Error There has been a critical error on this website.'
		);
	} );

	test( 'falls back to a generic message when nothing matches', () => {
		expect( parsePhpError( 'nothing useful here' ) ).toBe( 'PHP error during startup' );
	} );
} );

describe( 'error recovery watcher', () => {
	test( 'watches without holding file descriptors, and still detects a nested PHP change', async () => {
		const dir = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-watch-' ) );
		// Plugin PHP sits several levels down, so the watcher has to recurse to reach it.
		const pluginDir = nodePath.join( dir, 'wp-content', 'plugins', 'example' );
		fs.mkdirSync( pluginDir, { recursive: true } );
		const pluginFile = nodePath.join( pluginDir, 'example.php' );
		fs.writeFileSync( pluginFile, '<?php // broken' );

		let startCalls = 0;

		try {
			await startRecoveryOnFreePort( ( port ) =>
				startErrorRecovery(
					{ id: 'watch-site', port, path: dir },
					'Fatal error: boom',
					() => ( {} ),
					async () => {
						startCalls++;
					}
				)
			);
			// startErrorRecovery does not await the initial scan; without this the assertion below
			// samples an empty set and passes even against a descriptor-backed watcher.
			await vi.waitFor( () => expect( activeHandleNames() ).toContain( 'StatWatcher' ), {
				timeout: 10000,
				interval: 100,
			} );
			expect( activeHandleNames() ).not.toContain( 'FSWatcher' );

			fs.writeFileSync( pluginFile, '<?php // fixed' );
			await vi.waitFor( () => expect( startCalls ).toBe( 1 ), { timeout: 15000, interval: 250 } );
		} finally {
			await stopErrorRecovery( 'watch-site' );
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	}, 30000 );
} );

describe( 'error recovery port lifecycle', () => {
	test( 'holds the port while in recovery, then releases it on stop', async () => {
		const dir = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-test-' ) );

		try {
			const port = await startRecoveryOnFreePort( ( port ) =>
				startErrorRecovery(
					{ id: 'test-site', port, path: dir },
					'Fatal error: boom',
					() => ( {} ),
					async () => {}
				)
			);
			expect( isInErrorRecovery( 'test-site' ) ).toBe( true );
			expect( await canBind( port ) ).toBe( false );
			expect( isListeningInThisProcess( port ) ).toBe( true );
			// The error page is served with status 200 so the thumbnail screenshot can capture it
			// (the screenshot window rejects responses with status >= 500).
			nock.enableNetConnect( '127.0.0.1' );
			try {
				const response = await httpGet( port );
				expect( response.status ).toBe( 200 );
				expect( response.owner ).toBe( 'test-site' );
				expect( response.body ).toContain( 'Fatal error: boom' );
			} finally {
				nock.disableNetConnect();
				nock.enableNetConnect( 'raw.githubusercontent.com' );
			}

			await stopErrorRecovery( 'test-site' );
			expect( isInErrorRecovery( 'test-site' ) ).toBe( false );
			// The port is released, so a real restart can proceed. Binding it again to check would be
			// flaky: another test worker can take the freed port before the bind.
			expect( isListeningInThisProcess( port ) ).toBe( false );
		} finally {
			await stopErrorRecovery( 'test-site' );
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	} );
} );

describe( 'error recovery re-bind', () => {
	test.each( [
		{ scenario: 'restores recovery when the port frees up', releasePort: true },
		{ scenario: 'stops after the bind retry limit', releasePort: false },
	] )(
		'$scenario',
		async ( { releasePort } ) => {
			const id = 'rebind-site';
			const dir = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-rebind-' ) );
			const file = nodePath.join( dir, 'test.php' );
			fs.writeFileSync( file, '<?php // broken' );
			// The blocker holds the site's port for the whole test, so no other process can take it. Until
			// `portBlocked` is set, recovery's bind on that port goes to a free port the system picks.
			const blocker = net.createServer();
			await new Promise< void >( ( resolve, reject ) => {
				blocker.once( 'error', reject );
				blocker.listen( 0, resolve );
			} );
			const { port } = blocker.address() as AddressInfo;
			let portBlocked = false;
			const recoveryServers: net.Server[] = [];
			const originalListen = net.Server.prototype.listen;
			const listen = vi.spyOn( net.Server.prototype, 'listen' ).mockImplementation( function (
				this: net.Server,
				...args: unknown[]
			) {
				if ( args[ 0 ] === port ) {
					recoveryServers.push( this );
					if ( ! portBlocked ) {
						args[ 0 ] = 0;
					}
				}
				return Reflect.apply( originalListen, this, args );
			} );
			const unhandledRejection = vi.fn();
			process.on( 'unhandledRejection', unhandledRejection );
			const logError = vi.spyOn( console, 'error' ).mockImplementation( () => {} );
			const logInfo = vi.spyOn( console, 'log' ).mockImplementation( () => {} );
			const onRecoveryStateChange = vi.fn();
			const startSite = vi.fn( async () => {} );

			try {
				await startErrorRecovery(
					{ id, port, path: dir },
					'Fatal error: boom',
					() => ( { stderr: [ 'PHP Fatal error: still broken' ] } ),
					() => startSite(),
					onRecoveryStateChange
				);
				expect( recoveryServers.map( ( server ) => server.listening ) ).toEqual( [ true ] );
				let portReleasedForStart = false;
				startSite.mockImplementationOnce( async () => {
					portReleasedForStart = ! recoveryServers[ 0 ].listening;
					portBlocked = true;
					throw new Error( 'PHP failed to start' );
				} );

				// Wait for polling handles for both the directory and its PHP file.
				const waitForFileWatcher = () =>
					vi.waitFor(
						() =>
							expect(
								activeHandleNames().filter( ( name ) => name === 'StatWatcher' )
							).toHaveLength( 2 ),
						{ timeout: 10000 }
					);
				await waitForFileWatcher();
				fs.writeFileSync( file, '<?php // still broken' );
				const bindRetryMessage = `[PHP Recovery - ${ id }] Port ${ port } still in use; retrying recovery bind`;
				await vi.waitFor(
					() => {
						if ( ! unhandledRejection.mock.calls.length ) {
							expect( logInfo ).toHaveBeenCalledWith( bindRetryMessage );
						}
					},
					{ timeout: 6000 }
				);
				expect( unhandledRejection ).not.toHaveBeenCalled();
				expect( portReleasedForStart ).toBe( true );
				expect( isInErrorRecovery( id ) ).toBe( false );

				if ( releasePort ) {
					portBlocked = false;
					await vi.waitFor( () => expect( onRecoveryStateChange ).toHaveBeenCalledWith( true ) );
					expect( isInErrorRecovery( id ) ).toBe( true );
					const { port: servedPort } = recoveryServers[
						recoveryServers.length - 1
					].address() as AddressInfo;
					nock.enableNetConnect( '127.0.0.1' );
					try {
						expect( ( await httpGet( servedPort ) ).body ).toContain(
							'PHP Fatal error: still broken'
						);
					} finally {
						nock.disableNetConnect();
						nock.enableNetConnect( 'raw.githubusercontent.com' );
					}
					expect( logError ).not.toHaveBeenCalled();

					await waitForFileWatcher();
					fs.writeFileSync( file, '<?php // fixed' );
					await vi.waitFor( () => expect( startSite ).toHaveBeenCalledTimes( 2 ), {
						timeout: 6000,
					} );
				} else {
					await vi.waitFor( () => expect( onRecoveryStateChange ).toHaveBeenCalledWith( false ), {
						timeout: 3000,
					} );
					expect( logError ).toHaveBeenCalledExactlyOnceWith(
						`[PHP Recovery - ${ id }] Failed to restart recovery on port ${ port }:`,
						expect.objectContaining( { code: 'EADDRINUSE' } )
					);
					expect(
						logInfo.mock.calls.filter( ( [ message ] ) => message === bindRetryMessage )
					).toHaveLength( 4 );
					expect( onRecoveryStateChange ).toHaveBeenCalledTimes( 1 );
					expect( isInErrorRecovery( id ) ).toBe( false );
					expect( activeHandleNames() ).not.toContain( 'StatWatcher' );
				}
				expect( unhandledRejection ).not.toHaveBeenCalled();
			} finally {
				await stopErrorRecovery( id );
				listen.mockRestore();
				await new Promise< void >( ( resolve ) => blocker.close( () => resolve() ) );
				fs.rmSync( dir, { recursive: true, force: true } );
				process.off( 'unhandledRejection', unhandledRejection );
				logError.mockRestore();
				logInfo.mockRestore();
			}
		},
		20000
	);
} );

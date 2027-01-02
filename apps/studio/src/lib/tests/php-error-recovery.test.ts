import fs from 'fs';
import http from 'http';
import net, { type AddressInfo } from 'net';
import os from 'os';
import nodePath from 'path';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import nock from 'nock';
import { vi } from 'vitest';
import {
	isIgnoredRecoveryFolder,
	isInErrorRecovery,
	isPhpUserError,
	isRecoveryTrigger,
	mayBeRemovedFolder,
	parsePhpError,
	startErrorRecovery,
	stopErrorRecovery,
	watchPhpChanges,
} from 'src/lib/php-error-recovery';

function getFreePort(): Promise< number > {
	return new Promise( ( resolve, reject ) => {
		const srv = http.createServer();
		srv.once( 'error', reject );
		srv.listen( 0, () => {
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
		srv.listen( port, () => srv.close( () => resolve( true ) ) );
	} );
}

function httpGet( port: number ): Promise< { status?: number; body: string } > {
	return new Promise( ( resolve, reject ) => {
		http
			.get( { host: '127.0.0.1', port }, ( res ) => {
				let body = '';
				res.on( 'data', ( chunk ) => ( body += chunk ) );
				res.on( 'end', () => resolve( { status: res.statusCode, body } ) );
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

describe( 'isIgnoredRecoveryFolder', () => {
	test( 'skips folders that hold no user PHP', () => {
		for ( const folder of [
			'wp-admin',
			'wp-includes/blocks',
			'wp-content/uploads',
			'wp-content/uploads/2026/11',
			'wp-content\\database',
			'wp-content/cache/page',
			'wp-content/upgrade',
			'wp-content/plugins/example/node_modules/lib',
			'.git/hooks',
		] ) {
			expect( isIgnoredRecoveryFolder( folder ) ).toBe( true );
		}
	} );

	test( 'keeps the folders users edit PHP in', () => {
		for ( const folder of [
			'',
			'.',
			'wp-content',
			'wp-content/plugins/example/includes',
			'wp-content/themes/twentytwentyfive',
			'wp-content/mu-plugins',
			'wp-content/plugins/uploads-manager',
		] ) {
			expect( isIgnoredRecoveryFolder( folder ) ).toBe( false );
		}
	} );
} );

describe( 'isRecoveryTrigger', () => {
	test( 'triggers on PHP files outside ignored folders', () => {
		expect( isRecoveryTrigger( 'wp-config.php' ) ).toBe( true );
		expect( isRecoveryTrigger( 'wp-content/plugins/example/example.php' ) ).toBe( true );
		expect( isRecoveryTrigger( 'wp-content\\themes\\x\\functions.PHP' ) ).toBe( true );
	} );

	test( 'ignores other files and PHP in ignored folders', () => {
		expect( isRecoveryTrigger( 'wp-content/themes/x/style.css' ) ).toBe( false );
		expect( isRecoveryTrigger( 'wp-content/uploads/2026/11/shell.php' ) ).toBe( false );
		expect( isRecoveryTrigger( 'wp-includes/version.php' ) ).toBe( false );
		expect( isRecoveryTrigger( 'wp-content/database/.ht.sqlite' ) ).toBe( false );
	} );
} );

describe( 'mayBeRemovedFolder', () => {
	test( 'treats extensionless names and plugin and theme entries as possible folders', () => {
		expect( mayBeRemovedFolder( 'wp-content/plugins/example/includes' ) ).toBe( true );
		expect( mayBeRemovedFolder( 'wp-content\\plugins\\woocommerce.9.1.0' ) ).toBe( true );
		expect( mayBeRemovedFolder( 'wp-content/themes/my-theme.v2' ) ).toBe( true );
	} );

	test( 'skips hidden files and files with an extension', () => {
		expect( mayBeRemovedFolder( 'wp-content/plugins/example/.example.php.swp' ) ).toBe( false );
		expect( mayBeRemovedFolder( 'wp-content/plugins/.DS_Store' ) ).toBe( false );
		expect( mayBeRemovedFolder( 'wp-content/debug.log' ) ).toBe( false );
		expect( mayBeRemovedFolder( 'wp-content/plugins/example/style.css' ) ).toBe( false );
	} );
} );

const watchModes: { name: string; platform: NodeJS.Platform }[] = [
	{ name: 'polling', platform: 'linux' },
	...( process.platform === 'darwin' || process.platform === 'win32'
		? [ { name: 'native', platform: process.platform } ]
		: [] ),
];

describe.each( watchModes )( 'watchPhpChanges ($name)', ( { name, platform } ) => {
	let dir: string;
	let linkedTarget: string;

	beforeEach( () => {
		dir = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-watch-' ) );
		linkedTarget = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-linked-' ) );
		fs.mkdirSync( nodePath.join( dir, 'wp-content', 'plugins', 'example', 'includes' ), {
			recursive: true,
		} );
		fs.writeFileSync(
			nodePath.join( dir, 'wp-content', 'plugins', 'example', 'includes', 'a.php' ),
			'<?php'
		);
		const uploads = nodePath.join( dir, 'wp-content', 'uploads', '2026' );
		fs.mkdirSync( uploads, { recursive: true } );
		fs.mkdirSync( nodePath.join( dir, 'wp-includes' ) );
		for ( let i = 0; i < 40; i++ ) {
			fs.writeFileSync( nodePath.join( uploads, `image-${ i }.jpg` ), 'x' );
			fs.writeFileSync( nodePath.join( dir, 'wp-includes', `core-${ i }.php` ), '<?php' );
			fs.writeFileSync(
				nodePath.join( dir, 'wp-content', 'plugins', 'example', `${ i }.js` ),
				'x'
			);
		}
		// A linked plugin, as a junction on Windows, like a Reprint pull's wp-content.
		fs.writeFileSync( nodePath.join( linkedTarget, 'linked.php' ), '<?php' );
		fs.symlinkSync(
			linkedTarget,
			nodePath.join( dir, 'wp-content', 'plugins', 'linked' ),
			'junction'
		);
	} );

	afterEach( () => {
		fs.rmSync( dir, { recursive: true, force: true } );
		fs.rmSync( linkedTarget, { recursive: true, force: true } );
	} );

	// Counts only changes made once the watcher has settled: macOS's FSEvents can report the files
	// `beforeEach` wrote just before watching started.
	async function startWatching( onChange: () => void ) {
		let settled = false;
		const watcher = await watchPhpChanges( dir, () => settled && onChange(), platform );
		if ( name === 'polling' ) {
			// chokidar's initial scan isn't awaited; wait for it so writes below are seen as changes.
			await vi.waitFor( () => expect( activeHandleNames() ).toContain( 'StatWatcher' ), {
				timeout: 10000,
				interval: 100,
			} );
			await new Promise( ( resolve ) => setTimeout( resolve, 500 ) );
		} else {
			await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
		}
		settled = true;
		return watcher;
	}

	test( 'watches only what can trigger a retry', async () => {
		const watcher = await startWatching( () => {} );
		try {
			const statWatchers = activeHandleNames().filter( ( handle ) => handle === 'StatWatcher' );
			if ( name === 'polling' ) {
				// The PHP files outside ignored folders and their folders, not the 120 other files.
				expect( statWatchers.length ).toBeGreaterThan( 0 );
				expect( statWatchers.length ).toBeLessThan( 15 );
				expect( activeHandleNames() ).not.toContain( 'FSWatcher' );
			} else {
				expect( statWatchers ).toHaveLength( 0 );
			}
		} finally {
			await watcher.close();
		}
	}, 20000 );

	test( 'ignores other changes, then fires on a nested PHP change', async () => {
		let changes = 0;
		const watcher = await startWatching( () => changes++ );
		try {
			fs.writeFileSync( nodePath.join( dir, 'wp-content', 'uploads', '2026', 'image-1.jpg' ), 'y' );
			fs.writeFileSync( nodePath.join( dir, 'wp-includes', 'core-1.php' ), '<?php // edit' );
			fs.writeFileSync( nodePath.join( dir, 'wp-content', 'plugins', 'example', '1.js' ), 'y' );
			await new Promise( ( resolve ) => setTimeout( resolve, 3000 ) );
			expect( changes ).toBe( 0 );

			fs.writeFileSync(
				nodePath.join( dir, 'wp-content', 'plugins', 'example', 'includes', 'a.php' ),
				'<?php // fixed'
			);
			await vi.waitFor( () => expect( changes ).toBeGreaterThan( 0 ), {
				timeout: 10000,
				interval: 100,
			} );
		} finally {
			await watcher.close();
		}
	}, 30000 );

	// The usual way to disable a broken plugin. Native watchers report only the folder.
	test( 'fires when a plugin folder is renamed', async () => {
		let changes = 0;
		const watcher = await startWatching( () => changes++ );
		try {
			fs.renameSync(
				nodePath.join( dir, 'wp-content', 'plugins', 'example' ),
				nodePath.join( dir, 'wp-content', 'plugins', 'example-off' )
			);
			await vi.waitFor( () => expect( changes ).toBeGreaterThan( 0 ), {
				timeout: 10000,
				interval: 100,
			} );
		} finally {
			await watcher.close();
		}
	}, 30000 );

	test( 'ignores removed files, then fires when a plugin folder is moved out of the site', async () => {
		let changes = 0;
		const outside = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-moved-' ) );
		const watcher = await startWatching( () => changes++ );
		try {
			const plugin = nodePath.join( dir, 'wp-content', 'plugins', 'example' );
			const removed = [
				nodePath.join( plugin, '.a.php.swp' ),
				nodePath.join( dir, 'wp-content', 'plugins', '.DS_Store' ),
				nodePath.join( dir, 'wp-content', 'debug.log' ),
			];
			for ( const file of removed ) {
				fs.writeFileSync( file, 'x' );
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
			for ( const file of removed ) {
				fs.unlinkSync( file );
			}
			fs.unlinkSync( nodePath.join( plugin, '1.js' ) );
			await new Promise( ( resolve ) => setTimeout( resolve, 3000 ) );
			expect( changes ).toBe( 0 );

			fs.renameSync( plugin, nodePath.join( outside, 'example' ) );
			await vi.waitFor( () => expect( changes ).toBeGreaterThan( 0 ), {
				timeout: 10000,
				interval: 100,
			} );
		} finally {
			await watcher.close();
			fs.rmSync( outside, { recursive: true, force: true } );
		}
	}, 30000 );

	test( 'fires on a PHP change behind a symlinked folder', async () => {
		let changes = 0;
		const watcher = await startWatching( () => changes++ );
		try {
			fs.writeFileSync( nodePath.join( linkedTarget, 'linked.php' ), '<?php // fixed' );
			await vi.waitFor( () => expect( changes ).toBeGreaterThan( 0 ), {
				timeout: 10000,
				interval: 100,
			} );
		} finally {
			await watcher.close();
		}
	}, 30000 );
} );

describe( 'error recovery watcher', () => {
	test( 'retries the start when a nested PHP file changes', async () => {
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
			// The polling watcher's initial scan is not awaited.
			await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );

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

	// The user stopping or starting the site calls `stopErrorRecovery` while recovery may still
	// be setting up; recovery must not register afterwards and keep holding the port.
	test( 'releases the port when stopped while still setting up', async () => {
		const port = await getFreePort();
		const dir = fs.mkdtempSync( nodePath.join( os.tmpdir(), 'php-recovery-test-' ) );

		try {
			const starting = startErrorRecovery(
				{ id: 'racing-site', port, path: dir },
				'Fatal error: boom',
				() => ( {} ),
				async () => {}
			);
			// Microtasks only, so this stops recovery before it has finished listening and set up
			// its watcher.
			for ( let i = 0; i < 100 && ! isInErrorRecovery( 'racing-site' ); i++ ) {
				await Promise.resolve();
			}
			expect( isInErrorRecovery( 'racing-site' ) ).toBe( true );
			await stopErrorRecovery( 'racing-site' );
			await starting;

			expect( isInErrorRecovery( 'racing-site' ) ).toBe( false );
			expect( isListeningInThisProcess( port ) ).toBe( false );
		} finally {
			await stopErrorRecovery( 'racing-site' );
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	} );

	test.skipIf( process.platform !== 'darwin' && process.platform !== 'win32' )(
		'fails, releasing the port, when the site folder cannot be watched',
		async () => {
			const port = await getFreePort();
			const missing = nodePath.join( os.tmpdir(), `php-recovery-missing-${ Date.now() }` );

			await expect(
				startErrorRecovery(
					{ id: 'missing-site', port, path: missing },
					'Fatal error: boom',
					() => ( {} ),
					async () => {}
				)
			).rejects.toThrow();

			expect( isInErrorRecovery( 'missing-site' ) ).toBe( false );
			expect( isListeningInThisProcess( port ) ).toBe( false );
		}
	);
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

				// Polling watches the directory and its PHP file. Native watchers (macOS and Windows)
				// create no StatWatchers, so wait for them to settle instead.
				const waitForFileWatcher = async () => {
					if ( process.platform === 'linux' ) {
						await vi.waitFor(
							() =>
								expect(
									activeHandleNames().filter( ( name ) => name === 'StatWatcher' )
								).toHaveLength( 2 ),
							{ timeout: 10000 }
						);
						return;
					}
					await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
				};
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
					if ( process.platform === 'linux' ) {
						expect( activeHandleNames() ).not.toContain( 'StatWatcher' );
					}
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

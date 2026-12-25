import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { STUDIO_ERROR_LOG_FILENAME } from '@studio/common/lib/mu-plugins';
import { vi } from 'vitest';
import * as daemonClient from 'cli/lib/daemon-client';
import { DaemonBus } from 'cli/lib/daemon-client';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { replaceMysql8OnlyCollations } from 'cli/lib/sqlite-collations';
import { ProcessDescription } from 'cli/lib/types/process-manager-ipc';
import { startWordPressServer, stopWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/dependency-management/php-binary', () => ( {
	ensurePhpBinaryAvailable: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( 'cli/lib/site-runtime-stats', () => ( {
	recordSiteRuntimeUsage: vi.fn(),
} ) );
// On Windows, the real one samples processes through PowerShell for several seconds.
vi.mock( 'cli/lib/stalled-php', () => ( { diagnoseStalledPhp: vi.fn() } ) );
vi.mock( 'cli/lib/sqlite-collations', () => ( {
	getSiteDatabasePath: vi.fn(
		( sitePath: string ) => `${ sitePath }/wp-content/database/.ht.sqlite`
	),
	replaceMysql8OnlyCollations: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( 'cli/lib/cli-config/sites', () => ( {
	updateSiteLatestCliPid: vi.fn(),
} ) );

describe( 'WordPress Server Manager', () => {
	const mockLogger = {
		reportProgress: vi.fn(),
		reportStart: vi.fn(),
		reportWarning: vi.fn(),
	} as unknown as Logger< string >;

	const mockSiteData: ConfigSite = {
		id: 'test-site-id',
		name: 'Test Site',
		path: '/test/site/path',
		port: 8881,
		phpVersion: '8.4',
		adminUsername: 'admin',
		adminPassword: 'password123',
		running: false,
	};

	const mockProcessDescription = {
		name: 'studio-site-test-site-id',
		pmId: 5,
		status: 'online',
		pid: 12345,
	} as const;

	let mockBus: EventEmitter;

	beforeEach( () => {
		vi.clearAllMocks();

		mockBus = new EventEmitter();

		vi.mocked( daemonClient.isProcessRunning ).mockResolvedValue( undefined );
		vi.mocked( daemonClient.startProcess ).mockResolvedValue( mockProcessDescription );
		vi.mocked( daemonClient.stopProcess ).mockResolvedValue( undefined );
		vi.mocked( daemonClient.getDaemonBus ).mockResolvedValue( mockBus as DaemonBus );
		vi.mocked( daemonClient.sendMessageToProcess ).mockReturnValue( Promise.resolve() );
		vi.mocked( daemonClient.listProcesses ).mockResolvedValue( [ mockProcessDescription ] );
	} );

	afterEach( () => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	} );

	function setupIpcMocks(): void {
		// Emit "ready" repeatedly to avoid races where the listener is attached after one-shot emission.
		const readyInterval = setInterval( () => {
			mockBus.emit( 'process-message', {
				process: { name: mockProcessDescription.name, pm_id: mockProcessDescription.pmId },
				raw: { topic: 'ready' },
			} );
		}, 1 );

		vi.mocked( daemonClient.sendMessageToProcess ).mockImplementation( ( pmId, message ) => {
			clearInterval( readyInterval );
			// Send result message only after sendMessageToProcess is called
			setImmediate( () => {
				mockBus.emit( 'process-message', {
					process: { name: mockProcessDescription.name, pm_id: mockProcessDescription.pmId },
					raw: {
						topic: 'result',
						originalMessageId: message.messageId,
						result: {},
					},
				} );
			} );
			return Promise.resolve();
		} );
	}

	// `startWordPressServer` subscribes to the daemon bus only after awaiting some filesystem
	// setup (clearing and statting the PHP error log). A one-shot `exit` on a fixed timer can
	// fire before that subscription completes on slower agents (notably Windows CI); the event
	// is then dropped and the call hangs on the 2-minute inactivity timeout until the test times
	// out. Emitting once the server has attached its `process-event` listener guarantees delivery
	// — and, for the PHP-error tests, that the log is written after the baseline size is captured.
	function emitExitWhenSubscribed( emit: () => void ): void {
		const onNewListener = ( eventName: string | symbol ) => {
			if ( eventName !== 'process-event' ) {
				return;
			}
			mockBus.off( 'newListener', onNewListener );
			// Defer so the listener is fully registered before we emit.
			setTimeout( emit, 0 );
		};
		mockBus.on( 'newListener', onNewListener );
	}

	describe( 'startWordPressServer', () => {
		it.each( [ 'ready', 'start-server' ] as const )(
			'cleans up a cancelled start while waiting for %s',
			async ( phase ) => {
				const controller = new AbortController();
				vi.mocked( daemonClient.startProcess ).mockImplementationOnce( async () => {
					vi.mocked( daemonClient.isProcessRunning ).mockResolvedValueOnce(
						mockProcessDescription
					);
					if ( phase === 'ready' ) {
						controller.abort();
					} else {
						mockBus.emit( 'process-message', {
							process: { name: mockProcessDescription.name, pm_id: mockProcessDescription.pmId },
							raw: { topic: 'ready' },
						} );
					}
					return mockProcessDescription;
				} );
				vi.mocked( daemonClient.sendMessageToProcess ).mockImplementation(
					async ( _pmId, message ) => {
						if ( message.topic === 'start-server' ) controller.abort();
						if ( message.topic === 'stop-server' ) throw new Error( 'Child is not responding' );
					}
				);

				await expect(
					startWordPressServer( mockSiteData, mockLogger, 'start', undefined, controller.signal )
				).rejects.toThrow();

				expect( daemonClient.stopProcess ).toHaveBeenCalledExactlyOnceWith(
					mockProcessDescription.name
				);
				expect( mockBus.listenerCount( 'process-message' ) ).toBe( 0 );
				expect( mockBus.listenerCount( 'process-event' ) ).toBe( 0 );
			}
		);

		it( 'should replace MySQL 8-only collations only before starting an installed site', async () => {
			setupIpcMocks();
			const existsSync = fs.existsSync;
			vi.spyOn( fs, 'existsSync' ).mockImplementation(
				( filePath ) =>
					filePath === `${ mockSiteData.path }/wp-content/database/.ht.sqlite` ||
					existsSync( filePath )
			);

			await startWordPressServer( mockSiteData, mockLogger, 'start' );

			expect( vi.mocked( replaceMysql8OnlyCollations ) ).toHaveBeenCalledTimes( 1 );
			expect( vi.mocked( replaceMysql8OnlyCollations ).mock.invocationCallOrder[ 0 ] ).toBeLessThan(
				vi.mocked( daemonClient.sendMessageToProcess ).mock.invocationCallOrder[ 0 ]
			);
		} );

		it( 'should replace MySQL 8-only collations again after WordPress is installed on first start', async () => {
			setupIpcMocks();

			await startWordPressServer( mockSiteData, mockLogger, 'start' );

			expect( vi.mocked( replaceMysql8OnlyCollations ) ).toHaveBeenCalledTimes( 2 );
			expect(
				vi.mocked( replaceMysql8OnlyCollations ).mock.invocationCallOrder[ 1 ]
			).toBeGreaterThan(
				vi.mocked( daemonClient.sendMessageToProcess ).mock.invocationCallOrder[ 0 ]
			);
		} );

		it( 'should resolve older stored PHP versions to the closest native PHP version', async () => {
			setupIpcMocks();

			await startWordPressServer( { ...mockSiteData, phpVersion: '7.4' }, mockLogger, 'start' );

			expect( vi.mocked( ensurePhpBinaryAvailable ) ).toHaveBeenCalledWith(
				'8.3',
				expect.any( Function )
			);
			expect( vi.mocked( daemonClient.sendMessageToProcess ) ).toHaveBeenCalledWith(
				mockProcessDescription.pmId,
				expect.objectContaining( {
					topic: 'start-server',
					data: expect.objectContaining( {
						config: expect.objectContaining( { phpVersion: '8.3' } ),
					} ),
				} )
			);
		} );

		it( 'should include the file access setting in the server config', async () => {
			setupIpcMocks();

			await startWordPressServer(
				{ ...mockSiteData, fileAccess: 'all-files' },
				mockLogger,
				'start'
			);

			expect( vi.mocked( daemonClient.sendMessageToProcess ) ).toHaveBeenCalledWith(
				mockProcessDescription.pmId,
				expect.objectContaining( {
					topic: 'start-server',
					data: expect.objectContaining( {
						config: expect.objectContaining( { fileAccess: 'all-files' } ),
					} ),
				} )
			);
		} );

		it( 'stops the process it started when the start fails, so the site is not left running', async () => {
			const readyInterval = setInterval( () => {
				mockBus.emit( 'process-message', {
					process: { name: mockProcessDescription.name, pm_id: mockProcessDescription.pmId },
					raw: { topic: 'ready' },
				} );
			}, 1 );
			vi.mocked( daemonClient.sendMessageToProcess ).mockImplementation( ( pmId, message ) => {
				clearInterval( readyInterval );
				if ( message.topic === 'start-server' ) {
					setImmediate( () => {
						vi.mocked( daemonClient.isProcessRunning ).mockResolvedValueOnce(
							mockProcessDescription
						);
						mockBus.emit( 'process-message', {
							process: { name: mockProcessDescription.name, pm_id: mockProcessDescription.pmId },
							raw: {
								topic: 'error',
								originalMessageId: message.messageId,
								errorMessage: 'start timed out',
							},
						} );
					} );
					return Promise.resolve();
				}
				return Promise.reject( new Error( 'stop-server not answered' ) );
			} );

			await expect( startWordPressServer( mockSiteData, mockLogger, 'start' ) ).rejects.toThrow(
				'start timed out'
			);

			expect( vi.mocked( daemonClient.stopProcess ) ).toHaveBeenCalledWith(
				mockProcessDescription.name
			);
		} );

		it( 'does not stop anything when the process never started', async () => {
			vi.mocked( daemonClient.startProcess ).mockRejectedValue( new Error( 'Failed' ) );

			await expect( startWordPressServer( mockSiteData, mockLogger, 'start' ) ).rejects.toThrow();

			expect( vi.mocked( daemonClient.isProcessRunning ) ).not.toHaveBeenCalled();
			expect( vi.mocked( daemonClient.stopProcess ) ).not.toHaveBeenCalled();
		} );

		it( 'should surface an error when the child process exits before becoming ready', async () => {
			// Do not emit `ready`; instead emit an `exit` event to simulate a crash during startup.
			emitExitWhenSubscribed( () => {
				mockBus.emit( 'process-event', {
					process: {
						name: mockProcessDescription.name,
						pm_id: mockProcessDescription.pmId,
					},
					event: 'exit',
				} );
			} );

			await expect( startWordPressServer( mockSiteData, mockLogger, 'start' ) ).rejects.toThrow(
				/exited before becoming ready/
			);
		} );

		it( 'should include the child stderr tail in the error when the daemon provides it', async () => {
			const stderrTail = 'SyntaxError: The requested module did not provide an export named X';

			emitExitWhenSubscribed( () => {
				mockBus.emit( 'process-event', {
					process: {
						name: mockProcessDescription.name,
						pm_id: mockProcessDescription.pmId,
					},
					event: 'exit',
					stderrTail,
				} );
			} );

			await expect( startWordPressServer( mockSiteData, mockLogger, 'start' ) ).rejects.toThrow(
				new RegExp( stderrTail.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ) )
			);
		} );

		it( 'should catch exit events fired before startProcess resolves', async () => {
			// Simulate an exit that fires while `startProcess` is still in flight, *before*
			// the caller knows the pmId. Listeners must be attached ahead of startProcess for
			// this to work.
			vi.mocked( daemonClient.startProcess ).mockImplementation( async () => {
				setTimeout( () => {
					mockBus.emit( 'process-event', {
						process: {
							name: mockProcessDescription.name,
							pm_id: mockProcessDescription.pmId,
						},
						event: 'exit',
						stderrTail: 'early crash',
					} );
				}, 0 );
				await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
				return mockProcessDescription;
			} );

			await expect( startWordPressServer( mockSiteData, mockLogger, 'start' ) ).rejects.toThrow(
				/early crash/
			);
		} );

		it( 'should append PHP errors captured during the start attempt to the failure', async () => {
			const sitePath = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-test-site-' ) );
			await fs.promises.mkdir( path.join( sitePath, 'wp-content' ), { recursive: true } );
			const logPath = path.join( sitePath, 'wp-content', STUDIO_ERROR_LOG_FILENAME );

			emitExitWhenSubscribed( () => {
				fs.writeFileSync( logPath, 'PHP Fatal error: Uncaught Error: Failed opening required' );
				mockBus.emit( 'process-event', {
					process: {
						name: mockProcessDescription.name,
						pm_id: mockProcessDescription.pmId,
					},
					event: 'exit',
				} );
			} );

			await expect(
				startWordPressServer( { ...mockSiteData, path: sitePath }, mockLogger, 'start' )
			).rejects.toThrow( /Recent PHP errors[\s\S]*PHP Fatal error/ );
		} );

		it( 'should not append stale PHP errors from a previous run', async () => {
			const sitePath = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-test-site-' ) );
			await fs.promises.mkdir( path.join( sitePath, 'wp-content' ), { recursive: true } );
			// debug.log isn't cleared on start; entries already present aren't surfaced.
			const logPath = path.join( sitePath, 'wp-content', 'debug.log' );
			fs.writeFileSync( logPath, 'PHP Fatal error: from a previous run' );

			emitExitWhenSubscribed( () => {
				mockBus.emit( 'process-event', {
					process: {
						name: mockProcessDescription.name,
						pm_id: mockProcessDescription.pmId,
					},
					event: 'exit',
				} );
			} );

			const error: Error = await startWordPressServer(
				{ ...mockSiteData, path: sitePath, enableDebugLog: true },
				mockLogger,
				'start'
			).then(
				() => {
					throw new Error( 'expected startWordPressServer to reject' );
				},
				( e ) => e
			);
			expect( error.message ).toContain( 'exited before becoming ready' );
			expect( error.message ).not.toContain( 'Recent PHP errors' );
		} );

		it( 'should append PHP errors from debug.log when the debug-log setting is on', async () => {
			const sitePath = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-test-site-' ) );
			await fs.promises.mkdir( path.join( sitePath, 'wp-content' ), { recursive: true } );
			const logPath = path.join( sitePath, 'wp-content', 'debug.log' );

			emitExitWhenSubscribed( () => {
				fs.writeFileSync( logPath, 'PHP Fatal error: Uncaught Error: Failed opening required' );
				mockBus.emit( 'process-event', {
					process: {
						name: mockProcessDescription.name,
						pm_id: mockProcessDescription.pmId,
					},
					event: 'exit',
				} );
			} );

			await expect(
				startWordPressServer(
					{ ...mockSiteData, path: sitePath, enableDebugLog: true },
					mockLogger,
					'start'
				)
			).rejects.toThrow( /Recent PHP errors[\s\S]*debug\.log[\s\S]*PHP Fatal error/ );
		} );

		it( 'should clear the studio error log from a previous run before starting', async () => {
			setupIpcMocks();
			const sitePath = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-test-site-' ) );
			await fs.promises.mkdir( path.join( sitePath, 'wp-content' ), { recursive: true } );
			const logPath = path.join( sitePath, 'wp-content', STUDIO_ERROR_LOG_FILENAME );
			fs.writeFileSync( logPath, 'PHP Fatal error: from a previous run' );

			await startWordPressServer( { ...mockSiteData, path: sitePath }, mockLogger, 'start' );

			expect( fs.existsSync( logPath ) ).toBe( false );
		} );
	} );

	describe( 'stopWordPressServer', () => {
		it( 'should stop WordPress server with correct process name', async () => {
			vi.mocked( daemonClient.isProcessRunning ).mockResolvedValue( {
				name: 'studio-site-test-site-id',
				pmId: 1,
				status: 'online',
				pid: 1234,
			} );

			vi.mocked( daemonClient.sendMessageToProcess ).mockImplementation( ( processId, message ) => {
				setImmediate( () => {
					mockBus.emit( 'process-message', {
						process: { name: 'studio-site-test-site-id', pm_id: 1 },
						raw: {
							topic: 'result',
							originalMessageId: message.messageId,
						},
					} );
				} );

				return Promise.resolve();
			} );

			vi.useFakeTimers( { toFake: [ 'setTimeout', 'clearTimeout' ] } );
			const promise = stopWordPressServer( 'test-site-id' );

			setTimeout( () => {
				mockBus.emit( 'process-event', {
					process: { name: 'studio-site-test-site-id', pm_id: 1 },
					event: 'exit',
				} );
			}, 500 );
			await vi.advanceTimersByTimeAsync( 500 );
			await promise;

			expect( vi.mocked( daemonClient.stopProcess ) ).not.toHaveBeenCalled();
			// A timer left running would keep `studio site stop` alive after the site is down.
			expect( vi.getTimerCount() ).toBe( 0 );
		} );

		it( 'should wait for the process to exit after falling back to `stopProcess`', async () => {
			const onlineProcess: ProcessDescription = {
				name: 'studio-site-test-site-id',
				pmId: 1,
				status: 'online',
				pid: 1234,
			};

			// Still listed as online for the first polls after the SIGKILL, then gone.
			vi.mocked( daemonClient.isProcessRunning )
				.mockResolvedValueOnce( onlineProcess )
				.mockResolvedValueOnce( onlineProcess )
				.mockResolvedValueOnce( onlineProcess )
				.mockResolvedValue( undefined );

			vi.mocked( daemonClient.sendMessageToProcess ).mockRejectedValue(
				new Error( 'Failed to send stop message' )
			);
			vi.mocked( daemonClient.stopProcess ).mockResolvedValue( undefined );

			await stopWordPressServer( 'test-site-id' );

			expect( vi.mocked( daemonClient.stopProcess ) ).toHaveBeenCalledWith(
				'studio-site-test-site-id'
			);
			// The initial running check plus the polls that observed the process going away.
			expect( vi.mocked( daemonClient.isProcessRunning ).mock.calls.length ).toBeGreaterThan( 1 );
		} );

		it( 'should propagate errors from fallback `stopProcess` call', async () => {
			vi.mocked( daemonClient.isProcessRunning ).mockResolvedValue( {
				name: 'studio-site-test-site-id',
				pmId: 1,
				status: 'online',
				pid: 1234,
			} );
			vi.mocked( daemonClient.sendMessageToProcess ).mockRejectedValue(
				new Error( 'Failed to send stop message' )
			);
			vi.mocked( daemonClient.stopProcess ).mockRejectedValue(
				new Error( 'Failed to stop process' )
			);

			await expect( stopWordPressServer( 'test-site-id' ) ).rejects.toThrow(
				'Failed to stop process'
			);
		} );
	} );
} );

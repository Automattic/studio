import { ChildProcess, spawn, spawnSync } from 'child_process';
import fs, { createWriteStream, WriteStream } from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import readline from 'readline';
import { withoutOversizedEnvValues } from 'cli/lib/child-env';
import {
	PROCESS_MANAGER_LOGS_DIR,
	PROCESS_MANAGER_CONTROL_SOCKET_PATH,
	PROCESS_MANAGER_EVENTS_SOCKET_PATH,
} from 'cli/lib/paths';
import { prunePmLogs } from 'cli/lib/prune-pm-logs';
import { assertSiteCapacity } from 'cli/lib/site-capacity';
import { SocketServer } from 'cli/lib/socket';
import {
	ProcessDescription,
	DaemonEvent,
	DaemonResponseResult,
	daemonEventSchema,
	DaemonRequest,
	daemonRequestSchema,
	SITE_PROCESS_PREFIX,
} from 'cli/lib/types/process-manager-ipc';
import { ManagerMessage } from 'cli/lib/types/wordpress-server-ipc';

const SOCKET_TIMEOUT_MS = 2_500;
const STOP_TIMEOUT_MS = 2_500;
const LOG_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

// In-memory tail of stderr kept per child so we can include the current invocation's error
// output in the `exit` event. Bounded to avoid unbounded memory growth on chatty processes.
const STDERR_BUFFER_MAX_LINES = 100;
const STDERR_BUFFER_MAX_BYTES = 16 * 1024;

type ManagedProcessBase = {
	pmId: number;
	name: string;
	scriptPath: string;
	args: string[];
	env: NodeJS.ProcessEnv;
	child: ChildProcess;
	stdoutLogPath: string;
	stderrLogPath: string;
	stdoutStream: WriteStream;
	stderrStream: WriteStream;
	stderrBuffer: string[];
	stderrBufferBytes: number;
	settled: boolean;
	// Track child pids of the child process so that they aren't orphaned when the parent exits.
	grandchildrenPids?: Set< number >;
};
type ManagedProcessRunning = ManagedProcessBase & {
	pid: number;
	status: 'online';
};
type ManagedProcessStopped = ManagedProcessBase & {
	status: 'stopped';
};
type ManagedProcess = ManagedProcessRunning | ManagedProcessStopped;

function formatLogDateTag( date: Date ): string {
	const year = date.getFullYear();
	const month = String( date.getMonth() + 1 ).padStart( 2, '0' );
	const day = String( date.getDate() ).padStart( 2, '0' );
	return `${ year }${ month }${ day }`;
}

function getProcessLogPaths( processName: string, date: Date = new Date() ) {
	const dateTag = formatLogDateTag( date );
	return {
		stdoutLogPath: path.join( PROCESS_MANAGER_LOGS_DIR, `${ processName }-out-${ dateTag }.log` ),
		stderrLogPath: path.join( PROCESS_MANAGER_LOGS_DIR, `${ processName }-error-${ dateTag }.log` ),
	};
}

function timestampLogLine( line: string ): string {
	return `${ new Date().toISOString() } ${ line }\n`;
}

function writeTimestampedLines( target: WriteStream, content: string ) {
	// Child output can still arrive after the stream is ended, and a write between end() and
	// finish emits an unhandled 'error' that kills the daemon.
	if ( target.writableEnded ) {
		return;
	}
	const normalizedContent = content.split( '\r\n' ).join( '\n' );
	const lines = normalizedContent.trimEnd().split( '\n' );

	lines.forEach( ( line ) => {
		target.write( timestampLogLine( line ) );
	} );
}

// Each running site keeps one of these processes. V8 would let its space for new objects grow to
// 16 MB per half, which an idle site holds on to. 4 MB serves pages as fast.
const MANAGED_PROCESS_NODE_FLAGS = [ '--max-semi-space-size=4' ];

export class ProcessManagerDaemon {
	private readonly controlServer = new SocketServer(
		PROCESS_MANAGER_CONTROL_SOCKET_PATH,
		SOCKET_TIMEOUT_MS
	);
	private readonly eventsServer = new SocketServer(
		PROCESS_MANAGER_EVENTS_SOCKET_PATH,
		SOCKET_TIMEOUT_MS
	);
	private readonly managedProcesses = new Map< number, ManagedProcess >();
	private nextPmId = 1;
	private shutdownPromise: Promise< void > | null = null;
	private shuttingDown = false;

	constructor( private readonly evalOwned = false ) {}

	async start(): Promise< void > {
		fs.mkdirSync( PROCESS_MANAGER_LOGS_DIR, { recursive: true } );
		const pruneLogs = () => void prunePmLogs().catch( () => undefined );
		pruneLogs();
		setInterval( pruneLogs, LOG_PRUNE_INTERVAL_MS ).unref();

		this.controlServer.on( 'message', ( { message, socket } ) => {
			void this.handleDecodedRequest( socket, message );
		} );
		await this.eventsServer.listen();
		await this.controlServer.listen();

		if ( this.evalOwned ) {
			process.once( 'disconnect', () => void this.shutdown( 'eval owner disconnected' ) );
			if ( ! process.connected ) {
				await this.shutdown( 'eval owner disconnected' );
				return;
			}
		}
		process.on( 'SIGINT', () => void this.shutdown( 'signal' ) );
		process.on( 'SIGTERM', () => void this.shutdown( 'signal' ) );
		process.on( 'exit', () => {
			void this.forceCleanupChildren();
		} );
	}

	private async handleDecodedRequest( socket: net.Socket, payload: unknown ): Promise< void > {
		const parsed = daemonRequestSchema.safeParse( payload );
		if ( ! parsed.success ) {
			this.controlServer.sendAndClose( socket, {
				type: 'error',
				error: { message: parsed.error.message },
			} );
			return;
		}

		const request = parsed.data;

		try {
			const response = await this.handleRequest( request );
			this.controlServer.sendAndClose( socket, response );

			// In an eval, `site stop --all` can stop the sites without losing the
			// case's supervisor for subsequent starts.
			if ( request.type === 'kill-daemon' && ! this.evalOwned ) {
				setImmediate( () => {
					void this.finalizeShutdownByClosingSocketServersAndExiting();
				} );
			}
		} catch ( error ) {
			const err = error instanceof Error ? error : new Error( String( error ) );
			this.controlServer.sendAndClose( socket, {
				type: 'error',
				error: { message: err.message, stack: err.stack },
			} );
		}
	}

	private async handleRequest( request: DaemonRequest ): Promise< DaemonResponseResult > {
		switch ( request.type ) {
			case 'ping':
				return {
					type: 'result',
					payload: { version: __STUDIO_CLI_VERSION__ },
				};
			case 'start-process': {
				const processDesc = await this.startProcess(
					request.processName,
					request.scriptPath,
					request.env ?? {},
					request.args ?? []
				);
				return {
					type: 'result',
					payload: { process: processDesc },
				};
			}
			case 'stop-process':
				await this.stopProcess( request.processName );
				return {
					type: 'result',
					payload: {},
				};
			case 'list-processes':
				return {
					type: 'result',
					payload: { processes: this.listProcesses() },
				};
			case 'send-message-to-process':
				await this.sendMessageToProcess( request.processId, request.message );
				return {
					type: 'result',
					payload: {},
				};
			case 'kill-daemon':
				await this.beginShutdownByKillingChildren( 'kill-daemon' );
				return {
					type: 'result',
					payload: {},
				};
		}
	}

	private listProcesses(): ProcessDescription[] {
		return Array.from( this.managedProcesses.values() ).map( this.toProcessDescription );
	}

	private getManagedProcessByName( processName: string ): ManagedProcess | undefined {
		for ( const managedProcess of this.managedProcesses.values() ) {
			if ( managedProcess.name === processName ) {
				return managedProcess;
			}
		}
		return undefined;
	}

	private async startProcess(
		processName: string,
		scriptPath: string,
		env: NodeJS.ProcessEnv,
		args: string[]
	): Promise< ProcessDescription > {
		if ( this.evalOwned && ( this.shuttingDown || this.shutdownPromise ) ) {
			throw new Error( 'The eval daemon is stopping its processes' );
		}
		const existing = this.getManagedProcessByName( processName );
		if ( existing && existing.status === 'online' ) {
			return this.toProcessDescription( existing );
		}

		if ( processName.startsWith( SITE_PROCESS_PREFIX ) ) {
			assertSiteCapacity( this.managedProcesses.values() );
		}

		const pmId = this.nextPmId++;
		const { stdoutLogPath, stderrLogPath } = getProcessLogPaths( processName );
		const stdoutStream = createWriteStream( stdoutLogPath, { flags: 'a' } );
		const stderrStream = createWriteStream( stderrLogPath, { flags: 'a' } );
		const child = spawn( process.execPath, [ ...MANAGED_PROCESS_NODE_FLAGS, scriptPath, ...args ], {
			// Trimmed at the spawn rather than in the client, so every request is covered whichever
			// process sent it.
			env: withoutOversizedEnvValues( env ),
			stdio: [ 'ignore', 'pipe', 'pipe', 'ipc' ],
			windowsHide: true,
			detached: process.platform !== 'win32',
		} );

		const managedProcess: ManagedProcessRunning = {
			pmId,
			name: processName,
			scriptPath,
			args,
			env,
			child,
			// `child.pid` is only undefined if there's an error, in which case our error handler
			// immediately changes the status and deletes the process from the map
			pid: child.pid as number,
			status: 'online',
			stdoutLogPath,
			stderrLogPath,
			stdoutStream,
			stderrStream,
			stderrBuffer: [],
			stderrBufferBytes: 0,
			settled: false,
		};

		this.managedProcesses.set( pmId, managedProcess );

		// Tells restarts of the same site apart in its shared log files.
		writeTimestampedLines( stdoutStream, `[Process manager] Started (pid: ${ child.pid })` );
		this.pipeOutputWithTimestamp( child.stdout, stdoutStream );
		this.pipeOutputWithTimestamp( child.stderr, stderrStream, ( line ) => {
			this.recordStderrLine( managedProcess, line );
		} );

		child.on( 'message', ( raw ) => {
			const event = daemonEventSchema.safeParse( {
				type: 'process-message',
				payload: {
					process: { name: processName, pm_id: pmId },
					raw,
				},
			} );

			if ( event.success && event.data.type === 'process-message' ) {
				const message = event.data.payload.raw;
				if ( message.topic === 'server-process-started' ) {
					managedProcess.grandchildrenPids ??= new Set();
					managedProcess.grandchildrenPids.add( message.data.pid );
				} else if ( message.topic === 'server-process-stopped' ) {
					managedProcess.grandchildrenPids?.delete( message.data.pid );
				}
			}

			if ( event.success ) {
				void this.broadcastEvent( event.data );
			}
		} );

		child.on( 'error', ( error ) => {
			const errorText = error.stack ?? error.message;
			writeTimestampedLines( stderrStream, errorText );
			for ( const line of errorText.split( '\n' ) ) {
				this.recordStderrLine( managedProcess, line );
			}
			void this.handleProcessExit( managedProcess );
		} );

		child.on( 'exit', ( code, signal ) => {
			// A process killed from outside or crashed natively writes nothing itself; its exit
			// code (e.g. 3221225477 for an access violation on Windows) is the only trace.
			void this.handleProcessExit(
				managedProcess,
				`[Process manager] Exited (pid: ${ child.pid }, code: ${ code }, signal: ${ signal })`
			);
		} );

		await this.broadcastEvent( {
			type: 'process-event',
			payload: {
				process: { name: processName, pm_id: pmId },
				event: 'online',
			},
		} );

		return this.toProcessDescription( managedProcess );
	}

	private async stopProcess( processName: string ): Promise< void > {
		const managedProcess = this.getManagedProcessByName( processName );

		if ( ! managedProcess || managedProcess.settled ) {
			return;
		}

		await new Promise< void >( ( resolve ) => {
			const timeoutId = setTimeout( () => {
				void this.signalProcessGroup( managedProcess, 'SIGKILL' );
			}, STOP_TIMEOUT_MS );

			managedProcess.child.once( 'exit', () => {
				clearTimeout( timeoutId );
				void this.broadcastEvent( {
					type: 'process-event',
					payload: {
						process: { name: managedProcess.name, pm_id: managedProcess.pmId },
						event: 'delete',
					},
				} );
				resolve();
			} );

			void this.signalProcessGroup( managedProcess, 'SIGTERM' );
		} );
	}

	private async handleProcessExit( managedProcess: ManagedProcess, exitStatus?: string ) {
		if ( managedProcess.settled ) {
			return;
		}

		managedProcess.settled = true;
		managedProcess.status = 'stopped';
		this.managedProcesses.delete( managedProcess.pmId );
		if ( exitStatus ) {
			writeTimestampedLines( managedProcess.stderrStream, exitStatus );
			this.recordStderrLine( managedProcess, exitStatus );
		}
		managedProcess.stdoutStream.end();
		managedProcess.stderrStream.end();

		const stderrTail = managedProcess.stderrBuffer.join( '\n' );

		await this.broadcastEvent( {
			type: 'process-event',
			payload: {
				process: { name: managedProcess.name, pm_id: managedProcess.pmId },
				event: 'exit',
				...( stderrTail ? { stderrTail } : {} ),
			},
		} );
	}

	private async sendMessageToProcess( processId: number, message: ManagerMessage ) {
		const managedProcess = this.managedProcesses.get( processId );
		if ( ! managedProcess ) {
			throw new Error( `Process with id ${ processId } not found` );
		}

		if ( ! managedProcess.child.connected ) {
			throw new Error( `Process with id ${ processId } is not connected` );
		}

		await new Promise< void >( ( resolve, reject ) => {
			managedProcess.child.send( message, ( error ) => {
				if ( error ) {
					reject( error );
					return;
				}
				resolve();
			} );
		} );
	}

	private async broadcastEvent( event: DaemonEvent ): Promise< void > {
		this.eventsServer.broadcast( event );
	}

	private pipeOutputWithTimestamp(
		input: NodeJS.ReadableStream | null,
		target: WriteStream,
		onLine?: ( line: string ) => void
	): void {
		if ( ! input ) {
			return;
		}

		const lineReader = readline.createInterface( {
			input,
			crlfDelay: Infinity,
		} );

		lineReader.on( 'line', ( line ) => {
			if ( ! target.writableEnded ) {
				target.write( timestampLogLine( line ) );
			}
			onLine?.( line );
		} );
	}

	private recordStderrLine( managedProcess: ManagedProcess, line: string ): void {
		managedProcess.stderrBuffer.push( line );
		managedProcess.stderrBufferBytes += Buffer.byteLength( line, 'utf8' ) + 1; // +1 for the joining newline

		while (
			managedProcess.stderrBuffer.length > STDERR_BUFFER_MAX_LINES ||
			managedProcess.stderrBufferBytes > STDERR_BUFFER_MAX_BYTES
		) {
			const dropped = managedProcess.stderrBuffer.shift();
			if ( dropped === undefined ) {
				break;
			}
			managedProcess.stderrBufferBytes -= Buffer.byteLength( dropped, 'utf8' ) + 1;
		}
	}

	private toProcessDescription( managedProcess: ManagedProcess ): ProcessDescription {
		if ( managedProcess.status === 'stopped' ) {
			return {
				name: managedProcess.name,
				pmId: managedProcess.pmId,
				status: managedProcess.status,
			};
		}

		return {
			name: managedProcess.name,
			pmId: managedProcess.pmId,
			status: managedProcess.status,
			pid: managedProcess.pid,
		};
	}

	private async forceCleanupChildren() {
		for ( const managedProcess of this.managedProcesses.values() ) {
			if ( managedProcess.settled ) {
				continue;
			}
			await this.signalProcessGroup( managedProcess, 'SIGKILL' );
		}
	}

	private async signalProcessGroup(
		managedProcess: ManagedProcess,
		signal: NodeJS.Signals
	): Promise< void > {
		const pid = managedProcess.child.pid;
		if ( ! pid ) {
			return;
		}

		if ( process.platform === 'win32' ) {
			if ( signal === 'SIGKILL' ) {
				// Windows has no process group Node can reach; taskkill it instead.
				this.taskkillTree( pid, true );
			} else if ( managedProcess.child.connected ) {
				// Console apps have no SIGTERM equivalent, so close the IPC channel: the wrapper's
				// 'disconnect' handler kills the PHP child and exits cleanly.
				try {
					managedProcess.child.disconnect();
					// Give the disconnect handler a moment to run in the child.
					await new Promise( ( resolve ) => setTimeout( resolve, 10 ) );
				} catch {
					// Do nothing
				}
			} else {
				try {
					managedProcess.child.kill( signal );
				} catch {
					// Do nothing
				}
			}

			// A reported grandchild (native PHP's server) is orphaned once the wrapper exits during
			// the SIGTERM/disconnect path, leaving it outside the main child's /T tree, so taskkill
			// it directly. The SIGTERM → SIGKILL escalation in stopProcess gives it a graceful
			// attempt before forcing termination.
			if ( managedProcess.grandchildrenPids ) {
				for ( const grandchildPid of managedProcess.grandchildrenPids ) {
					this.taskkillTree( grandchildPid, signal === 'SIGKILL' );
				}
			}
		} else {
			// Non-Windows children are spawned `detached`, so each leads its own process group; native
			// PHP's server may lead another. Signal both groups when the wrapper reports the pid.
			try {
				process.kill( -pid, signal );
			} catch {
				// Group send can fail if the leader has already exited but children remain.
				try {
					managedProcess.child.kill( signal );
				} catch {
					// Do nothing
				}
			}

			if ( managedProcess.grandchildrenPids ) {
				for ( const pid of managedProcess.grandchildrenPids ) {
					try {
						process.kill( -pid, signal );
					} catch {
						// Do nothing
					}
				}
			}
		}
	}

	// Terminates a Windows process tree via taskkill: /T walks descendants by parent-PID; /F
	// forces termination, otherwise taskkill requests a graceful close console apps may ignore.
	private taskkillTree( pid: number, force: boolean ): void {
		const args = [ '/T', '/PID', String( pid ) ];
		if ( force ) {
			args.unshift( '/F' );
		}
		spawnSync( 'taskkill', args, {
			windowsHide: true,
			stdio: 'ignore',
		} );
	}

	private async shutdown( reason?: string ): Promise< void > {
		this.shuttingDown = true;
		await this.beginShutdownByKillingChildren( reason );
		await this.finalizeShutdownByClosingSocketServersAndExiting();
	}

	private beginShutdownByKillingChildren( reason?: string ): Promise< void > {
		const stopAllChildren = async (): Promise< void > => {
			await Promise.allSettled(
				Array.from( this.managedProcesses.values() ).map( ( managedProcess ) =>
					this.stopProcess( managedProcess.name )
				)
			);

			await this.broadcastEvent( {
				type: 'daemon-kill',
				payload: { reason },
			} );
		};

		// Track in-flight shutdown so concurrent callers (e.g. kill-daemon + a SIGTERM)
		// share the same work and all wait for it to finish.
		if ( ! this.shutdownPromise ) {
			this.shutdownPromise = stopAllChildren().finally( () => {
				this.shutdownPromise = null;
			} );
		}
		return this.shutdownPromise;
	}

	private async finalizeShutdownByClosingSocketServersAndExiting(): Promise< void > {
		await this.controlServer.close();
		await this.eventsServer.close();
		process.exit( 0 );
	}
}

async function main() {
	const evalOwned = process.argv[ 2 ] === '--eval-owned';
	try {
		if ( evalOwned && ( ! process.send || ! process.env.STUDIO_PROCESS_MANAGER_HOME ) ) {
			throw new Error( 'The eval daemon needs an owner IPC channel and an isolated home' );
		}
		// Only delete a directory this daemon allocated itself, never an
		// inherited DEV_CONFIG_DIR that may point to the user's config.
		const configDir = evalOwned
			? fs.mkdtempSync( path.join( os.tmpdir(), 'studio-eval-config-' ) )
			: undefined;
		if ( configDir ) {
			process.once( 'exit', () => fs.rmSync( configDir, { recursive: true, force: true } ) );
		}
		const daemon = new ProcessManagerDaemon( evalOwned );
		await daemon.start();
		if ( configDir && process.connected ) {
			process.send!( configDir, () => {} );
		}
	} catch ( error ) {
		console.error( error );
		if ( evalOwned ) {
			process.exit( 1 );
		}
	}
}

void main();

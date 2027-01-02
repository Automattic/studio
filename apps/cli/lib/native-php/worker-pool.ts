import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { stopPhpChild } from './php-process';
import { getAvailablePorts } from './worker-ports';
import type { ChildProcess } from 'node:child_process';

const STOP_TIMEOUT_MS = 5000;
const STOPPED_MESSAGE = 'The PHP worker pool stopped';

type Worker = {
	busy: boolean;
	started?: boolean;
	port?: number;
	child?: ChildProcess;
	ready?: Promise< number >;
};

type Waiter = {
	primary: boolean;
	assign: ( worker: Worker ) => void;
	reject: ( error: Error ) => void;
};

export class PhpWorkerPool {
	private readonly workers: Worker[];
	// Keep the primary's opcache warm; recompiling WordPress after idle is noticeable.
	private readonly surplusWorkers: Worker[];
	private readonly controller = new AbortController();
	private idleTimer?: NodeJS.Timeout;
	private retiring?: Promise< void >;
	private readonly reservedPorts = new Set< number >();
	private idleEnabled = false;
	// A PHP worker answers one request at a time, so requests wait here, not on a busy worker.
	private readonly waiting: Waiter[] = [];

	constructor(
		count: number,
		private readonly idleTimeoutMs: number,
		private readonly spawn: ( index: number, port: number ) => ChildProcess,
		private readonly logError: typeof console.error,
		// PHP crashed, or something outside Studio killed it. The next request that needs the worker
		// starts it again.
		private readonly onCrash: ( index: number, code: number | null, signal: string | null ) => void,
		// Runs before an extra worker takes requests. The site's start checks the primary itself.
		private readonly warmUp?: ( port: number, signal: AbortSignal ) => Promise< unknown >
	) {
		this.workers = Array.from( { length: count }, () => ( { busy: false } ) );
		this.surplusWorkers = this.workers.slice( 1 );
	}

	startPrimary( signal?: AbortSignal ): Promise< number > {
		return this.startWorker( this.workers[ 0 ], signal );
	}

	private startWorker( worker: Worker, startupSignal?: AbortSignal ): Promise< number > {
		worker.ready ??= this.launchWorker( worker, startupSignal );
		return worker.ready;
	}

	private async launchWorker( worker: Worker, startupSignal?: AbortSignal ): Promise< number > {
		const crash = new AbortController();
		const signal = AbortSignal.any( [
			this.controller.signal,
			crash.signal,
			...( startupSignal ? [ startupSignal ] : [] ),
		] );
		try {
			await this.retiring;
			signal.throwIfAborted();
			const [ port ] = await getAvailablePorts( 1, this.reservedPorts );
			worker.port = port;
			signal.throwIfAborted();
			const index = this.workers.indexOf( worker );
			const child = this.spawn( index, port );
			worker.child = child;
			child.once( 'exit', ( code, exitSignal ) => {
				if ( worker.child !== child ) {
					return;
				}
				this.onCrash( index, code, exitSignal );
				if ( worker.started ) {
					void this.retireWorker( worker );
				} else {
					crash.abort( new Error( 'The PHP worker exited while it was starting' ) );
				}
			} );
			await once( child, 'spawn' );
			await waitForListener( port, signal );
			if ( index > 0 ) {
				await this.warmUp?.( port, signal );
			}
			worker.started = true;
			return port;
		} catch ( error ) {
			if ( ! this.controller.signal.aborted || worker.port !== undefined ) {
				await this.retireWorker( worker );
			}
			throw error;
		}
	}

	acquire( primary: boolean ): { ready: Promise< number >; release: () => void } {
		clearTimeout( this.idleTimer );
		let held: Worker | undefined;
		let waiter: Waiter | undefined;
		const claim = ( worker: Worker ) => {
			worker.busy = true;
			held = worker;
			return worker;
		};
		const candidates = primary ? this.workers.slice( 0, 1 ) : this.workers;
		// A starting worker takes seconds on Windows; a busy warm one usually frees up sooner.
		const idle = candidates.some( ( worker ) => worker.started )
			? candidates.find( ( worker ) => ! worker.busy && worker.started )
			: candidates.find( ( worker ) => ! worker.busy && worker.ready ) ??
			  candidates.find( ( worker ) => ! worker.busy );
		let assigned: Promise< Worker >;
		if ( this.controller.signal.aborted ) {
			assigned = Promise.reject( new Error( STOPPED_MESSAGE ) );
		} else if ( idle ) {
			assigned = Promise.resolve( claim( idle ) );
		} else {
			assigned = new Promise( ( resolve, reject ) => {
				waiter = { primary, assign: ( worker ) => resolve( claim( worker ) ), reject };
				this.waiting.push( waiter );
			} );
			this.warmSpareWorker( candidates );
		}
		return {
			ready: assigned.then( ( worker ) => this.startWorker( worker ) ),
			release: () => {
				const worker = held;
				held = undefined;
				if ( worker ) {
					this.free( worker );
				} else if ( waiter ) {
					const index = this.waiting.indexOf( waiter );
					if ( index !== -1 ) {
						this.waiting.splice( index, 1 );
					}
				}
				this.noteActivity();
			},
		};
	}

	private warmSpareWorker( candidates: Worker[] ): void {
		const spare = candidates.find( ( worker ) => ! worker.busy && ! worker.ready );
		if ( ! spare ) {
			return;
		}
		this.startWorker( spare ).then(
			() => {
				if ( ! spare.busy ) {
					this.free( spare );
				}
			},
			() => {}
		);
	}

	private free( worker: Worker ): void {
		worker.busy = false;
		const index = this.waiting.findIndex(
			( waiter ) => ! waiter.primary || worker === this.workers[ 0 ]
		);
		if ( index !== -1 ) {
			this.waiting.splice( index, 1 )[ 0 ].assign( worker );
		}
	}

	enableIdleTimeout(): void {
		this.idleEnabled = true;
		this.noteActivity();
	}

	noteActivity(): void {
		clearTimeout( this.idleTimer );
		if (
			! this.idleEnabled ||
			this.controller.signal.aborted ||
			this.workers.some( ( worker ) => worker.busy ) ||
			! this.surplusWorkers.some( ( worker ) => worker.child )
		) {
			return;
		}
		this.idleTimer = setTimeout(
			() => this.retireWorkers( this.surplusWorkers ),
			this.idleTimeoutMs
		);
		this.idleTimer.unref();
	}

	private async retireWorker( worker: Worker ): Promise< void > {
		const { child, port } = worker;
		worker.child = undefined;
		worker.port = undefined;
		worker.ready = undefined;
		worker.started = false;
		if ( child ) {
			await stopPhpChild( child, STOP_TIMEOUT_MS, this.logError );
		}
		if ( port !== undefined ) {
			this.reservedPorts.delete( port );
		}
	}

	private retireWorkers( workers: Worker[] ): void {
		const retiring = Promise.all( [
			this.retiring,
			...workers.map( ( worker ) => this.retireWorker( worker ) ),
		] ).then( () => {
			if ( this.retiring === retiring ) {
				this.retiring = undefined;
			}
		} );
		this.retiring = retiring;
	}

	async stop(): Promise< void > {
		clearTimeout( this.idleTimer );
		this.controller.abort();
		for ( const waiter of this.waiting.splice( 0 ) ) {
			waiter.reject( new Error( STOPPED_MESSAGE ) );
		}
		this.retireWorkers( this.workers );
		await this.retiring;
	}
}

// `spawn` only means the OS created the process, not that PHP bound its port.
// Probe TCP rather than sending a synthetic WordPress request on the cold path.
async function waitForListener( port: number, stopSignal: AbortSignal ): Promise< void > {
	const signal = AbortSignal.any( [ stopSignal, AbortSignal.timeout( 30_000 ) ] );
	while ( true ) {
		signal.throwIfAborted();
		const connected = await new Promise< boolean >( ( resolve ) => {
			const socket = net.connect( { host: '127.0.0.1', port, signal } );
			socket.once( 'connect', () => {
				socket.destroy();
				resolve( true );
			} );
			socket.once( 'error', () => resolve( false ) );
		} );
		if ( connected ) {
			return;
		}
		await delay( 10, undefined, { signal } );
	}
}

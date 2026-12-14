import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { stopPhpChild } from './php-process';
import { getAvailablePorts } from './worker-ports';
import type { ChildProcess } from 'node:child_process';

const STOP_TIMEOUT_MS = 5000;

type Worker = {
	busy: boolean;
	port?: number;
	child?: ChildProcess;
	ready?: Promise< number >;
};

type Lease = {
	primary: boolean;
	worker?: Worker;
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
	// A PHP worker answers one request at a time, so a request sent to a busy worker would wait
	// for that worker even after another one is free. Requests wait here instead.
	private readonly waiting: Lease[] = [];

	constructor(
		count: number,
		private readonly idleTimeoutMs: number,
		private readonly spawn: ( index: number, port: number ) => ChildProcess,
		private readonly logError: typeof console.error,
		private readonly onCrash: ( index: number, code: number | null, signal: string | null ) => void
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
		const signal = startupSignal
			? AbortSignal.any( [ startupSignal, this.controller.signal ] )
			: this.controller.signal;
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
				if ( worker.child === child ) {
					this.onCrash( index, code, exitSignal );
				}
			} );
			await once( child, 'spawn' );
			await waitForListener( port, signal );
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
		let lease!: Lease;
		const assigned = new Promise< Worker >( ( assign, reject ) => {
			lease = { primary, assign, reject };
		} );
		const candidates = primary ? this.workers.slice( 0, 1 ) : this.workers;
		const idle =
			candidates.find( ( worker ) => ! worker.busy && worker.ready ) ??
			candidates.find( ( worker ) => ! worker.busy );
		if ( idle ) {
			this.assign( lease, idle );
		} else {
			this.waiting.push( lease );
		}
		let released = false;
		return {
			ready: assigned.then( ( worker ) => this.startWorker( worker ) ),
			release: () => {
				if ( released ) {
					return;
				}
				released = true;
				if ( lease.worker ) {
					this.free( lease.worker );
				} else {
					const index = this.waiting.indexOf( lease );
					if ( index !== -1 ) {
						this.waiting.splice( index, 1 );
					}
				}
				this.noteActivity();
			},
		};
	}

	private assign( lease: Lease, worker: Worker ): void {
		worker.busy = true;
		lease.worker = worker;
		lease.assign( worker );
	}

	private free( worker: Worker ): void {
		worker.busy = false;
		const index = this.waiting.findIndex(
			( lease ) => ! lease.primary || worker === this.workers[ 0 ]
		);
		if ( index !== -1 ) {
			this.assign( this.waiting.splice( index, 1 )[ 0 ], worker );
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
		for ( const lease of this.waiting.splice( 0 ) ) {
			lease.reject( new Error( 'The PHP worker pool stopped' ) );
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

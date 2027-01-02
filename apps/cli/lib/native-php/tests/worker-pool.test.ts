/**
 * @vitest-environment node
 */
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { PhpWorkerPool } from '../worker-pool';
import type { ChildProcess } from 'node:child_process';

vi.mock( '../php-process', () => ( {
	stopPhpChild: async ( child: ChildProcess ) => {
		child.emit( 'exit', 0, null );
	},
} ) );

// Each fake worker binds its port only when the test boots it, so a test controls which
// workers are still starting.
const servers: net.Server[] = [];
let ports: number[] = [];
let children: ChildProcess[] = [];
let pools: PhpWorkerPool[] = [];

function createPool( count: number ) {
	ports = [];
	children = [];
	const spawn = vi.fn( ( index: number, port: number ) => {
		ports[ index ] = port;
		const child = new EventEmitter() as ChildProcess;
		children.push( child );
		setImmediate( () => child.emit( 'spawn' ) );
		return child;
	} );
	const pool = new PhpWorkerPool( count, 60_000, spawn, vi.fn(), vi.fn() );
	pools.push( pool );
	return { pool, spawn };
}

async function boot( index: number ) {
	await vi.waitFor( () => expect( ports[ index ] ).toBeDefined() );
	const server = net.createServer( ( socket ) => socket.destroy() );
	servers.push( server );
	await new Promise< void >( ( resolve ) => server.listen( ports[ index ], '127.0.0.1', resolve ) );
}

function settled< T >( promise: Promise< T > ) {
	const state: { value?: T } = {};
	promise.then(
		( value ) => ( state.value = value ),
		() => {}
	);
	return state;
}

afterEach( async () => {
	await Promise.all( pools.map( ( pool ) => pool.stop() ) );
	await Promise.all(
		servers.splice( 0 ).map( ( server ) => new Promise( ( resolve ) => server.close( resolve ) ) )
	);
	pools = [];
} );

it( 'queues a request behind a busy warm worker instead of a worker that is still starting', async () => {
	const { pool, spawn } = createPool( 2 );
	const primaryPort = pool.startPrimary();
	await boot( 0 );
	await primaryPort;

	const first = pool.acquire( false );
	expect( await first.ready ).toBe( ports[ 0 ] );

	const second = pool.acquire( false );
	const secondPort = settled( second.ready );
	// The next worker starts in the background, so the pool still grows.
	await vi.waitFor( () => expect( spawn ).toHaveBeenCalledWith( 1, expect.any( Number ) ) );

	first.release();

	await vi.waitFor( () => expect( secondPort.value ).toBe( ports[ 0 ] ) );
	second.release();
} );

it( 'hands a queued request to the new worker when it is ready first', async () => {
	const { pool } = createPool( 2 );
	const primaryPort = pool.startPrimary();
	await boot( 0 );
	await primaryPort;

	const first = pool.acquire( false );
	await first.ready;

	const second = pool.acquire( false );
	await boot( 1 );

	expect( await second.ready ).toBe( ports[ 1 ] );
	first.release();
	second.release();
} );

it( 'starts a killed worker again with the next request', async () => {
	const { pool, spawn } = createPool( 1 );
	const primaryPort = pool.startPrimary();
	await boot( 0 );
	await primaryPort;

	const killed = pool.acquire( false );
	await killed.ready;
	const waiting = pool.acquire( false );
	children[ 0 ].emit( 'exit', null, 'SIGKILL' );
	expect( spawn ).toHaveBeenCalledOnce();

	ports = [];
	killed.release();
	await boot( 0 );
	expect( await waiting.ready ).toBe( ports[ 0 ] );
	expect( spawn ).toHaveBeenCalledTimes( 2 );
} );

it( 'fails only the request whose worker dies while it starts', async () => {
	const { pool } = createPool( 1 );
	const primaryPort = pool.startPrimary();
	await boot( 0 );
	await primaryPort;
	children[ 0 ].emit( 'exit', null, 'SIGKILL' );

	const failed = pool.acquire( false );
	await vi.waitFor( () => expect( children ).toHaveLength( 2 ) );
	children[ 1 ].emit( 'exit', 1, null );
	await expect( failed.ready ).rejects.toThrow();
	failed.release();

	ports = [];
	const next = pool.acquire( false );
	await boot( 0 );
	expect( await next.ready ).toBe( ports[ 0 ] );
} );

/**
 * @vitest-environment node
 */
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { PhpWorkerPool } from '../worker-pool';
import type { ChildProcess } from 'node:child_process';

const listeners: net.Server[] = [];
const pools: PhpWorkerPool[] = [];

// A worker that listens on its port like `php -S`, without running PHP.
function spawnFakeWorker( _index: number, port: number ): ChildProcess {
	const child = Object.assign( new EventEmitter(), { exitCode: 0, signalCode: null } );
	const listener = net.createServer( ( socket ) => socket.destroy() );
	listeners.push( listener );
	listener.listen( port, '127.0.0.1', () => child.emit( 'spawn' ) );
	return child as unknown as ChildProcess;
}

function createPool( count: number ): PhpWorkerPool {
	const pool = new PhpWorkerPool(
		count,
		60_000,
		spawnFakeWorker,
		() => {},
		() => {}
	);
	pools.push( pool );
	return pool;
}

async function isSettled( promise: Promise< unknown > ): Promise< boolean > {
	const pending = Symbol( 'pending' );
	const settled = promise.then(
		() => true,
		() => true
	);
	// A macrotask, so every promise chain that can settle has done so.
	const result = await Promise.race( [
		settled,
		new Promise< symbol >( ( resolve ) => setImmediate( () => resolve( pending ) ) ),
	] );
	return result !== pending;
}

afterEach( async () => {
	await Promise.all( pools.splice( 0 ).map( ( pool ) => pool.stop() ) );
	await Promise.all(
		listeners
			.splice( 0 )
			.map( ( listener ) => new Promise( ( resolve ) => listener.close( resolve ) ) )
	);
} );

it( 'gives a request that arrives while every worker is busy to the first worker that frees up', async () => {
	const pool = createPool( 2 );
	const long = pool.acquire( false );
	const short = pool.acquire( false );
	const longPort = await long.ready;
	const shortPort = await short.ready;
	expect( shortPort ).not.toBe( longPort );

	const stylesheet = pool.acquire( false );
	expect( await isSettled( stylesheet.ready ) ).toBe( false );

	short.release();

	expect( await stylesheet.ready ).toBe( shortPort );
} );

it( 'serves waiting requests in the order they arrived', async () => {
	const pool = createPool( 1 );
	const running = pool.acquire( false );
	const port = await running.ready;
	const first = pool.acquire( false );
	const second = pool.acquire( false );

	running.release();

	expect( await first.ready ).toBe( port );
	expect( await isSettled( second.ready ) ).toBe( false );

	first.release();

	expect( await second.ready ).toBe( port );
} );

it( 'keeps a primary request waiting for the primary worker', async () => {
	const pool = createPool( 2 );
	const onPrimary = pool.acquire( true );
	const onOther = pool.acquire( false );
	const primaryPort = await onPrimary.ready;
	await onOther.ready;

	const phpMyAdmin = pool.acquire( true );
	onOther.release();
	expect( await isSettled( phpMyAdmin.ready ) ).toBe( false );

	onPrimary.release();

	expect( await phpMyAdmin.ready ).toBe( primaryPort );
} );

it( 'drops a waiting request that is released before it gets a worker', async () => {
	const pool = createPool( 1 );
	const running = pool.acquire( false );
	const port = await running.ready;
	const abandoned = pool.acquire( false );
	const next = pool.acquire( false );

	abandoned.release();
	running.release();

	expect( await next.ready ).toBe( port );
} );

it( 'rejects waiting requests when the pool stops', async () => {
	const pool = createPool( 1 );
	const running = pool.acquire( false );
	await running.ready;
	const waiting = pool.acquire( false );
	const rejection = expect( waiting.ready ).rejects.toThrow();

	await pool.stop();

	await rejection;
} );

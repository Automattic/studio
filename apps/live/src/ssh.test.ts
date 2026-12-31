import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeSites, openSite } from './ssh';
import type { SshClient } from './ssh-client';

const stored = vi.hoisted( () => new Map< string, unknown >() );
const connect = vi.hoisted( () => vi.fn() );
vi.mock( './store', () => ( {
	kvGet: async ( key: string ) => stored.get( key ),
	kvSet: async ( key: string, value: unknown ) => void stored.set( key, value ),
} ) );
vi.mock( './service', () => ( {
	edgeTicket: async () => ( { ticket: 'ticket', edgeUrl: 'https://edge.test' } ),
} ) );
vi.mock( './ssh-client', () => ( { loadSshClient: async () => ( { connect } ) } ) );
vi.mock( '@studio/providers/wpcom/browser', async ( original ) => ( {
	...( await original< typeof import('@studio/providers/wpcom/browser') >() ),
	attachSiteSshKey: async () => ( { user: 'site', host: 'ssh.test', port: 22 } ),
} ) );

const SITE = { id: 1, url: 'https://site.test' };
const WP_CLI = { name: 'wp-cli-0123456789ab.phar', url: 'https://app.test/wp-cli.bin' };

let home: string;
let clients: ( SshClient & { end(): Promise< void > } )[];

// An SSH client whose server is this computer's `sh`, in a home folder of its own.
function fakeClient(): SshClient & { end(): Promise< void > } {
	const env = { ...process.env, HOME: home, TMPDIR: home, PATH: `${ home }:${ process.env.PATH }` };
	const children = new Set< ReturnType< typeof spawn > >();
	let end!: () => void;
	const closed = new Promise< void >( ( resolve ) => ( end = resolve ) );
	const run = ( command: string ) => {
		const child = spawn( 'sh', [ '-c', command ], { env } );
		children.add( child );
		child.on( 'close', () => children.delete( child ) );
		child.stdin!.on( 'error', () => undefined );
		return child;
	};
	const client = {
		closed,
		exec: vi.fn(
			( command: string, { stdin, onStdout }: Parameters< SshClient[ 'exec' ] >[ 1 ] = {} ) => {
				const child = run( command );
				const chunks: Buffer[] = [];
				child.stdout!.on( 'data', ( chunk: Buffer ) =>
					onStdout ? onStdout( new Uint8Array( chunk ) ) : chunks.push( chunk )
				);
				child.stdin!.end( stdin );
				return new Promise< { exitCode: number; stdout: Uint8Array; stderr: Uint8Array } >(
					( resolve ) =>
						child.on( 'close', ( exitCode ) =>
							resolve( {
								exitCode: exitCode ?? 1,
								stdout: new Uint8Array( Buffer.concat( chunks ) ),
								stderr: new Uint8Array( 0 ),
							} )
						)
				);
			}
		),
		start: async (
			command: string,
			io: { onOutput( chunk: Uint8Array ): void; onEnd(): void }
		) => {
			const child = run( command );
			child.stdout!.on( 'data', ( chunk: Buffer ) => io.onOutput( new Uint8Array( chunk ) ) );
			child.on( 'close', io.onEnd );
			return {
				write: ( data: Uint8Array ) => void child.stdin!.write( data ),
				close: () => void child.stdin!.end(),
			};
		},
		close: vi.fn( () => void client.end() ),
		end: () => {
			children.forEach( ( child ) => child.kill() );
			end();
			// Once the client has said so.
			return new Promise< void >( ( resolve ) => setTimeout( resolve, 50 ) );
		},
	};
	return client;
}

beforeEach( () => {
	home = mkdtempSync( path.join( os.tmpdir(), 'studio-live-ssh-' ) );
	writeFileSync( path.join( home, 'php' ), '#!/bin/sh\n' );
	chmodSync( path.join( home, 'php' ), 0o755 );
	clients = [];
	connect.mockReset().mockImplementation( async () => {
		const client = fakeClient();
		clients.push( client );
		return client;
	} );
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => {
			throw new Error( 'The server has Studio’s WP-CLI already.' );
		} )
	);
} );

afterEach( () => {
	vi.useRealTimers();
	closeSites();
	clients.forEach( ( client ) => void client.end() );
	vi.unstubAllGlobals();
	rmSync( home, { recursive: true, force: true } );
} );

// The server has Studio's WP-CLI, as after a first chat.
async function prepareServer() {
	const folder = path.join( home, '.studio-sync' );
	await new Promise( ( resolve ) =>
		spawn( 'sh', [
			'-c',
			`mkdir -p "${ folder }" && echo phar > "${ folder }/${ WP_CLI.name }"`,
		] ).on( 'close', resolve )
	);
}

async function connectSite( onConnecting?: () => void ) {
	return ( await openSite( 'token', SITE, WP_CLI, onConnecting ) )!;
}

async function open( onConnecting?: () => void ) {
	await prepareServer();
	return connectSite( onConnecting );
}

const text = ( bytes: Uint8Array ) => new TextDecoder().decode( bytes );

describe.skipIf( process.platform === 'win32' )( 'a site’s connection in the browser', () => {
	it( 'stays open after a turn, for the next turn and for another chat on the site', async () => {
		const connecting = vi.fn();
		await prepareServer();
		const [ first, other ] = await Promise.all( [
			connectSite( connecting ),
			connectSite( connecting ),
		] );
		await first.files.write( `${ first.drafts }/page.html`, '<p>Hi</p>' );
		await first.close();
		await other.close();

		const next = await open( connecting );

		expect( text( await next.files.read( `${ next.drafts }/page.html` ) ) ).toBe( '<p>Hi</p>' );
		expect( connect ).toHaveBeenCalledTimes( 1 );
		// The first signs in; the other waits for it. The next turn finds the connection open.
		expect( connecting ).toHaveBeenCalledTimes( 2 );
		expect( clients[ 0 ].close ).not.toHaveBeenCalled();
	} );

	it( 'signs in again once the connection dropped, between turns or during one', async () => {
		const live = await open();
		await live.files.write( `${ live.drafts }/page.html`, '<p>Hi</p>' );
		await clients[ 0 ].end();

		expect( text( await live.files.read( `${ live.drafts }/page.html` ) ) ).toBe( '<p>Hi</p>' );
		await live.close();
		await clients[ 1 ].end();
		const connecting = vi.fn();
		const next = await open( connecting );

		expect( text( await next.files.read( `${ next.drafts }/page.html` ) ) ).toBe( '<p>Hi</p>' );
		expect( connect ).toHaveBeenCalledTimes( 3 );
		expect( connecting ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'closes once unused for 10 minutes, and at once when its site is removed', async () => {
		const live = await open();
		vi.useFakeTimers( { toFake: [ 'setTimeout', 'clearTimeout' ] } );
		await live.close();
		vi.advanceTimersByTime( 9 * 60_000 );
		expect( clients[ 0 ].close ).not.toHaveBeenCalled();
		vi.advanceTimersByTime( 60_000 );
		expect( clients[ 0 ].close ).toHaveBeenCalled();
		vi.useRealTimers();

		await open();
		closeSites( SITE.id );
		await vi.waitFor( () => expect( clients[ 1 ].close ).toHaveBeenCalled() );
	} );

	it( 'runs each command in a session of its own with an SSH client that keeps no command running', async () => {
		connect.mockImplementation( async () => {
			const { start: _start, closed: _closed, ...client } = fakeClient();
			clients.push( client );
			return client;
		} );
		const live = await open();
		await live.files.write( `${ live.drafts }/page.html`, '<p>Hi</p>' );
		await live.close();
		const next = await open();

		expect( text( await next.files.read( `${ next.drafts }/page.html` ) ) ).toBe( '<p>Hi</p>' );
		expect( connect ).toHaveBeenCalledTimes( 1 );
	} );
} );

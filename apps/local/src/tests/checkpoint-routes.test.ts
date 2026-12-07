import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { updateConfig, readConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

const checkpoint = {
	id: 'a1b2c3d4',
	createdAt: '2026-01-01T00:00:00.000Z',
	origin: { kind: 'manual' },
	frees: 1024,
};

let server: LocalServer;
let directory: string;
let site: { id: string; name: string; path: string; port: number; phpVersion: string };

// A CLI that records the commands it runs and reports what `studio checkpoint` and `site list` do.
function writeCli() {
	const cli = path.join( directory, 'cli.mjs' );
	writeFileSync(
		cli,
		`import fs from 'node:fs';
const args = process.argv.slice( 2 ).filter( ( arg ) => arg !== '--avoid-telemetry' );
fs.appendFileSync( ${ JSON.stringify(
			path.join( directory, 'calls' )
		) }, JSON.stringify( args ) + '\\n' );
const report = ( value ) => process.send( { action: 'result', value } );
const checkpoint = ${ JSON.stringify( checkpoint ) };
if ( args[ 0 ] === 'site' && args[ 1 ] === 'list' ) {
	report( [ { ...${ JSON.stringify( {
		url: 'http://localhost:8881',
		running: false,
	} ) }, ...${ JSON.stringify( site ) } } ] );
} else if ( args[ 0 ] === 'checkpoint' ) {
	report( { list: [ checkpoint ], create: checkpoint, restore: checkpoint, delete: { id: args[ 2 ] } }[ args[ 1 ] ] );
}
`
	);
	return cli;
}

const calls = () =>
	readFileSync( path.join( directory, 'calls' ), 'utf8' )
		.trim()
		.split( '\n' )
		.map( ( line ) => JSON.parse( line ) as string[] );
const request = ( route: string, method = 'GET', body?: unknown ) =>
	fetch( `${ server.url }/api${ route }`, {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify( body ),
	} );

beforeEach( async () => {
	directory = mkdtempSync( path.join( os.tmpdir(), 'studio-checkpoint-routes-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', path.join( directory, 'config' ) );
	site = {
		id: 'site-1',
		name: 'Site',
		path: path.join( directory, 'sites', 'site' ),
		port: 8881,
		phpVersion: '8.3',
	};
	await updateConfig( ( { sites } ) => {
		sites.push( { ...site } );
	} );
	server = await startLocalServer( {
		cliBinary: writeCli(),
		sessionsRoot: path.join( directory, 'sessions' ),
		sitesRoot: path.join( directory, 'sites' ),
		port: 0,
	} );
} );

afterEach( async () => {
	await server.close();
	vi.unstubAllEnvs();
	rmSync( directory, { recursive: true, force: true } );
} );

it( 'reports that it has checkpoints', async () => {
	expect( await ( await request( '/version' ) ).json() ).toMatchObject( {
		capabilities: { checkpoints: true },
	} );
} );

it( 'lists, saves, restores and deletes a site’s checkpoints with `studio checkpoint`', async () => {
	expect( await ( await request( '/sites/site-1/checkpoints' ) ).json() ).toEqual( [ checkpoint ] );
	expect(
		await ( await request( '/sites/site-1/checkpoints', 'POST', { name: 'Before' } ) ).json()
	).toEqual( checkpoint );
	expect( ( await request( '/sites/site-1/checkpoints/a1b2c3d4/restore', 'POST' ) ).status ).toBe(
		204
	);
	expect( ( await request( '/sites/site-1/checkpoints/a1b2c3d4', 'DELETE' ) ).status ).toBe( 204 );

	expect( calls().filter( ( args ) => args[ 0 ] === 'checkpoint' ) ).toEqual( [
		[ 'checkpoint', 'list', '--path', site.path, '--format', 'json' ],
		[ 'checkpoint', 'create', '--path', site.path, '--name', 'Before' ],
		[ 'checkpoint', 'restore', 'a1b2c3d4', '--path', site.path ],
		[ 'checkpoint', 'delete', 'a1b2c3d4', '--path', site.path ],
	] );
} );

it( 'measures every site’s checkpoints, and deletes one site’s or all of them', async () => {
	for ( const siteId of [ 'site-1', 'site-2' ] ) {
		mkdirSync( path.join( getCheckpointsDirectory(), siteId ), { recursive: true } );
		writeFileSync(
			path.join( getCheckpointsDirectory(), siteId, 'checkpoints.sqlite' ),
			Buffer.alloc( 100 )
		);
	}
	expect( await ( await request( '/checkpoints/storage' ) ).json() ).toEqual( { bytes: 200 } );

	expect( ( await request( '/sites/site-1/checkpoints', 'DELETE' ) ).status ).toBe( 204 );
	expect( await ( await request( '/checkpoints/storage' ) ).json() ).toEqual( { bytes: 100 } );

	expect( ( await request( '/checkpoints', 'DELETE' ) ).status ).toBe( 204 );
	expect( await ( await request( '/checkpoints/storage' ) ).json() ).toEqual( { bytes: 0 } );
} );

it( 'turns a site’s checkpoints on, off, or back to the app’s setting', async () => {
	const enabled = async () => ( await readConfig() ).sites[ 0 ].checkpointsEnabled;

	expect(
		( await request( '/sites/site-1/checkpoints-enabled', 'PATCH', { enabled: false } ) ).status
	).toBe( 204 );
	expect( await enabled() ).toBe( false );
	await request( '/sites/site-1/checkpoints-enabled', 'PATCH', { enabled: null } );
	expect( await enabled() ).toBeUndefined();
	expect(
		( await request( '/sites/site-1/checkpoints-enabled', 'PATCH', { enabled: 'off' } ) ).status
	).toBe( 400 );
} );

it( 'imports and pulls without a checkpoint when asked to', async () => {
	const upload = await (
		await fetch( `${ server.url }/api/uploads?name=backup.zip`, { method: 'POST', body: 'zip' } )
	).json();

	expect(
		( await request( '/sites/site-1/import', 'POST', { path: upload.path, skipCheckpoint: true } ) )
			.status
	).toBe( 204 );
	expect(
		(
			await request( '/sites/site-1/remote-sites/wpcom/42/pull', 'POST', {
				options: { skipCheckpoint: true },
			} )
		).status
	).toBe( 200 );

	const [ importArgs, pullArgs ] = calls().filter(
		( args ) => args[ 0 ] === 'import' || args[ 0 ] === 'pull'
	);
	expect( importArgs ).toContain( '--no-checkpoint' );
	expect( pullArgs ).toContain( '--no-checkpoint' );
} );

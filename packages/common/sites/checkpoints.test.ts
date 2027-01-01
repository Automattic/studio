import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCliRunner } from '@studio/common/lib/cli-process';
import { updateConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import {
	getCheckpoints,
	getCheckpointStorage,
	getServerCheckpoints,
	restoreServerCheckpoint,
} from './checkpoints';

let configDir: string;

const writeStore = ( siteId: string, bytes: number ) => {
	mkdirSync( path.join( getCheckpointsDirectory(), siteId ), { recursive: true } );
	writeFileSync(
		path.join( getCheckpointsDirectory(), siteId, 'checkpoints.sqlite' ),
		Buffer.alloc( bytes )
	);
};

beforeEach( async () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-checkpoints-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
	await updateConfig( ( { sites } ) => {
		sites.push( { id: 'a', name: 'A', path: '/sites/a', port: 8881, phpVersion: '8.3' } );
	} );
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'counts the space one site’s checkpoints use, and refuses an id that names no site', async () => {
	expect( await getCheckpointStorage( 'a' ) ).toBe( 0 );

	writeStore( 'a', 1000 );
	writeStore( 'b', 2000 );
	expect( await getCheckpointStorage( 'a' ) ).toBe( 1000 );

	await expect( getCheckpointStorage( '..' ) ).rejects.toThrow( 'Site not found.' );
} );

it( 'returns checkpoints without logging the prompts in the list', async () => {
	const checkpoints = [
		{
			id: '1',
			createdAt: '2026-12-17T15:45:24Z',
			origin: { kind: 'prompt', prompt: 'Private prompt' },
		},
	];
	const cliBinary = path.join( configDir, 'cli.mjs' );
	writeFileSync(
		cliBinary,
		`const value = ${ JSON.stringify( checkpoints ) };
		console.log( JSON.stringify( value ) );
		process.send( { action: 'result', value } );`
	);
	const { executeCliCommand } = createCliRunner( { cliBinary } );
	using log = vi.spyOn( console, 'log' ).mockImplementation( () => {} );

	expect( await getCheckpoints( executeCliCommand, 'a' ) ).toEqual( checkpoints );
	expect( log ).not.toHaveBeenCalledWith( expect.stringContaining( 'Private prompt' ) );
} );

it.each( [
	{ provider: 'ssh', remoteId: 'example-ssh-id', remoteArg: 'ssh:example-ssh-id' },
	{ provider: 'wpcom', remoteId: 42, remoteArg: '42' },
] as const )(
	'lists and restores server checkpoints using the $provider site’s CLI address',
	async ( { provider, remoteId, remoteArg } ) => {
		const checkpoint = {
			id: 'push-1760000000000',
			createdAt: '2025-10-09T08:53:20.000Z',
			contents: [ 'database', 'plugins' ],
		};
		const cliBinary = path.join( configDir, 'cli.mjs' );
		writeFileSync(
			cliBinary,
			`process.send( { action: 'result', value: process.argv[3] === 'list' ? ${ JSON.stringify( [
				checkpoint,
			] ) } : { undoId: 'push-1760000000001' } } );`
		);
		const { executeCliCommand } = createCliRunner( { cliBinary } );
		const execute = vi.fn( executeCliCommand );

		expect( await getServerCheckpoints( execute, 'a', provider, remoteId ) ).toEqual( [
			checkpoint,
		] );
		await restoreServerCheckpoint( execute, 'a', provider, remoteId, checkpoint.id );
		expect( execute.mock.calls.map( ( [ args ] ) => args ) ).toEqual( [
			[
				'checkpoint',
				'list',
				'--path',
				'/sites/a',
				'--remote-site',
				remoteArg,
				'--format',
				'json',
			],
			[
				'checkpoint',
				'restore',
				checkpoint.id,
				'--path',
				'/sites/a',
				'--remote-site',
				remoteArg,
				'--yes',
			],
		] );
	}
);

it( 'passes on the CLI’s code for why server checkpoints can’t be read', async () => {
	const cliBinary = path.join( configDir, 'cli.mjs' );
	writeFileSync(
		cliBinary,
		`process.send( { action: 'list', status: 'fail', message: 'No route', code: 'ssh_connect' } );
process.exitCode = 1;`
	);
	const { executeCliCommand } = createCliRunner( { cliBinary } );
	await expect( getServerCheckpoints( executeCliCommand, 'a', 'ssh', 'x' ) ).rejects.toThrow(
		'[ssh_connect] No route'
	);
} );

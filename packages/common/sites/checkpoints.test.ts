import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCliRunner } from '@studio/common/lib/cli-process';
import { updateConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { getCheckpoints, getCheckpointStorage } from './checkpoints';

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

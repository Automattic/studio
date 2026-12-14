import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { updateConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { getCheckpointStorage } from './checkpoints';

let configDir: string;

const writeStore = ( siteId: string, bytes: number ) => {
	mkdirSync( path.join( getCheckpointsDirectory(), siteId ), { recursive: true } );
	writeFileSync(
		path.join( getCheckpointsDirectory(), siteId, 'checkpoints.sqlite' ),
		Buffer.alloc( bytes )
	);
};

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-checkpoints-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'counts the space one site’s checkpoints use, and refuses an id that names no site', async () => {
	await updateConfig( ( { sites } ) => {
		sites.push( { id: 'a', name: 'A', path: '/sites/a', port: 8881, phpVersion: '8.3' } );
	} );
	expect( await getCheckpointStorage( 'a' ) ).toBe( 0 );

	writeStore( 'a', 1000 );
	writeStore( 'b', 2000 );
	expect( await getCheckpointStorage( 'a' ) ).toBe( 1000 );

	await expect( getCheckpointStorage( '..' ) ).rejects.toThrow( 'Site not found.' );
} );

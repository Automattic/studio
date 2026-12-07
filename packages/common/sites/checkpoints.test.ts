import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { clearAllCheckpoints, deleteAllCheckpoints, getCheckpointStorage } from './checkpoints';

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

it( 'counts every site’s checkpoints, and deletes one site’s or all of them', async () => {
	expect( await getCheckpointStorage() ).toBe( 0 );
	writeStore( 'a', 1000 );
	writeStore( 'b', 2000 );
	// A site no longer in Studio still takes space until "Clear all".
	writeStore( 'gone', 500 );
	expect( await getCheckpointStorage() ).toBe( 3500 );

	await deleteAllCheckpoints( 'a' );
	expect( await getCheckpointStorage() ).toBe( 2500 );

	// An id that names no single site folder deletes nothing.
	for ( const siteId of [ '..', '.', 'b/..' ] ) {
		await expect( deleteAllCheckpoints( siteId ) ).rejects.toThrow( 'Invalid site id.' );
	}
	expect( await getCheckpointStorage() ).toBe( 2500 );

	await clearAllCheckpoints();
	expect( await getCheckpointStorage() ).toBe( 0 );
} );

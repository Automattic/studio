import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import {
	readUserPreferences,
	userPreferencesPatchSchema,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';

let sitesRoot: string;

beforeEach( () => {
	sitesRoot = mkdtempSync( path.join( os.tmpdir(), 'studio-experimental-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', sitesRoot );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', undefined );
	vi.stubEnv( 'STUDIO_ENABLE_PULL_REPRINT', undefined );
} );

afterEach( () => {
	vi.unstubAllEnvs();
	rmSync( sitesRoot, { recursive: true, force: true } );
} );

const read = async () => ( await readUserPreferences( { sitesRoot } ) ).experimentalFeatures;
const choose = ( id: string, enabled: boolean ) =>
	writeUserPreferences(
		userPreferencesPatchSchema.parse( { experimentalFeatureChange: { id, enabled } } ),
		{ sitesRoot }
	);

it( 'keeps every feature off until it is turned on in Settings', async () => {
	expect( await read() ).toEqual( { multiplayer: false, reprintPull: false } );
	expect( usesReprintPull( '123' ) ).toBe( false );

	await choose( 'reprintPull', true );
	expect( await read() ).toEqual( { multiplayer: false, reprintPull: true } );
	expect( usesReprintPull( '123' ) ).toBe( true );
	expect( usesReprintPull( 'spacefast:456' ) ).toBe( false );
} );

it( 'turns a feature on with its variable, unless it was turned off in Settings', async () => {
	for ( const [ value, multiplayer ] of [
		[ '', false ],
		[ '0', false ],
		[ '1', true ],
	] as const ) {
		vi.stubEnv( 'STUDIO_MULTIPLAYER', value );
		expect( await read() ).toEqual( { multiplayer, reprintPull: false } );
	}
	await choose( 'multiplayer', false );
	expect( await read() ).toEqual( { multiplayer: false, reprintPull: false } );
} );

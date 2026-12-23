import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';
import { EXPERIMENTAL_FEATURES } from '@studio/common/lib/experimental-features-list';
import {
	readUserPreferences,
	userPreferencesPatchSchema,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';

const { stage } = EXPERIMENTAL_FEATURES.multiplayer;
let sitesRoot: string;

beforeEach( () => {
	sitesRoot = mkdtempSync( path.join( os.tmpdir(), 'studio-experimental-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', sitesRoot );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', undefined );
} );

afterEach( () => {
	EXPERIMENTAL_FEATURES.multiplayer.stage = stage;
	vi.unstubAllEnvs();
	rmSync( sitesRoot, { recursive: true, force: true } );
} );

const choose = ( enabled: boolean ) =>
	writeUserPreferences(
		userPreferencesPatchSchema.parse( {
			experimentalFeatureChange: { id: 'multiplayer', enabled },
		} ),
		{ sitesRoot }
	);

it( 'turns a feature in development on with its variable only, and keeps it out of Settings', async () => {
	EXPERIMENTAL_FEATURES.multiplayer.stage = 'in-development';
	await choose( true );
	for ( const [ value, enabled ] of [
		[ undefined, false ],
		[ '', false ],
		[ '0', false ],
		[ '1', true ],
	] as const ) {
		vi.stubEnv( 'STUDIO_MULTIPLAYER', value );
		expect( isExperimentalFeatureEnabled( 'multiplayer' ) ).toBe( enabled );
	}
	expect( ( await readUserPreferences( { sitesRoot } ) ).experimentalFeatures ).toEqual( {} );
} );

it( 'starts a feature that is ready to try off, then follows the choice made in Settings', async () => {
	EXPERIMENTAL_FEATURES.multiplayer.stage = 'ready-to-try';
	const read = async () => {
		const { experimentalFeatures, multiplayer } = await readUserPreferences( { sitesRoot } );
		return [ experimentalFeatures.multiplayer, multiplayer ];
	};
	expect( await read() ).toEqual( [ false, false ] );
	await choose( true );
	expect( await read() ).toEqual( [ true, true ] );
	// The toggle also works when the variable is set.
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
	await choose( false );
	expect( await read() ).toEqual( [ false, false ] );
} );

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import {
	readUserPreferences,
	userPreferencesPatchSchema,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';

vi.mock( '@studio/common/lib/auth-token', () => ( { readAuthToken: vi.fn() } ) );

const signIn = ( email: string, accessToken = email ) =>
	vi.mocked( readAuthToken ).mockResolvedValue( { email, accessToken } as never );

let sitesRoot: string;

beforeEach( () => {
	sitesRoot = mkdtempSync( path.join( os.tmpdir(), 'studio-experimental-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', sitesRoot );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', undefined );
	vi.stubEnv( 'STUDIO_ENABLE_PULL_REPRINT', undefined );
	signIn( 'someone@automattic.com' );
} );

afterEach( () => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	rmSync( sitesRoot, { recursive: true, force: true } );
} );

const read = async () => ( await readUserPreferences( { sitesRoot } ) ).experimentalFeatures;
const choose = ( id: string, enabled: boolean ) =>
	writeUserPreferences(
		userPreferencesPatchSchema.parse( { experimentalFeatureChange: { id, enabled } } ),
		{ sitesRoot }
	);

it( 'keeps every feature off until it is turned on in Settings', async () => {
	expect( await read() ).toEqual( {
		multiplayer: false,
		reprintPull: false,
		agentUiControl: false,
		terminal: false,
	} );
	expect( usesReprintPull( '123' ) ).toBe( false );

	await choose( 'reprintPull', true );
	expect( await read() ).toEqual( {
		multiplayer: false,
		reprintPull: true,
		agentUiControl: false,
		terminal: false,
	} );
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
		expect( await read() ).toEqual( {
			multiplayer,
			reprintPull: false,
			agentUiControl: false,
			terminal: false,
		} );
	}
	await choose( 'multiplayer', false );
	expect( await read() ).toEqual( {
		multiplayer: false,
		reprintPull: false,
		agentUiControl: false,
		terminal: false,
	} );
} );

it( 'offers an internal feature only to Automatticians, or to turn it off', async () => {
	const teams = vi.fn(
		async ( _url: string, { headers }: { headers: { Authorization: string } } ) =>
			Response.json( {
				teams: headers.Authorization.includes( 'a11n' ) ? [ { slug: 'a8c' } ] : [],
			} )
	);
	vi.stubGlobal( 'fetch', teams );

	// An Automattician with a personal address, once WordPress.com has answered.
	signIn( 'a11n@example.com' );
	await vi.waitFor( async () => expect( await read() ).toHaveProperty( 'multiplayer', false ) );

	signIn( 'customer@example.com' );
	await read();
	await vi.waitFor( () => expect( teams ).toHaveBeenCalledTimes( 2 ) );
	expect( await read() ).toEqual( { reprintPull: false, agentUiControl: false } );

	vi.mocked( readAuthToken ).mockResolvedValue( null );
	expect( await read() ).toEqual( { reprintPull: false, agentUiControl: false } );
	await choose( 'multiplayer', true );
	expect( await read() ).toEqual( {
		multiplayer: true,
		reprintPull: false,
		agentUiControl: false,
	} );
} );

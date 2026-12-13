import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConfigPath, readConfig } from '@studio/common/lib/config/store';
import {
	moveSecretsToKeychain,
	providerAccountFrom,
	readProviderConfig,
	writeProviderConfig,
} from '@studio/common/lib/provider-config';

const keychain = vi.hoisted( () => {
	const entries = new Map< string, string >();
	let failing: string | undefined;
	return {
		entries,
		fail: ( provider: string ) => ( failing = `${ provider }.` ),
		reset() {
			entries.clear();
			failing = undefined;
		},
		store: {
			read: async ( name: string ) => entries.get( name ),
			write: async ( name: string, value: string ) => {
				if ( failing && name.startsWith( failing ) ) {
					throw new Error( 'locked' );
				}
				entries.set( name, value );
			},
			remove: async ( name: string ) => void entries.delete( name ),
		},
	};
} );

vi.mock( '@studio/common/lib/keychain', () => ( {
	getKeychain: async () => keychain.store,
} ) );

const signedIn = {
	token: 'wpcom-token',
	expiresAt: Date.now() + 3600_000,
	user: { id: 7, email: 'a@b.c', displayName: 'A' },
};

describe( 'provider credentials', () => {
	let configDir: string;
	const readFile = () => fs.readFileSync( getConfigPath(), 'utf8' );

	beforeEach( () => {
		configDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-provider-secrets-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
		keychain.reset();
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		fs.rmSync( configDir, { recursive: true, force: true } );
	} );

	it( 'keeps credentials in the keychain and the rest in the config file', async () => {
		await writeProviderConfig( 'wpcom', signedIn );

		expect( readFile() ).not.toContain( 'wpcom-token' );
		expect( keychain.entries.get( 'wpcom.token' ) ).toBe( 'wpcom-token' );
		await expect( readProviderConfig( 'wpcom' ) ).resolves.toEqual( signedIn );
		expect( providerAccountFrom( await readConfig(), 'wpcom' ) ).toEqual( {
			expiresAt: signedIn.expiresAt,
			user: signedIn.user,
		} );
	} );

	it( 'keeps Spacefast access and refresh tokens in the keychain across access token expiry', async () => {
		const config = {
			apiKey: 'private-access',
			refreshToken: 'private-refresh',
			clientId: 'client',
			accessTokenExpiresAt: 1,
		};
		await writeProviderConfig( 'spacefast', config );
		expect( readFile() ).not.toContain( 'private-access' );
		expect( readFile() ).not.toContain( 'private-refresh' );
		expect( keychain.entries.get( 'spacefast.refreshToken' ) ).toBe( config.refreshToken );
		await expect( readProviderConfig( 'spacefast' ) ).resolves.toEqual( config );
	} );

	it( 'removes credentials the new config no longer has, and all of them on disconnect', async () => {
		await writeProviderConfig( 'openai', {
			method: 'chatgpt',
			clientId: 'client',
			accessToken: 'access',
			refreshToken: 'refresh',
			accessTokenExpiresAt: Date.now() + 3600_000,
		} );
		await writeProviderConfig( 'openai', { method: 'api-key', apiKey: 'sk-key' } );
		expect( [ ...keychain.entries.keys() ] ).toEqual( [ 'openai.apiKey' ] );

		await writeProviderConfig( 'openai', undefined );
		expect( keychain.entries.size ).toBe( 0 );
		await expect( readProviderConfig( 'openai' ) ).resolves.toBeUndefined();
	} );

	it( 'moves credentials an earlier build left in the config file', async () => {
		fs.writeFileSync(
			getConfigPath(),
			JSON.stringify( {
				version: 1,
				providers: { configs: { wpcom: signedIn, spacefast: { apiKey: 'space-key' } } },
			} )
		);

		await expect( moveSecretsToKeychain.needsToRun() ).resolves.toBe( true );
		await moveSecretsToKeychain.run();

		expect( readFile() ).not.toMatch( /wpcom-token|space-key/ );
		await expect( readProviderConfig( 'spacefast' ) ).resolves.toEqual( { apiKey: 'space-key' } );
		await expect( moveSecretsToKeychain.needsToRun() ).resolves.toBe( false );
	} );

	it( 'leaves the credentials the keychain fails to take in the config file', async () => {
		const { token, ...account } = signedIn;
		keychain.entries.set( 'wpcom.token', token );
		fs.writeFileSync(
			getConfigPath(),
			JSON.stringify( {
				version: 1,
				providers: {
					configs: {
						wpcom: { ...account, keychain: 'earlier-write' },
						spacefast: { apiKey: 'space-key' },
					},
				},
			} )
		);
		keychain.fail( 'spacefast' );

		await moveSecretsToKeychain.run();

		expect( readFile() ).toContain( 'space-key' );
		await expect( readProviderConfig( 'spacefast' ) ).resolves.toEqual( { apiKey: 'space-key' } );
		await expect( readProviderConfig( 'wpcom' ) ).resolves.toEqual( signedIn );
	} );
} );

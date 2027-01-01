import path from 'path';
import {
	getProvider,
	getSecretFields,
	NotConnectedError,
	PROVIDER_IDS,
	type ProviderConfigs,
	type ProviderId,
	type ProviderServices,
} from '@studio/providers';
import { isRecord, readConfig, updateConfig } from './config/store';
import { getKeychain, type Keychain } from './keychain';
import { lockFileAsync, unlockFileAsync } from './lockfile';
import { getConfigDirectory } from './well-known-paths';
import type { Config } from './config/schema';
import type { StartupTask } from './startup-tasks';

/**
 * Each provider's config, validated against its descriptor's schema and kept in the `providers`
 * section of the config file. The WordPress.com config is the Studio sign-in.
 *
 * Its credentials, the fields its schema makes with `secret()`, go to the system's keychain where
 * there is one (`./keychain.ts`), one entry each. The config file then keeps the rest, with
 * `keychain` set to an id that changes with each write.
 */

const KEYCHAIN_FIELD = 'keychain';

function secretFieldsOf( provider: ProviderId ): string[] {
	const { account } = getProvider( provider );
	return account ? getSecretFields( account.configSchema ) : [];
}

function keychainIdOf( stored: unknown ): string | undefined {
	return isRecord( stored ) && typeof stored[ KEYCHAIN_FIELD ] === 'string'
		? stored[ KEYCHAIN_FIELD ]
		: undefined;
}

function hasSecretsInFile(
	provider: ProviderId,
	stored: unknown
): stored is Record< string, unknown > {
	return (
		isRecord( stored ) &&
		! keychainIdOf( stored ) &&
		secretFieldsOf( provider ).some( ( field ) => typeof stored[ field ] === 'string' )
	);
}

// `value` as a config of the provider, or undefined when it isn't one or it expired.
function parseProviderConfig< Id extends ProviderId >(
	provider: Id,
	value: unknown
): ProviderConfigs[ Id ] | undefined {
	const { account } = getProvider( provider );
	const parsed = account?.configSchema.safeParse( value );
	if ( ! parsed?.success ) {
		return undefined;
	}
	const expiresAt = account!.expiresAt?.( parsed.data );
	return expiresAt !== undefined && expiresAt <= Date.now() ? undefined : parsed.data;
}

/**
 * The provider's config in `config` without its credentials, for what they don't decide, such as
 * the account it signs in as. Undefined when it has none or the one it has expired.
 */
export function providerAccountFrom( config: Config, provider: ProviderId ): object | undefined {
	const stored = config.providers.configs[ provider ];
	const fields = secretFieldsOf( provider );
	const placeholders = keychainIdOf( stored )
		? Object.fromEntries( fields.map( ( field ) => [ field, KEYCHAIN_FIELD ] ) )
		: {};
	const parsed = parseProviderConfig( provider, { ...( stored as object ), ...placeholders } );
	return (
		parsed &&
		Object.fromEntries( Object.entries( parsed ).filter( ( [ key ] ) => ! fields.includes( key ) ) )
	);
}

// Each process reads a provider's credentials once per write.
const secretsCache = new Map< ProviderId, { id: string; secrets: Record< string, string > } >();

function keychainName( provider: ProviderId, field: string ) {
	return `${ provider }.${ field }`;
}

async function readSecrets( provider: ProviderId, id: string ) {
	const cached = secretsCache.get( provider );
	if ( cached?.id === id ) {
		return cached.secrets;
	}
	const keychain = await getKeychain();
	if ( ! keychain ) {
		return {};
	}
	try {
		const entries = await Promise.all(
			secretFieldsOf( provider ).map(
				async ( field ) =>
					[ field, await keychain.read( keychainName( provider, field ) ) ] as const
			)
		);
		const secrets = Object.fromEntries(
			entries.filter( ( entry ): entry is [ string, string ] => entry[ 1 ] !== undefined )
		);
		secretsCache.set( provider, { id, secrets } );
		return secrets;
	} catch ( error ) {
		console.warn( `Could not read the ${ provider } credentials from the keychain:`, error );
		return {};
	}
}

// What the config file keeps of `config`: all of it, unless the keychain took its credentials.
async function storeSecrets(
	provider: ProviderId,
	config: Record< string, unknown >,
	keychain: Keychain | undefined
): Promise< Record< string, unknown > > {
	const fields = secretFieldsOf( provider );
	if ( ! keychain || fields.length === 0 ) {
		return config;
	}
	const secrets = Object.fromEntries(
		fields.flatMap( ( field ) =>
			typeof config[ field ] === 'string' ? [ [ field, config[ field ] as string ] ] : []
		)
	);
	try {
		await Promise.all(
			fields.map( ( field ) =>
				field in secrets
					? keychain.write( keychainName( provider, field ), secrets[ field ] )
					: keychain.remove( keychainName( provider, field ) )
			)
		);
	} catch {
		// A locked keychain no one is there to unlock, as over SSH, or a credential too long for it:
		// the file keeps this provider's.
		return config;
	}
	const id = crypto.randomUUID();
	secretsCache.set( provider, { id, secrets } );
	return {
		...Object.fromEntries(
			Object.entries( config ).filter( ( [ key ] ) => ! fields.includes( key ) )
		),
		[ KEYCHAIN_FIELD ]: id,
	};
}

async function removeSecrets( provider: ProviderId, keychain: Keychain | undefined ) {
	secretsCache.delete( provider );
	try {
		await Promise.all(
			secretFieldsOf( provider ).map(
				( field ) => keychain?.remove( keychainName( provider, field ) )
			)
		);
	} catch ( error ) {
		console.warn( `Could not remove the ${ provider } credentials from the keychain:`, error );
	}
}

export async function readProviderConfig< Id extends ProviderId >(
	provider: Id,
	providers?: Config[ 'providers' ]
): Promise< ProviderConfigs[ Id ] | undefined > {
	const stored = ( providers ?? ( await readConfig() ).providers ).configs[ provider ];
	const id = keychainIdOf( stored );
	return parseProviderConfig(
		provider,
		id ? { ...( stored as object ), ...( await readSecrets( provider, id ) ) } : stored
	);
}

// Removes the config when `config` is undefined.
export async function writeProviderConfig< Id extends ProviderId >(
	provider: Id,
	config: ProviderConfigs[ Id ] | undefined,
	beforeSave?: () => void
): Promise< void > {
	const valid = config && getProvider( provider ).account?.configSchema.parse( config );
	if ( provider === 'wpcom' && valid && ! ( valid as ProviderConfigs[ 'wpcom' ] ).user ) {
		throw new Error( 'Signing in to Studio needs the WordPress.com account.' );
	}
	const keychain = await getKeychain();
	await updateConfig( async ( { providers } ) => {
		beforeSave?.();
		if ( valid === undefined ) {
			await removeSecrets( provider, keychain );
			delete providers.configs[ provider ];
		} else {
			providers.configs[ provider ] = await storeSecrets( provider, valid, keychain );
		}
		delete providers.remembered[ provider ];
	} );
}

// Moves the credentials earlier builds kept in the config file to the keychain. Credentials left
// in the file still work, so a failure only waits for the next start.
export const moveSecretsToKeychain: StartupTask = {
	needsToRun: async () => {
		try {
			const { configs } = ( await readConfig() ).providers;
			return (
				PROVIDER_IDS.some( ( provider ) => hasSecretsInFile( provider, configs[ provider ] ) ) &&
				!! ( await getKeychain() )
			);
		} catch {
			// The surface reports a config it can't read when it reads it.
			return false;
		}
	},
	run: async () => {
		const keychain = await getKeychain();
		try {
			await updateConfig( async ( { providers } ) => {
				for ( const provider of PROVIDER_IDS ) {
					const stored = providers.configs[ provider ];
					if ( hasSecretsInFile( provider, stored ) ) {
						providers.configs[ provider ] = await storeSecrets( provider, stored, keychain );
					}
				}
			} );
		} catch ( error ) {
			console.warn( 'Could not move credentials to the keychain:', error );
		}
	},
};

// What the provider keeps from `config` once it rejects it.
function rememberFrom( provider: ProviderId, config: unknown ) {
	const account = getProvider( provider ).account as
		| { remember?: ( config: unknown ) => Record< string, string > }
		| undefined;
	return config ? account?.remember?.( config ) : undefined;
}

async function rememberSignIn( provider: ProviderId, values: Record< string, string > ) {
	await updateConfig( ( { providers } ) => {
		providers.remembered[ provider ] = values;
	} );
}

/**
 * What a provider's sign-in starts from: a stable id for this computer, and what the provider
 * kept from its current config, or from the last one it rejected.
 */
export async function readSignInContext(
	provider: ProviderId
): Promise< { hostId: string; remembered?: Record< string, string > } > {
	const fromConfig = rememberFrom( provider, await readProviderConfig( provider ) );
	const { install, providers } = await readConfig();
	return {
		hostId:
			install.signInHostId ??
			( await updateConfig(
				( config ) => ( config.install.signInHostId ??= crypto.randomUUID() )
			) ),
		remembered: fromConfig ?? providers.remembered[ provider ],
	};
}

/**
 * Runs an operation with the provider's config, forgetting the config when the provider rejects
 * it, so every surface shows the provider as disconnected and offers to connect it again.
 * WordPress.com's is the Studio sign-in, which signing in again replaces.
 */
export async function forgetRejectedConfig< T >(
	provider: ProviderId,
	run: () => Promise< T >
): Promise< T > {
	try {
		return await run();
	} catch ( error ) {
		if ( error instanceof NotConnectedError && provider !== 'wpcom' ) {
			const remembered = rememberFrom( provider, await readProviderConfig( provider ) );
			await writeProviderConfig( provider, undefined );
			if ( remembered ) {
				await rememberSignIn( provider, remembered );
			}
		}
		throw error;
	}
}

// Longer than a renewal's requests take, so a waiting process gets the renewed config.
const REFRESH_LOCK_TIME = 30_000;

// The selected chat provider's stored id, as `normalizeProviderId` reads it.
export async function readSelectedProvider(): Promise< string | undefined > {
	return ( await readConfig() ).providers.selected;
}

export async function writeSelectedProvider( provider: string ): Promise< void > {
	await updateConfig( ( { providers } ) => {
		providers.selected = provider;
	} );
}

/**
 * The provider's config, renewed first when its credential is about to expire. A refresh token
 * works once, so the renewal holds a lock of its own and reads the config inside it: another
 * process may have just renewed it.
 */
export async function readFreshProviderConfig< Config >(
	services: ProviderServices< Config >
): Promise< Config | undefined > {
	const { id } = services;
	const refresh = services.account?.refresh;
	// With nothing stored there is nothing to renew, so no lock to take: an agent app's sandbox
	// may not let the CLI create one.
	const stored = ( await readProviderConfig( id ) ) as Config | undefined;
	if ( ! refresh || ! stored ) {
		return stored;
	}
	const lockfilePath = path.join( getConfigDirectory(), `${ id }-refresh.lock` );
	await lockFileAsync( lockfilePath, { wait: REFRESH_LOCK_TIME } );
	try {
		const config = ( await readProviderConfig( id ) ) as Config | undefined;
		const renewed = config && ( await forgetRejectedConfig( id, () => refresh( config ) ) );
		if ( renewed ) {
			await writeProviderConfig( id, renewed as ProviderConfigs[ ProviderId ] );
		}
		return renewed ?? config;
	} finally {
		await unlockFileAsync( lockfilePath );
	}
}

import { service } from './service';
import { kvGet, kvSet } from './store';

// The user's settings, kept by the service for all their browsers. This browser keeps the last
// copy it read, to start from and to fall back on when the service can't be reached.
const CACHE_KEY = 'settings';

type Settings = Record< string, unknown >;

let loaded: Promise< Settings > | undefined;

async function load(): Promise< Settings > {
	try {
		const { settings } = await service< { settings: Settings } >( 'GET', '/api/settings' );
		await kvSet( CACHE_KEY, settings );
		return settings;
	} catch {
		return ( await kvGet< Settings >( CACHE_KEY ) ) ?? {};
	}
}

export function readSettings( { fresh = false } = {} ): Promise< Settings > {
	if ( fresh || ! loaded ) {
		loaded = load();
	}
	return loaded;
}

// The settings as any of this browser's tabs last changed them, which a worker that read them
// earlier would miss.
export async function readLatestSettings(): Promise< Settings > {
	const settings = await readSettings();
	return ( await kvGet< Settings >( CACHE_KEY ) ) ?? settings;
}

export async function readSetting< T >( name: string ): Promise< T | undefined > {
	return ( await readSettings() )[ name ] as T | undefined;
}

// Changes settings by name; null removes one.
export async function writeSettings( changes: Settings ): Promise< void > {
	const next = { ...( await readSettings() ) };
	for ( const [ name, value ] of Object.entries( changes ) ) {
		if ( value === null || value === undefined ) {
			delete next[ name ];
		} else {
			next[ name ] = value;
		}
	}
	loaded = Promise.resolve( next );
	await kvSet( CACHE_KEY, next );
	await service(
		'PATCH',
		'/api/settings',
		Object.fromEntries(
			Object.entries( changes ).map( ( [ name, value ] ) => [ name, value ?? null ] )
		)
	);
}

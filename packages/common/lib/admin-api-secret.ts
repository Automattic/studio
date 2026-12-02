import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getAdminApiSecretPath } from './well-known-paths';

/**
 * Header that carries the admin API secret. A cross-site form can't set a custom
 * header, so a page the user visits can't call the API through their browser.
 */
export const ADMIN_API_SECRET_HEADER = 'X-Studio-Admin-Secret';

/**
 * The secret the `?studio-admin-api` endpoint requires, created on first use. It
 * lives in Studio's config directory, outside every site's docroot, so no site
 * can serve it.
 */
export async function getAdminApiSecret(): Promise< string > {
	const secretPath = getAdminApiSecretPath();
	const existing = await readSecret( secretPath );
	if ( existing ) {
		return existing;
	}

	await mkdir( path.dirname( secretPath ), { recursive: true } );
	try {
		await writeFile( secretPath, randomBytes( 32 ).toString( 'hex' ), {
			flag: 'wx',
			mode: 0o600,
		} );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'EEXIST' ) {
			throw error;
		}
	}

	const secret = await readSecret( secretPath );
	if ( ! secret ) {
		throw new Error( `The admin API secret at ${ secretPath } is empty` );
	}
	return secret;
}

async function readSecret( secretPath: string ): Promise< string | undefined > {
	try {
		return ( await readFile( secretPath, 'utf8' ) ).trim() || undefined;
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) {
			return undefined;
		}
		throw error;
	}
}

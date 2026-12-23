import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOCKFILE_WAIT_TIME } from '../constants';
import { lockFileAsync, unlockFileAsync } from './lockfile';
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
	const lockPath = `${ secretPath }.lock`;
	await lockFileAsync( lockPath, { wait: LOCKFILE_WAIT_TIME } );
	try {
		return ( await readSecret( secretPath ) ) ?? ( await createSecret( secretPath ) );
	} finally {
		await unlockFileAsync( lockPath );
	}
}

/**
 * Written whole beside the target, then renamed into place: callers and the site
 * servers read the file without the lock, so they must never find it unfinished.
 * The rename also replaces an empty file, which a crash in an older version can leave.
 */
async function createSecret( secretPath: string ): Promise< string > {
	const secret = randomBytes( 32 ).toString( 'hex' );
	const temporaryPath = `${ secretPath }.${ randomBytes( 8 ).toString( 'hex' ) }.tmp`;
	try {
		await writeFile( temporaryPath, secret, { flag: 'wx', mode: 0o600 } );
		await rename( temporaryPath, secretPath );
	} finally {
		await rm( temporaryPath, { force: true } );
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

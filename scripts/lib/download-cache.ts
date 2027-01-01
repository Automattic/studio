import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';

const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_FILENAME = /^[a-f0-9]{64}$/;

export function sha256( value: Buffer | string ): string {
	return createHash( 'sha256' ).update( value ).digest( 'hex' );
}

export function downloadCacheDir(): string {
	if ( process.env.STUDIO_DOWNLOAD_CACHE_DIR ) {
		return process.env.STUDIO_DOWNLOAD_CACHE_DIR;
	}
	const home = os.homedir();
	let base: string;
	switch ( process.platform ) {
		case 'darwin':
			base = path.join( home, 'Library', 'Caches' );
			break;
		case 'win32':
			base = process.env.LOCALAPPDATA || path.join( home, 'AppData', 'Local' );
			break;
		default:
			base = process.env.XDG_CACHE_HOME || path.join( home, '.cache' );
	}
	return path.join( base, 'wp-studio', 'downloads' );
}

export function forceDownload(): boolean {
	return process.env.STUDIO_FORCE_DOWNLOAD === '1';
}

export async function atomicWrite( filename: string, data: Buffer | string ) {
	const tmp = `${ filename }.${ randomUUID() }.tmp`;
	await fs.ensureDir( path.dirname( filename ) );
	try {
		await fs.writeFile( tmp, data );
		await fs.rename( tmp, filename );
	} finally {
		await fs.rm( tmp, { force: true } );
	}
}

export async function statIfPresent( filename: string ) {
	try {
		return await fs.stat( filename );
	} catch ( error ) {
		if ( ! [ 'ENOENT', 'ENOTDIR' ].includes( ( error as NodeJS.ErrnoException ).code ?? '' ) ) {
			throw error;
		}
		return undefined;
	}
}

export async function cacheEntries( dir: string ) {
	try {
		return await fs.readdir( dir, { withFileTypes: true } );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
			throw error;
		}
		return [];
	}
}

export async function pruneCache( cacheDir: string, wordpressVersion?: string ) {
	const cutoff = Date.now() - MAX_CACHE_AGE_MS;
	const entries = await cacheEntries( cacheDir );
	for ( const entry of entries ) {
		const filename = path.join( cacheDir, entry.name );
		const version = /^wordpress-(\d+(?:\.\d+)+)\.zip$/.exec( entry.name )?.[ 1 ];
		if ( version && entry.isDirectory() ) {
			if (
				wordpressVersion &&
				version.localeCompare( wordpressVersion, 'en', { numeric: true } ) < 0
			) {
				await fs.rm( filename, { recursive: true, force: true } );
			} else {
				await pruneCache( filename );
			}
		} else if ( entry.isFile() && CACHE_FILENAME.test( entry.name ) ) {
			const stat = await statIfPresent( filename );
			if ( stat && stat.mtimeMs < cutoff ) {
				await fs.rm( filename, { force: true } );
			}
		}
	}
}

// The filename is always a URL hash. Group WordPress archives by version so old releases can be
// pruned without any separate cache index.
export function cachePathFor(
	{ url, wordpressVersion }: { url: string; wordpressVersion?: string },
	cacheDir: string
) {
	return path.join(
		cacheDir,
		wordpressVersion ? `wordpress-${ wordpressVersion }.zip` : '',
		sha256( url )
	);
}

export async function readCachedDownload( filename: string ) {
	try {
		const buffer = await fs.readFile( filename );
		const now = new Date();
		await fs.utimes( filename, now, now );
		return buffer;
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
			throw error;
		}
		return undefined;
	}
}

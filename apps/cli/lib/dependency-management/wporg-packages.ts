import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { downloadFile } from '@studio/common/lib/download-file';
import { fetchWithRetry } from '@studio/common/lib/fetch-with-retry';
import { getWpOrgPackagesPath } from './paths';

export type WpOrgPackageKind = 'plugin' | 'theme';

// What WordPress.org accepts as a plugin or theme slug in a download URL.
export const WPORG_SLUG_PATTERN = /^[a-zA-Z0-9_-]+$/;

// A cached zip counts as the latest release for this long before WordPress.org is asked again,
// so creating several sites in a row needs no network at all.
const FRESH_FOR_MS = 60 * 60 * 1000;
// A zip that no site creation used for this long is removed.
const UNUSED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export type WpOrgPackageOptions = {
	signal?: AbortSignal;
	// Called while a download makes progress, for callers with an inactivity timeout.
	onActivity?: () => void;
	cacheDirectory?: string;
	baseUrl?: string;
};

const PARTIAL_INFIX = '.partial-';
// A download that hasn't written anything for this long has stopped.
const STALLED_DOWNLOAD_MS = 15_000;
const DOWNLOAD_POLL_MS = 250;

// A 404 for a slug WordPress.org doesn't have, as opposed to a network failure.
class WpOrgPackageNotFoundError extends Error {}

function getPackageDirectory( cacheDirectory: string, kind: WpOrgPackageKind, slug: string ) {
	return path.join( cacheDirectory, `${ kind }s`, slug );
}

async function findCachedZip(
	directory: string
): Promise< { path: string; checkedAt: number } | undefined > {
	let names: string[];
	try {
		names = await fs.promises.readdir( directory );
	} catch {
		return undefined;
	}
	let newest: { path: string; checkedAt: number } | undefined;
	for ( const name of names ) {
		if ( ! name.endsWith( '.zip' ) ) {
			continue;
		}
		const zipPath = path.join( directory, name );
		const stats = await fs.promises.stat( zipPath ).catch( () => undefined );
		if ( stats && ( ! newest || stats.mtimeMs > newest.checkedAt ) ) {
			newest = { path: zipPath, checkedAt: stats.mtimeMs };
		}
	}
	return newest;
}

async function exists( filePath: string ): Promise< boolean > {
	return fs.promises.access( filePath ).then(
		() => true,
		() => false
	);
}

// Waits while another process downloads `zipPath`. Resolves to whether the zip is there.
async function waitForDownloadInProgress(
	zipPath: string,
	signal?: AbortSignal,
	onActivity?: () => void
): Promise< boolean > {
	const directory = path.dirname( zipPath );
	const partialPrefix = `${ path.basename( zipPath ) }${ PARTIAL_INFIX }`;
	while ( true ) {
		signal?.throwIfAborted();
		if ( await exists( zipPath ) ) {
			return true;
		}
		const names = await fs.promises.readdir( directory ).catch( (): string[] => [] );
		const partials = await Promise.all(
			names
				.filter( ( name ) => name.startsWith( partialPrefix ) )
				.map( ( name ) =>
					fs.promises.stat( path.join( directory, name ) ).catch( () => undefined )
				)
		);
		const isDownloading = partials.some(
			( stats ) => stats && Date.now() - stats.mtimeMs < STALLED_DOWNLOAD_MS
		);
		if ( ! isDownloading ) {
			// The other download may have finished between the two checks.
			return exists( zipPath );
		}
		onActivity?.();
		await new Promise( ( resolve ) => setTimeout( resolve, DOWNLOAD_POLL_MS ) );
	}
}

// `<slug>.latest-stable.zip` redirects to the zip of the current release, such as
// `gutenberg.24.5.0.zip`, so the file name says whether the cached zip is still the latest.
async function resolveLatestZipUrl( latestUrl: string, signal?: AbortSignal ): Promise< string > {
	const response = await fetchWithRetry(
		`HEAD ${ latestUrl }`,
		( attemptSignal ) =>
			fetch( latestUrl, { method: 'HEAD', redirect: 'manual', signal: attemptSignal } ),
		signal
	);
	if ( response.status === 404 ) {
		throw new WpOrgPackageNotFoundError( `Not found on WordPress.org: ${ latestUrl }` );
	}
	const location = response.headers.get( 'location' );
	if ( response.status >= 300 && response.status < 400 && location ) {
		return new URL( location, latestUrl ).href;
	}
	if ( response.ok ) {
		return latestUrl;
	}
	throw new Error( `Request failed with status code: ${ response.status }` );
}

async function getZipFingerprint( zipUrl: string, signal?: AbortSignal ): Promise< string > {
	const response = await fetchWithRetry(
		`HEAD ${ zipUrl }`,
		( attemptSignal ) => fetch( zipUrl, { method: 'HEAD', signal: attemptSignal } ),
		signal
	);
	if ( response.status === 404 ) {
		throw new WpOrgPackageNotFoundError( `Not found on WordPress.org: ${ zipUrl }` );
	}
	if ( ! response.ok ) {
		throw new Error( `Request failed with status code: ${ response.status }` );
	}
	const validators = [ 'etag', 'last-modified', 'content-length' ]
		.map( ( header ) => response.headers.get( header ) )
		.filter( Boolean );
	// Without anything to compare, every check counts as a new release.
	const source = validators.length > 0 ? validators.join( '|' ) : crypto.randomUUID();
	return crypto.createHash( 'sha256' ).update( source ).digest( 'hex' ).slice( 0, 12 );
}

/**
 * Returns the zip of the latest release of a WordPress.org plugin or theme, downloading it only
 * when the cache doesn't hold that release yet. Without a connection it returns the release the
 * cache holds, when it has one.
 */
export async function getWpOrgPackageZip(
	kind: WpOrgPackageKind,
	slug: string,
	{
		signal,
		onActivity,
		cacheDirectory = getWpOrgPackagesPath(),
		baseUrl = 'https://downloads.wordpress.org',
	}: WpOrgPackageOptions = {}
): Promise< string > {
	if ( ! WPORG_SLUG_PATTERN.test( slug ) ) {
		throw new Error( `Invalid WordPress.org ${ kind } slug: ${ slug }` );
	}
	const directory = getPackageDirectory( cacheDirectory, kind, slug );
	const cached = await findCachedZip( directory );
	if ( cached && Date.now() - cached.checkedAt < FRESH_FOR_MS ) {
		return cached.path;
	}

	let zipUrl: string;
	try {
		zipUrl = await resolveLatestZipUrl(
			`${ baseUrl }/${ kind }/${ slug }.latest-stable.zip`,
			signal
		);
	} catch ( error ) {
		if ( cached && ! ( error instanceof WpOrgPackageNotFoundError ) && ! signal?.aborted ) {
			return cached.path;
		}
		throw error;
	}

	let zipName = path.basename( new URL( zipUrl ).pathname );
	if ( zipName === `${ slug }.zip` ) {
		// A plugin without tagged releases: its zip keeps one name, so the file's date and size
		// stand in for the version.
		try {
			zipName = `${ slug }.${ await getZipFingerprint( zipUrl, signal ) }.zip`;
		} catch ( error ) {
			if ( cached && ! ( error instanceof WpOrgPackageNotFoundError ) && ! signal?.aborted ) {
				return cached.path;
			}
			throw error;
		}
	}
	const zipPath = path.join( directory, zipName );
	if ( cached?.path === zipPath ) {
		const now = new Date();
		await fs.promises.utimes( zipPath, now, now ).catch( () => {} );
		return zipPath;
	}

	// Another site creation may be fetching this release already. Downloading it twice at once
	// would only make both slower.
	if ( ! ( await waitForDownloadInProgress( zipPath, signal, onActivity ) ) ) {
		// The zip only ever appears complete.
		const partialPath = `${ zipPath }${ PARTIAL_INFIX }${ process.pid }-${ crypto.randomUUID() }`;
		try {
			await downloadFile( zipUrl, partialPath, () => onActivity?.(), signal );
			await fs.promises.rename( partialPath, zipPath );
		} finally {
			await fs.promises.rm( partialPath, { force: true } );
		}
	}
	if ( cached ) {
		await fs.promises.rm( cached.path, { force: true } );
	}
	return zipPath;
}

/** Removes the zips no site creation has used for a month. Never throws. */
export async function pruneWpOrgPackages(
	cacheDirectory: string = getWpOrgPackagesPath()
): Promise< void > {
	const readdir = ( directory: string ) =>
		fs.promises.readdir( directory ).catch( (): string[] => [] );
	for ( const kind of await readdir( cacheDirectory ) ) {
		for ( const slug of await readdir( path.join( cacheDirectory, kind ) ) ) {
			const directory = path.join( cacheDirectory, kind, slug );
			for ( const name of await readdir( directory ) ) {
				const filePath = path.join( directory, name );
				const stats = await fs.promises.stat( filePath ).catch( () => undefined );
				if ( stats && Date.now() - stats.mtimeMs > UNUSED_AFTER_MS ) {
					await fs.promises.rm( filePath, { force: true } ).catch( () => {} );
				}
			}
			await fs.promises.rmdir( directory ).catch( () => {} );
		}
	}
}

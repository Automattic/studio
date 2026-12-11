import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { getPhpReadablePath, toPhpIniPath } from './native-php/config';

const E_ALL = 32767;

/**
 * PHP ini policy for WP-CLI invocations.
 *
 * `display_errors=stderr` keeps PHP notices from plugins and themes off stdout, which callers
 * parse (`--format=json`), while leaving them visible. `log_errors=0` stops PHP from writing a
 * second copy to stderr. `memory_limit=-1` keeps the unlimited memory WP-CLI set for itself
 * before 3.0: the php.ini limit is for site requests, and large imports and exports exceed it.
 *
 * Apply this per WP-CLI invocation only: the site server serves HTTP requests, and this
 * policy has no business changing those.
 */
const WP_CLI_PHP_INI_ENTRIES = {
	error_reporting: String( E_ALL ),
	display_errors: 'stderr',
	log_errors: 0,
	memory_limit: -1,
} as const;

function getOpcacheRoot(): string {
	return path.join( getConfigDirectory(), 'opcache' );
}

// One site's directory under one CLI version's, so deleting a site can remove it. Undefined
// for an ID that isn't a single path segment.
function getSiteOpcacheDirectory( root: string, siteId: string ): string | undefined {
	if ( ! siteId || siteId !== path.basename( siteId ) || siteId === '.' || siteId === '..' ) {
		return undefined;
	}
	return path.join( root, siteId );
}

// The check PHP makes of opcache.file_cache before it accepts it.
function isWritableDirectory( directory: string ): boolean {
	try {
		fs.accessSync( directory, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK );
		return fs.statSync( directory ).isDirectory();
	} catch {
		return false;
	}
}

const UNUSED_VERSION_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function removeUnusedOlderVersions( root: string, version: string, now: number ): void {
	for ( const entry of fs.readdirSync( root ) ) {
		if ( ! semver.valid( entry ) || ! semver.lt( entry, version ) ) {
			continue;
		}
		const entryPath = path.join( root, entry );
		try {
			if ( now - fs.statSync( entryPath ).mtimeMs > UNUSED_VERSION_AGE_MS ) {
				fs.rmSync( entryPath, { recursive: true, force: true } );
			}
		} catch {
			// Another call may be removing it too.
		}
	}
}

/**
 * Lets one-shot WP-CLI processes reuse the code PHP compiled in earlier calls. This is PHP's
 * own opcache, kept in files and checked against each script's timestamp, not a cache of
 * application data. `file_cache_only` keeps these processes off the shared memory segment
 * that site server workers use (on Windows, a segment shared by cache_id), so they never
 * attach to one. Site server workers don't get this: see `getOpcacheArgs` in native-php/config.
 *
 * Each site gets its own directory, which `site delete` removes: sites share no scripts,
 * since each has its own copy of WordPress. PHP keeps each build's files apart by its system
 * id. Each call marks its CLI version's directory as in use, and an older version's directory
 * goes once no call has used it for a week. A directory still in use stays: a Studio app and a
 * terminal CLI of different versions can run side by side, and PHP refuses to start if its
 * directory disappears between this check and its startup.
 */
export function getWpCliOpcacheArgs( siteId: string ): string[] {
	const version = typeof __STUDIO_CLI_VERSION__ === 'string' ? __STUDIO_CLI_VERSION__ : 'dev';
	const root = getOpcacheRoot();
	const versionDirectory = path.join( root, version );
	const directory = getSiteOpcacheDirectory( versionDirectory, siteId );
	if ( ! directory ) {
		return [];
	}
	try {
		fs.mkdirSync( directory, { recursive: true } );
		const now = new Date();
		fs.utimesSync( versionDirectory, now, now );
		if ( semver.valid( version ) ) {
			removeUnusedOlderVersions( root, version, now.getTime() );
		}
	} catch {
		// Without the directory, the checks below run WP-CLI without the cache.
	}
	// PHP refuses to start with file_cache_only and a directory it can't read and write.
	const phpDirectory = isWritableDirectory( directory )
		? getPhpReadablePath( directory )
		: undefined;
	if ( ! phpDirectory ) {
		return [];
	}
	return [
		'-d',
		'opcache.enable_cli=1',
		'-d',
		`opcache.file_cache="${ toPhpIniPath( phpDirectory ) }"`,
		'-d',
		'opcache.file_cache_only=1',
		'-d',
		'opcache.validate_timestamps=1',
	];
}

// Removes a deleted site's compiled code from every CLI version's cache.
export function deleteSiteOpcache( siteId: string ): void {
	const root = getOpcacheRoot();
	if ( ! fs.existsSync( root ) ) {
		return;
	}
	for ( const version of fs.readdirSync( root ) ) {
		const directory = getSiteOpcacheDirectory( path.join( root, version ), siteId );
		if ( directory ) {
			fs.rmSync( directory, { recursive: true, force: true } );
		}
	}
}

export function getWpCliPhpIniArgs(): string[] {
	return Object.entries( WP_CLI_PHP_INI_ENTRIES ).flatMap( ( [ key, value ] ) => [
		'-d',
		`${ key }=${ value }`,
	] );
}

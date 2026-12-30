import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { confineToRoot, recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { getServerFilesPath } from '@studio/common/lib/well-known-paths';
import { RecommendedPHPVersion } from '@studio/common/types/php-versions';
import { getWordPressVersionPath } from 'cli/lib/dependency-management/paths';
import { updateServerFiles } from 'cli/lib/dependency-management/setup';
import { getWordPressVersionFromInstallation } from 'cli/lib/dependency-management/wordpress';
import { scanWordPressFiles } from 'cli/lib/native-php/antivirus-scan';

/**
 * A copy of the latest WordPress, prepared in the background for the next new site on Windows.
 *
 * Most of creating a site there is waiting for Microsoft Defender to scan WordPress's files. A file
 * keeps its scan when its folder is renamed, so a site that takes over a copy made and scanned
 * earlier skips the wait.
 *
 * The spare is at `<version>/`, and only ever appears there complete. A new site doesn't wait for
 * one that is being prepared: it stops the preparation, which leaves what it copied so far at
 * `<version>.unfinished/`, and copies the rest itself.
 */
const isSupported = () => process.platform === 'win32';
const getSpareRoot = () => path.join( getServerFilesPath(), 'spare-wordpress' );
const getLockPath = () => path.join( getServerFilesPath(), 'spare-wordpress.lock' );

// Written by a site being created or started to stop the preparation. One left by a process that
// died expires.
const getStopRequestPath = () => path.join( getServerFilesPath(), 'spare-wordpress.stop' );

// A preparation stops within a second, unless it is downloading a WordPress update, which the new
// site needs too.
const STOP_WAIT_TIME = 30_000;
const STOP_CHECK_INTERVAL = 100;

const RENAME_ATTEMPTS = 5;

const getLatestVersion = () =>
	getWordPressVersionFromInstallation( getWordPressVersionPath( 'latest' ) );

// Windows refuses to rename a folder while any program, such as the search indexer, has a file in
// it open.
async function renameFolder( from: string, to: string ): Promise< void > {
	for ( let attempt = 1; ; attempt++ ) {
		try {
			await fs.promises.rename( from, to );
			return;
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' || attempt === RENAME_ATTEMPTS ) {
				throw error;
			}
			await new Promise( ( resolve ) => setTimeout( resolve, attempt * 100 ) );
		}
	}
}

function isStopRequested(): boolean {
	try {
		return fs.statSync( getStopRequestPath() ).mtimeMs > Date.now() - STOP_WAIT_TIME;
	} catch {
		return false;
	}
}

/**
 * Makes sure a scanned spare of the latest WordPress is ready. An existing one is scanned again,
 * which is quick unless the computer restarted: Defender forgets its scans then.
 */
export async function prepareSpareWordPress(): Promise< void > {
	if ( ! isSupported() || isStopRequested() ) {
		return;
	}
	await fs.promises.mkdir( getSpareRoot(), { recursive: true } );
	try {
		await lockFileAsync( getLockPath(), { wait: 0 } );
	} catch {
		// Another process is preparing it, or creating a site.
		return;
	}

	const stop = new AbortController();
	const stopCheck = setInterval( () => {
		if ( isStopRequested() ) {
			stop.abort();
		}
	}, STOP_CHECK_INTERVAL );
	try {
		await updateServerFiles();
		const version = await getLatestVersion();
		if ( ! version ) {
			return;
		}
		// Spares of older versions, and what an interrupted preparation left.
		for ( const name of await fs.promises.readdir( getSpareRoot() ) ) {
			if ( name !== version ) {
				await fs.promises.rm( path.join( getSpareRoot(), name ), { recursive: true, force: true } );
			}
		}

		const spare = path.join( getSpareRoot(), version );
		if ( fs.existsSync( spare ) ) {
			await scanWordPressFiles( spare, RecommendedPHPVersion, stop.signal );
			return;
		}
		const partial = `${ spare }.partial`;
		try {
			// One file at a time, to stay out of the way. Unlike `recursiveCopyDirectory`, fails when a
			// file goes missing during the copy.
			await fs.promises.cp( getWordPressVersionPath( 'latest' ), partial, {
				recursive: true,
				preserveTimestamps: true,
				filter: () => {
					stop.signal.throwIfAborted();
					return true;
				},
			} );
		} catch ( error ) {
			if ( stop.signal.aborted && fs.existsSync( partial ) ) {
				await renameFolder( partial, `${ spare }.unfinished` );
				return;
			}
			throw error;
		}
		await scanWordPressFiles( partial, RecommendedPHPVersion, stop.signal );
		await renameFolder( partial, spare );
	} finally {
		clearInterval( stopCheck );
		await unlockFileAsync( getLockPath() );
	}
}

/**
 * Stops the preparation of a spare while a site starts: after the computer restarts, both wait for
 * Defender to scan their files, and the start takes about twice as long. Returns a function that
 * allows preparing again, which the desktop app does once the site runs.
 */
export async function stopPreparingWhileSiteStarts(): Promise< () => Promise< void > > {
	if ( ! isSupported() ) {
		return async () => {};
	}
	try {
		await fs.promises.mkdir( getServerFilesPath(), { recursive: true } );
		await fs.promises.writeFile( getStopRequestPath(), '' );
	} catch {
		// The site starts either way.
	}
	return () => fs.promises.rm( getStopRequestPath(), { force: true } ).catch( () => {} );
}

/**
 * Runs `updateServerFiles` for a new site. Stops the preparation of a spare first, so that the
 * update can't change WordPress while it is copied, and `takeSpareWordPress` finds what it copied.
 */
export async function stopPreparingAndUpdateServerFiles(): Promise< boolean > {
	if ( ! isSupported() ) {
		return updateServerFiles();
	}
	try {
		await fs.promises.mkdir( getServerFilesPath(), { recursive: true } );
		await fs.promises.writeFile( getStopRequestPath(), '' );
		await lockFileAsync( getLockPath(), { wait: STOP_WAIT_TIME } );
	} catch {
		return updateServerFiles();
	}
	try {
		await fs.promises.rm( getStopRequestPath(), { force: true } );
		return await updateServerFiles();
	} finally {
		await unlockFileAsync( getLockPath() );
	}
}

/**
 * Turns the spare into the site at `sitePath`, an empty folder. Returns false when there is no
 * spare to use, and the site needs its own copy.
 */
export async function takeSpareWordPress( sitePath: string ): Promise< boolean > {
	// A renamed folder keeps the permissions of where it was. Those are the same anywhere in the
	// user's own folder, but not outside it.
	if ( ! isSupported() || ! confineToRoot( os.homedir(), sitePath ) ) {
		return false;
	}
	const version = await getLatestVersion();
	if ( ! version ) {
		return false;
	}
	const spare = path.join( getSpareRoot(), version );
	const unfinished = `${ spare }.unfinished`;
	const source = [ spare, unfinished ].find( ( folder ) => fs.existsSync( folder ) );
	if ( ! source ) {
		return false;
	}
	try {
		await fs.promises.rmdir( sitePath );
		await renameFolder( source, sitePath );
	} catch {
		return false;
	}
	if ( source === unfinished ) {
		await recursiveCopyDirectory( getWordPressVersionPath( 'latest' ), sitePath, {
			skipCopied: true,
		} );
	}
	return true;
}

import fs from 'fs';
import path from 'path';
import { LoggerError } from 'cli/logger';
import type { PullSession } from 'cli/lib/pull/pull-session';

/**
 * A pulled site keeps a real `wp-content` directory. Reprint expects its own layout, with the
 * site's `wp-content` a link into `raw/`, so the directory moves into `raw/` and is linked back
 * while Reprint commands run (the "link state"), and moves back afterwards (the "real state").
 */

/** Where Reprint's layout keeps the site's wp-content. */
export function rawWpContentDirectory( session: PullSession, contentDir: string | null ): string {
	return contentDir
		? path.join( session.rawDirectory, ...contentDir.split( '/' ).filter( Boolean ) )
		: path.join( session.rawDirectory, 'wp-content' );
}

function siteWpContent( session: PullSession ): string {
	return path.join( session.sitePath, 'wp-content' );
}

function isInside( child: string, parent: string ): boolean {
	const relative = path.relative( parent, child );
	return relative === '' || ( ! relative.startsWith( '..' ) && ! path.isAbsolute( relative ) );
}

function move( from: string, to: string ): void {
	fs.mkdirSync( path.dirname( to ), { recursive: true } );
	try {
		fs.renameSync( from, to );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'EXDEV' ) {
			throw new LoggerError(
				`The site's wp-content (${ from }) and the pull folder (${ to }) are on different disks. ` +
					'Pulling needs them on the same disk.'
			);
		}
		throw error;
	}
}

/** Whether the site's wp-content is a link into this site's `raw/`. */
function linksIntoRaw( session: PullSession ): boolean {
	const link = siteWpContent( session );
	const stat = fs.lstatSync( link, { throwIfNoEntry: false } );
	if ( ! stat?.isSymbolicLink() ) {
		return false;
	}
	const target = path.resolve( path.dirname( link ), fs.readlinkSync( link ) );
	return isInside( target, session.rawDirectory );
}

/**
 * Moves the site's real wp-content into `raw/` and links it back, so Reprint finds its layout.
 * Links made absolute by `toRealState` are left as they are.
 */
export function toLinkState( session: PullSession, contentDir: string | null ): void {
	const link = siteWpContent( session );
	const rawDirectory = rawWpContentDirectory( session, contentDir );
	const stat = fs.lstatSync( link, { throwIfNoEntry: false } );
	if ( stat?.isSymbolicLink() ) {
		return;
	}
	if ( stat?.isDirectory() ) {
		if ( fs.existsSync( rawDirectory ) ) {
			if ( fs.readdirSync( rawDirectory ).length > 0 ) {
				throw new LoggerError(
					`Both ${ link } and ${ rawDirectory } exist. Move one of them away and pull again.`
				);
			}
			fs.rmdirSync( rawDirectory );
		}
		move( link, rawDirectory );
	} else if ( ! fs.existsSync( rawDirectory ) ) {
		return;
	}
	fs.symlinkSync( path.relative( session.sitePath, rawDirectory ), link );
}

/**
 * Moves wp-content back out of `raw/` into the site, replacing the link. Also finishes a swap that
 * stopped between moving the directory and creating or removing the link. Returns whether it moved
 * anything.
 */
export function toRealState( session: PullSession, contentDir: string | null ): boolean {
	const link = siteWpContent( session );
	const rawDirectory = rawWpContentDirectory( session, contentDir );
	const stat = fs.lstatSync( link, { throwIfNoEntry: false } );
	if ( stat?.isSymbolicLink() ) {
		if ( ! linksIntoRaw( session ) ) {
			return false;
		}
		fs.unlinkSync( link );
	} else if ( stat ) {
		return false;
	}
	if ( ! fs.existsSync( rawDirectory ) ) {
		return false;
	}
	move( rawDirectory, link );
	absolutizeLinksIntoRaw( link, rawDirectory, session.rawDirectory );
	return true;
}

/**
 * Links Reprint wrote inside wp-content, such as WordPress.com's managed plugins
 * (`plugins/akismet -> ../../../wordpress/plugins/akismet/latest`), are relative to the folder's
 * place in `raw/`. Once it has moved out, those that pointed into `raw/` point at absolute paths
 * there instead.
 */
function absolutizeLinksIntoRaw(
	directory: string,
	formerDirectory: string,
	rawRoot: string,
	depth = 0
): void {
	if ( depth > 3 ) {
		return;
	}
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync( directory, { withFileTypes: true } );
	} catch {
		return;
	}
	for ( const entry of entries ) {
		const entryPath = path.join( directory, entry.name );
		const formerPath = path.join( formerDirectory, entry.name );
		if ( entry.isSymbolicLink() ) {
			const value = fs.readlinkSync( entryPath );
			if ( path.isAbsolute( value ) ) {
				continue;
			}
			const formerTarget = path.resolve( path.dirname( formerPath ), value );
			if ( isInside( formerTarget, rawRoot ) && ! fs.existsSync( entryPath ) ) {
				fs.unlinkSync( entryPath );
				fs.symlinkSync( formerTarget, entryPath );
			}
		} else if ( entry.isDirectory() && entry.name !== 'uploads' ) {
			absolutizeLinksIntoRaw( entryPath, formerPath, rawRoot, depth + 1 );
		}
	}
}

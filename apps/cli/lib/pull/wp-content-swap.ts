import fs from 'fs';
import path from 'path';
import { LoggerError } from 'cli/logger';
import type { PullSession } from 'cli/lib/pull/pull-session';

/**
 * A pulled site keeps a real `wp-content` directory. Reprint expects its own layout, with the
 * site's `wp-content` a link into `raw/`, so the directory moves into `raw/` and is linked back
 * while Reprint commands run (the "link state"), and moves back afterwards (the "real state").
 */

/**
 * How the site's wp-content links into `raw/`: as flat-docroot links it. Windows gets a junction,
 * which needs no symlink privilege and always holds an absolute target.
 */
export function wpContentLink(
	sitePath: string,
	rawDirectory: string,
	platform: NodeJS.Platform = process.platform
): { target: string; type?: 'junction' } {
	return platform === 'win32'
		? { target: path.win32.resolve( rawDirectory ), type: 'junction' }
		: { target: path.posix.relative( sitePath, rawDirectory ) };
}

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
 * Links `toRealState` made absolute get back the values Reprint wrote, so the tree in `raw/`
 * matches what Reprint recorded.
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
	const { target, type } = wpContentLink( session.sitePath, rawDirectory );
	fs.symlinkSync( target, link, type );
	restoreRewrittenLinks( session, rawDirectory );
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
	absolutizeLinksIntoRaw( session, link, rawDirectory );
	return true;
}

/** Links `toRealState` made absolute, by path inside wp-content, with the values Reprint wrote. */
type RewrittenLinks = Record< string, { original: string; absolute: string } >;

function rewrittenLinksPath( session: PullSession ): string {
	return path.join( session.stateDirectory, 'wp-content-links.json' );
}

function readRewrittenLinks( session: PullSession ): RewrittenLinks {
	try {
		return JSON.parse( fs.readFileSync( rewrittenLinksPath( session ), 'utf8' ) );
	} catch {
		return {};
	}
}

/**
 * Gives the links `toRealState` made absolute the values Reprint wrote. Only recorded links whose
 * value is still the one written change: other absolute links, such as the full Windows paths and
 * junctions Reprint writes on Windows, are Reprint's own values.
 */
function restoreRewrittenLinks( session: PullSession, rawDirectory: string ): void {
	const rewritten = readRewrittenLinks( session );
	for ( const [ relativePath, { original, absolute } ] of Object.entries( rewritten ) ) {
		const linkPath = path.join( rawDirectory, relativePath );
		const stat = fs.lstatSync( linkPath, { throwIfNoEntry: false } );
		if ( stat?.isSymbolicLink() && fs.readlinkSync( linkPath ) === absolute ) {
			fs.unlinkSync( linkPath );
			fs.symlinkSync( original, linkPath );
		}
	}
	fs.rmSync( rewrittenLinksPath( session ), { force: true } );
}

/** Calls `visit` for each link in wp-content, down to plugin and theme folders' children. */
function walkLinks(
	directory: string,
	relativeDirectory: string,
	visit: ( linkPath: string, relativePath: string, value: string ) => void,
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
		const relativePath = path.posix.join( relativeDirectory, entry.name );
		if ( entry.isSymbolicLink() ) {
			visit( entryPath, relativePath, fs.readlinkSync( entryPath ) );
		} else if ( entry.isDirectory() && entry.name !== 'uploads' ) {
			walkLinks( entryPath, relativePath, visit, depth + 1 );
		}
	}
}

/**
 * Links Reprint wrote inside wp-content, such as WordPress.com's managed plugins
 * (`plugins/akismet -> ../../../wordpress/plugins/akismet/latest`), are relative to the folder's
 * place in `raw/`. Once it has moved out, those that pointed into `raw/` point at absolute paths
 * there instead. The values Reprint wrote are recorded first, so `toLinkState` can restore them
 * even after a move that stopped partway. On Windows Reprint writes full paths and junctions, so
 * there is nothing to rewrite.
 */
function absolutizeLinksIntoRaw(
	session: PullSession,
	directory: string,
	formerDirectory: string
): void {
	// Keeps the records of a move back that stopped before `toLinkState` restored them.
	const recorded = readRewrittenLinks( session );
	const rewritten: RewrittenLinks = {};
	walkLinks( directory, '', ( linkPath, relativePath, value ) => {
		if ( path.isAbsolute( value ) ) {
			return;
		}
		const absolute = path.resolve(
			path.dirname( path.join( formerDirectory, relativePath ) ),
			value
		);
		if ( isInside( absolute, session.rawDirectory ) && ! fs.existsSync( linkPath ) ) {
			rewritten[ relativePath ] = { original: value, absolute };
		}
	} );
	if ( Object.keys( rewritten ).length === 0 ) {
		return;
	}
	fs.mkdirSync( session.stateDirectory, { recursive: true } );
	fs.writeFileSync(
		rewrittenLinksPath( session ),
		JSON.stringify( { ...recorded, ...rewritten }, null, 2 ) + '\n'
	);
	for ( const [ relativePath, { absolute } ] of Object.entries( rewritten ) ) {
		const linkPath = path.join( directory, relativePath );
		fs.unlinkSync( linkPath );
		fs.symlinkSync( absolute, linkPath );
	}
}

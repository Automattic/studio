import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { PullSession } from 'cli/lib/pull/pull-session';

/**
 * A pulled site's wp-content is always a real directory, never a link, and Reprint's folder `raw/`
 * holds no copy of it between pulls. While Reprint runs, it works on the site's own wp-content:
 *
 * 1. `cloneSiteWpContent` copies the site's wp-content next to itself.
 * 2. `handWpContentToReprint` moves the site's wp-content into `raw/`, where Reprint expects it,
 *    and renames the copy into its place. The site serves the copy while Reprint runs.
 * 3. `takeWpContentFromReprint` and `replaceSiteWpContent` move Reprint's wp-content back,
 *    replacing the copy. Changes the site made to its copy during the pull are lost.
 *
 * Reprint treats every file whose inode change time (ctime) differs from its last pull as changed
 * locally and downloads it again. No copy keeps a ctime, but a move keeps the ctimes of everything
 * inside the moved directory, so Reprint sees only real changes.
 *
 * Moves need the site and `raw/` on the same filesystem. Where they aren't, wp-content is copied
 * instead, and a mirror pull downloads all of it again. Copies clone files where the filesystem
 * can (APFS, btrfs, XFS), so they take little time or space there.
 *
 * An interrupted pull leaves either the site's wp-content in place, or Reprint's in `raw/` and a
 * copy in the site: `repairWpContent` brings it back to one of those two states.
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

/** The copy the site serves while Reprint has its wp-content, complete, before its rename. */
function cloneDirectory( session: PullSession ): string {
	return path.join( session.sitePath, '.wp-content-copy' );
}

/** Reprint's wp-content, complete, waiting to replace the site's. */
function incomingDirectory( session: PullSession ): string {
	return path.join( session.sitePath, '.wp-content-incoming' );
}

/** The site's previous wp-content between the two renames that replace it. */
function outgoingDirectory( session: PullSession ): string {
	return path.join( session.sitePath, '.wp-content-outgoing' );
}

/** A copy being made into `raw/` because the site is on another filesystem. */
function rawPartialDirectory( session: PullSession ): string {
	return path.join( session.technicalSiteDirectory, 'wp-content.partial' );
}

function partial( directory: string ): string {
	return `${ directory }.partial`;
}

function exists( entry: string ): boolean {
	return fs.lstatSync( entry, { throwIfNoEntry: false } ) !== undefined;
}

function isRealDirectory( entry: string ): boolean {
	return !! fs.lstatSync( entry, { throwIfNoEntry: false } )?.isDirectory();
}

function removeTree( entry: string ): void {
	fs.rmSync( entry, { recursive: true, force: true } );
}

/**
 * How a directory tree is copied. macOS's `cp -c` clones each file with clonefile(2) on APFS and
 * copies it elsewhere; Node's copy flag for cloning does nothing on macOS. Elsewhere Node asks for
 * a clone (a reflink on btrfs and XFS) and copies when the filesystem can't.
 */
export function copyMethod( platform: NodeJS.Platform = process.platform ): 'cp-clone' | 'node' {
	return platform === 'darwin' ? 'cp-clone' : 'node';
}

/**
 * Copies `source` to `destination`, which must not exist. Links are copied as links with their
 * values unchanged; modification times are kept.
 */
export function copyTree(
	source: string,
	destination: string,
	platform: NodeJS.Platform = process.platform
): void {
	fs.mkdirSync( path.dirname( destination ), { recursive: true } );
	if ( copyMethod( platform ) === 'cp-clone' ) {
		execFileSync( 'cp', [ '-c', '-pR', source, destination ], { stdio: 'pipe' } );
		return;
	}
	copyTreeWithNode( source, destination, platform );
}

function copyTreeWithNode( source: string, destination: string, platform: NodeJS.Platform ) {
	const stat = fs.lstatSync( source );
	if ( stat.isSymbolicLink() ) {
		copyLink( source, destination, platform );
	} else if ( stat.isDirectory() ) {
		fs.mkdirSync( destination );
		for ( const entry of fs.readdirSync( source ) ) {
			copyTreeWithNode( path.join( source, entry ), path.join( destination, entry ), platform );
		}
		fs.utimesSync( destination, stat.atime, stat.mtime );
	} else {
		fs.copyFileSync( source, destination, fs.constants.COPYFILE_FICLONE );
		fs.utimesSync( destination, stat.atime, stat.mtime );
	}
}

/** Copies `source` to `destination` under a temporary name, so `destination` is always complete. */
function copyTreeComplete(
	source: string,
	destination: string,
	temporary = partial( destination )
): void {
	removeTree( temporary );
	copyTree( source, temporary );
	fs.mkdirSync( path.dirname( destination ), { recursive: true } );
	fs.renameSync( temporary, destination );
}

/**
 * The type a copied link is created with. On Windows a link to a directory becomes a junction,
 * which needs no symlink privilege: Reprint writes those there, always with absolute targets.
 */
export function linkType(
	value: string,
	targetIsDirectory: boolean,
	platform: NodeJS.Platform = process.platform
): 'junction' | 'dir' | 'file' | undefined {
	if ( platform !== 'win32' ) {
		return undefined;
	}
	if ( ! targetIsDirectory ) {
		return 'file';
	}
	return path.win32.isAbsolute( value ) ? 'junction' : 'dir';
}

function copyLink( source: string, destination: string, platform: NodeJS.Platform ) {
	const value = fs.readlinkSync( source );
	let targetIsDirectory = false;
	try {
		targetIsDirectory = fs.statSync( source ).isDirectory();
	} catch {
		// A dangling link is copied as it is.
	}
	fs.symlinkSync( value, destination, linkType( value, targetIsDirectory, platform ) );
}

function isInside( child: string, parent: string ): boolean {
	const relative = path.relative( parent, child );
	return relative === '' || ( ! relative.startsWith( '..' ) && ! path.isAbsolute( relative ) );
}

/**
 * Renames `source` to `destination`, or, across filesystems, copies it there under a temporary
 * name and deletes it. Returns whether it was copied.
 */
function moveTree( source: string, destination: string, temporary?: string ): boolean {
	fs.mkdirSync( path.dirname( destination ), { recursive: true } );
	try {
		fs.renameSync( source, destination );
		return false;
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'EXDEV' ) {
			throw error;
		}
	}
	copyTreeComplete( source, destination, temporary );
	removeTree( source );
	return true;
}

/**
 * Copies the site's wp-content next to itself, for the site to serve while Reprint has the
 * original. Returns whether `handWpContentToReprint` should run: not when the site has no real
 * wp-content (a site pulled before wp-content stayed real links it into `raw/`), nor when Reprint
 * still has its own from a pull that stopped, which stays Reprint's (see `repairWpContent`).
 */
export function cloneSiteWpContent( session: PullSession, contentDir: string | null ): boolean {
	const current = siteWpContent( session );
	if ( exists( rawWpContentDirectory( session, contentDir ) ) || ! isRealDirectory( current ) ) {
		return false;
	}
	copyTreeComplete( current, cloneDirectory( session ) );
	return true;
}

/**
 * Moves the site's wp-content into `raw/` and the copy `cloneSiteWpContent` made into its place.
 * The site has no wp-content only between those two renames. Returns 'copied' when the site is on
 * another filesystem than `raw/`: the site keeps its wp-content and Reprint gets a copy.
 */
export function handWpContentToReprint(
	session: PullSession,
	contentDir: string | null
): 'moved' | 'copied' {
	const current = siteWpContent( session );
	const clone = cloneDirectory( session );
	const rawDirectory = rawWpContentDirectory( session, contentDir );
	fs.mkdirSync( path.dirname( rawDirectory ), { recursive: true } );
	let copied = false;
	try {
		fs.renameSync( current, rawDirectory );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'EXDEV' ) {
			throw error;
		}
		// The site keeps the original, which needs no rename; Reprint's copy gets new ctimes.
		copyTreeComplete( current, rawDirectory, rawPartialDirectory( session ) );
		removeTree( clone );
		copied = true;
	}
	if ( ! copied ) {
		fs.renameSync( clone, current );
	}
	restoreRewrittenLinks( session, rawDirectory );
	return copied ? 'copied' : 'moved';
}

/**
 * Moves Reprint's wp-content next to the site's, ready for `replaceSiteWpContent`. Links that only
 * resolve from `raw/` become absolute first. Returns false, moving nothing, when Reprint has no
 * wp-content: the site keeps its own.
 */
export function takeWpContentFromReprint(
	session: PullSession,
	contentDir: string | null
): boolean {
	const rawDirectory = rawWpContentDirectory( session, contentDir );
	const incoming = incomingDirectory( session );
	removeTree( partial( incoming ) );
	removeTree( incoming );
	if ( ! exists( rawDirectory ) ) {
		return false;
	}
	absolutizeLinksIntoRaw( session, rawDirectory );
	moveTree( rawDirectory, incoming );
	return true;
}

/**
 * Replaces the site's wp-content with the one `takeWpContentFromReprint` moved next to it, with
 * two renames in the same directory, so `repairWpContent` can always restore a complete one.
 */
export function replaceSiteWpContent( session: PullSession ): void {
	const current = siteWpContent( session );
	const outgoing = outgoingDirectory( session );
	removeTree( outgoing );
	if ( exists( current ) ) {
		fs.renameSync( current, outgoing );
	}
	fs.renameSync( incomingDirectory( session ), current );
	removeTree( outgoing );
}

/**
 * Deletes Reprint's wp-content, but only while the site has a real wp-content of its own:
 * otherwise, as for a site pulled before wp-content stayed real, Reprint's is the only one.
 */
export function discardRawWpContent( session: PullSession, contentDir: string | null ): void {
	if ( isRealDirectory( siteWpContent( session ) ) ) {
		removeTree( rawWpContentDirectory( session, contentDir ) );
	}
}

/**
 * Brings what an interrupted pull left back to one of two states: the site's wp-content in place
 * and none in `raw/`, or Reprint's in `raw/` and a copy in the site. Returns whether the site had
 * lost its wp-content.
 *
 * Reprint's wp-content wins: it holds what Reprint recorded and pulled, so the next pull continues
 * from it and then replaces the site's copy, losing changes made to that copy since. One found
 * next to the site goes back to `raw/`. Anything still under a `.partial` name is incomplete and
 * deleted. A complete copy, or the wp-content being replaced, only fills in for a missing site
 * wp-content, and is deleted otherwise.
 */
export function repairWpContent( session: PullSession, contentDir: string | null ): boolean {
	const current = siteWpContent( session );
	const rawDirectory = rawWpContentDirectory( session, contentDir );
	const clone = cloneDirectory( session );
	const incoming = incomingDirectory( session );
	const outgoing = outgoingDirectory( session );
	for ( const incomplete of [
		partial( clone ),
		partial( incoming ),
		rawPartialDirectory( session ),
	] ) {
		removeTree( incomplete );
	}

	if ( exists( incoming ) ) {
		if ( exists( rawDirectory ) ) {
			// Copied across filesystems, stopped before Reprint's was deleted: the same content.
			removeTree( incoming );
		} else {
			moveTree( incoming, rawDirectory, rawPartialDirectory( session ) );
		}
	}

	let restored = false;
	if ( ! exists( current ) ) {
		const source = [ clone, outgoing ].find( exists );
		if ( source ) {
			fs.renameSync( source, current );
			restored = true;
		}
	}
	removeTree( clone );
	removeTree( outgoing );
	return restored;
}

/** Links made absolute in the site, by path inside wp-content, with the values Reprint wrote. */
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
 * Gives the links `absolutizeLinksIntoRaw` made absolute the values Reprint wrote, so its tree in
 * `raw/` matches what it recorded. Only recorded links whose value is still the one written change:
 * other absolute links, such as the full Windows paths and junctions Reprint writes on Windows, are
 * Reprint's own values. The record stays for the next pull.
 */
function restoreRewrittenLinks( session: PullSession, rawDirectory: string ): void {
	for ( const [ relativePath, { original, absolute } ] of Object.entries(
		readRewrittenLinks( session )
	) ) {
		const linkPath = path.join( rawDirectory, relativePath );
		const stat = fs.lstatSync( linkPath, { throwIfNoEntry: false } );
		if ( stat?.isSymbolicLink() && fs.readlinkSync( linkPath ) === absolute ) {
			fs.unlinkSync( linkPath );
			fs.symlinkSync( original, linkPath );
		}
	}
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
 * place in `raw/`. Before wp-content moves to the site, those that point into `raw/` outside
 * wp-content point at absolute paths there instead. The values Reprint wrote are recorded first,
 * so `restoreRewrittenLinks` can restore them. On Windows Reprint writes full paths and junctions,
 * so there is nothing to rewrite.
 */
function absolutizeLinksIntoRaw( session: PullSession, rawDirectory: string ): void {
	const recorded = readRewrittenLinks( session );
	const rewritten: RewrittenLinks = {};
	walkLinks( rawDirectory, '', ( linkPath, relativePath, value ) => {
		if ( path.isAbsolute( value ) ) {
			return;
		}
		const absolute = path.resolve( path.dirname( linkPath ), value );
		if ( isInside( absolute, session.rawDirectory ) && ! isInside( absolute, rawDirectory ) ) {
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
		const linkPath = path.join( rawDirectory, relativePath );
		fs.unlinkSync( linkPath );
		let targetIsDirectory = false;
		try {
			targetIsDirectory = fs.statSync( absolute ).isDirectory();
		} catch {
			// A link to something raw/ no longer has stays a link.
		}
		fs.symlinkSync( absolute, linkPath, linkType( absolute, targetIsDirectory ) );
	}
}

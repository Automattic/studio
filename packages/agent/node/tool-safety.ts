import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import type { StudioAgentHost } from './host';

const CORE_ROOT_FILE = /^(index|xmlrpc|wp-(?!config\b)[a-z-]+)\.php$/;

/**
 * Why a write to this file of a WordPress install, by its `/`-separated path
 * in the install, would be lost: it is WordPress core, which a WordPress update
 * replaces. Names where the change belongs.
 */
export function coreFileRefusal( relativePath: string ): string | undefined {
	return relativePath.startsWith( 'wp-includes/' ) ||
		relativePath.startsWith( 'wp-admin/' ) ||
		CORE_ROOT_FILE.test( relativePath )
		? `${ relativePath } is this Studio site's copy of WordPress core, which a WordPress update replaces. Read it as reference. Make the change in wp-content/ (a theme, child theme, or plugin).`
		: undefined;
}

/** The WordPress install a file is in, if any: the nearest folder with wp-includes/ and wp-content/. */
async function findWordPressRoot( filePath: string ): Promise< string | undefined > {
	for (
		let dir = path.dirname( filePath );
		dir !== path.dirname( dir );
		dir = path.dirname( dir )
	) {
		if (
			existsSync( path.join( dir, 'wp-includes' ) ) &&
			existsSync( path.join( dir, 'wp-content' ) )
		) {
			return dir;
		}
	}
	return undefined;
}

function stringParam( params: unknown, key: string ): string | undefined {
	const value = ( params as Record< string, unknown > | undefined )?.[ key ];
	return typeof value === 'string' ? value : undefined;
}

// The folders of Studio's settings directory the agent works in: payload files,
// the user's skills, their global instructions and the copies of a site's posts
// (post-copies.ts). The rest holds sign-ins and API keys.
const AGENT_SETTINGS_FOLDERS = new Set( [ 'tmp', 'skills', 'knowledge', 'workspace' ] );

const SETTINGS_REFUSAL =
	"Studio's settings folder holds the user's sign-ins and API keys, so Studio Code doesn't read or change it. Use Studio's tools for sites, previews and WordPress.com instead.";

// macOS and Windows file systems ignore case by default.
function foldCase( value: string ): string {
	return process.platform === 'linux' ? value : value.toLowerCase();
}

function isWithin( parent: string, child: string ): boolean {
	const relative = path.relative( foldCase( parent ), foldCase( child ) );
	return ! relative.startsWith( '..' ) && ! path.isAbsolute( relative );
}

// Where a path really points, through symlinks and Windows short names. A file
// not written yet resolves through the nearest folder that exists.
function realPath( file: string ): string {
	try {
		return realpathSync.native( file );
	} catch {
		const parent = path.dirname( file );
		return parent === file ? file : path.join( realPath( parent ), path.basename( file ) );
	}
}

function isSettingsPath( segments: string[] ): boolean {
	return (
		! AGENT_SETTINGS_FOLDERS.has( foldCase( segments[ 0 ] ?? '' ) ) || segments.includes( '..' )
	);
}

// `.studio` as a path segment: `~/.studio`, `$HOME/.studio/config.json`, `.studio/shared.json`.
const SETTINGS_IN_COMMAND = /(?:^|[\s'"`=:/\\])\.studio(?![\w.-])([^\s'"`;|&()<>]*)/gi;

// A search command (find, grep -r, rg) of the disk or the home folder: the folder it names, if any.
const SEARCH_COMMAND = /^\s*(?:sudo\s+)?(?:find|rg|grep\s+(?:-\S+\s+)*-\w*[rR]\w*)\b/;
const TOP_FOLDER = /^["']?(\/|~\/?|\$HOME\/?|\$\{HOME\}\/?)["']?$/;
function searchedTop( command: string ): string | undefined {
	for ( const part of command.split( /&&|\|\||[;|\n]/ ) ) {
		if ( SEARCH_COMMAND.test( part ) ) {
			const top = part
				.trim()
				.split( /\s+/ )
				.find( ( word ) => TOP_FOLDER.test( word ) );
			if ( top ) {
				return top.replace( /["']/g, '' );
			}
		}
	}
	return undefined;
}

// A browser the command drives itself, by installing Playwright or Puppeteer or
// loading the copy inside the Studio app.
const BROWSER_SCRIPT = /\b(?:playwright|puppeteer)\b/i;

/**
 * Keeps the agent's file tools out of Studio's settings folder, where the
 * WordPress.com token and provider API keys are stored. The Bash check only
 * catches commands that name the folder: a guardrail, not a sandbox.
 */
export function getSettingsAccessRefusal(
	toolName: string,
	params: unknown,
	resolvePath: ( file: string ) => string
): string | undefined {
	if ( toolName === 'Bash' ) {
		const command = stringParam( params, 'command' ) ?? '';
		for ( const [ , rest ] of command.matchAll( SETTINGS_IN_COMMAND ) ) {
			if ( isSettingsPath( rest.split( /[\\/]+/ ).filter( Boolean ) ) ) {
				return `Not run: ${ SETTINGS_REFUSAL }`;
			}
		}
		const searched = searchedTop( command );
		if ( searched ) {
			return `Not run: searching ${ searched } goes through the whole disk, Studio's settings folder with the user's sign-ins included, and can take minutes. Search a site's folder instead: its plugins are in wp-content/plugins, WordPress itself in wp-includes and wp-admin.`;
		}
		return BROWSER_SCRIPT.test( command )
			? "Not run: Studio's browser renders pages for query_page, which reports the elements CSS selectors match (text, box, computed styles, contrast), signed in or as a visitor, scrolled or not, and take_screenshot."
			: undefined;
	}
	if ( ! [ 'Read', 'Write', 'Edit', 'Grep' ].includes( toolName ) ) {
		return undefined;
	}
	const filePath = stringParam( params, 'path' );
	if ( ! filePath ) {
		return undefined;
	}
	const absolutePath = realPath( resolvePath( filePath ) );
	const settings = realPath( getConfigDirectory() );
	if ( isWithin( settings, absolutePath ) ) {
		const relative = path.relative( foldCase( settings ), foldCase( absolutePath ) );
		return isSettingsPath( relative.split( path.sep ).filter( Boolean ) )
			? `Not run: ${ SETTINGS_REFUSAL }`
			: undefined;
	}
	// Grep searches hidden folders, so searching the home folder would read the settings too.
	if ( toolName === 'Grep' && isWithin( absolutePath, settings ) ) {
		return `Not run: searching ${ filePath } would read Studio's settings folder. ${ SETTINGS_REFUSAL } Search a site's folder instead.`;
	}
	return undefined;
}

/**
 * Every runtime runs this before a tool call: a refused call fails without
 * running. Keeps file tools out of Studio's settings folder, and refuses a
 * Write or Edit of a Studio site's WordPress core, for runtimes without the
 * Node runtime's site file checks (site-file-guards.ts). WordPress trees that
 * Studio doesn't manage stay writable. `resolvePath` resolves the tool's
 * `path` the way the runtime's file tools do.
 */
export async function assertToolCallAllowed(
	toolName: string,
	params: unknown,
	host: StudioAgentHost,
	resolvePath: ( file: string ) => string
): Promise< void > {
	const settingsRefusal = getSettingsAccessRefusal( toolName, params, resolvePath );
	if ( settingsRefusal ) {
		throw new Error( settingsRefusal );
	}
	const filePath = ( params as { path?: unknown } | undefined )?.path;
	if ( ( toolName !== 'Write' && toolName !== 'Edit' ) || typeof filePath !== 'string' ) {
		return;
	}
	const absolutePath = resolvePath( filePath );
	const root = await findWordPressRoot( absolutePath );
	const refusal =
		root && coreFileRefusal( path.relative( root, absolutePath ).split( path.sep ).join( '/' ) );
	if ( refusal && ( await host.sites.findByFolder( root ) ) ) {
		throw new Error( refusal );
	}
}

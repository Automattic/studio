/**
 * One version of everything on a site a change check reads: each file's
 * modified time and size outside WordPress core, with core's version file,
 * and the SQLite database WordPress saves to (wp-content/database/.ht.sqlite
 * and its write-ahead log). A call that leaves it as it was changed nothing a
 * check could find, so the checks of what it changed have nothing to do.
 */
import { createHash } from 'crypto';
import { readdir, stat } from 'fs/promises';
import path from 'path';
import { fileStamp } from '@studio/agent/node/active-code';

// Core, whose files change only with its version, and what holds no file of
// the site: the database, read as its files below, and a project's
// dependencies and history.
const SKIPPED = new Set( [ 'wp-admin', 'wp-includes', path.join( 'wp-content', 'database' ) ] );
const SKIPPED_NAMES = new Set( [ 'node_modules', '.git' ] );
const DATABASE = path.join( 'wp-content', 'database', '.ht.sqlite' );

const stampOf = async ( file: string ) =>
	fileStamp( await stat( file ).catch( () => ( { mtimeMs: 0, size: -1 } ) ) );

async function walk( root: string, folder: string, stamps: string[] ): Promise< void > {
	const entries = await readdir( path.join( root, folder ), { withFileTypes: true } );
	await Promise.all(
		entries.map( async ( entry ) => {
			const relative = path.join( folder, entry.name );
			if ( entry.isDirectory() ) {
				if ( ! SKIPPED.has( relative ) && ! SKIPPED_NAMES.has( entry.name ) ) {
					await walk( root, relative, stamps );
				}
			} else {
				stamps.push( `${ relative }:${ await stampOf( path.join( root, relative ) ) }` );
			}
		} )
	);
}

/**
 * The site's version, with the files under `folders` outside it, or undefined when it has no SQLite database or a folder
 * cannot be read, which no version can then stand for.
 */
export async function siteFingerprint(
	sitePath: string,
	folders: string[] = []
): Promise< string | undefined > {
	try {
		const database = path.join( sitePath, DATABASE );
		const stamps = [
			`${ DATABASE }:${ fileStamp( await stat( database ) ) }`,
			`${ DATABASE }-wal:${ await stampOf( `${ database }-wal` ) }`,
			`wp-includes/version.php:${ await stampOf(
				path.join( sitePath, 'wp-includes', 'version.php' )
			) }`,
		];
		await walk( sitePath, '', stamps );
		// A folder outside the site may not be made yet: its absence is its version.
		for ( const folder of folders ) {
			const outside: string[] = [];
			await walk( folder, '', outside ).catch( () => outside.push( 'absent' ) );
			stamps.push( ...outside.map( ( stamp ) => `${ folder }/${ stamp }` ) );
		}
		return createHash( 'sha1' ).update( stamps.sort().join( '\n' ) ).digest( 'hex' );
	} catch {
		return undefined;
	}
}

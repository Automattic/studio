/**
 * One version of everything on a site a change check reads: each file's
 * modified time and size outside WordPress core, with core's version file,
 * and the rows of the SQLite database WordPress saves to
 * (wp-content/database/.ht.sqlite). A call that leaves it as it was changed nothing a
 * check could find, so the checks of what it changed have nothing to do.
 */
import { createHash } from 'crypto';
import { readdir, stat } from 'fs/promises';
import path from 'path';
import { fileStamp } from '@studio/agent/node/active-code';
import { readWordPressSite } from '@studio/agent/node/site-database';

// Core, whose files change only with its version, and what holds no file of
// the site: the database, read by its rows below, and a project's
// dependencies and history.
const SKIPPED = new Set( [ 'wp-admin', 'wp-includes', path.join( 'wp-content', 'database' ) ] );
const SKIPPED_NAMES = new Set( [ 'node_modules', '.git' ] );
const DATABASE = path.join( 'wp-content', 'database', '.ht.sqlite' );

// Rows WordPress rewrites as it loads and serves pages, which no check reads:
// cached values (transients, set_transient() in wp-includes/option.php, other
// than the update checks themes.ts reads), scheduled events (_set_cron_array()
// in wp-includes/cron.php) and the post locks wp_set_post_lock() saves.
const VOLATILE: Record< string, string > = {
	options: `option_name NOT IN ( 'cron' ) AND ( option_name NOT LIKE '\\_%transient\\_%' ESCAPE '\\' OR option_name LIKE '\\_site\\_transient\\_update\\_%' ESCAPE '\\' )`,
	postmeta: `meta_key NOT IN ( '_edit_lock' )`,
};

// Each row of the site's tables, by table and its first column, as one
// version each: the database's content, which its files' times are not, as
// SQLite rewrites them as WordPress opens it. The SQLite integration's own
// tables (named from _) hold what WordPress's tables do.
function databaseStamps( root: string ): Promise< string[] > {
	return readWordPressSite( root, ( site ) => {
		const tables = site.query< { name: string } >(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_%' ESCAPE '\\'"
		);
		if ( ! tables.length ) {
			throw new Error( `No tables in ${ root }'s database` );
		}
		return tables.flatMap( ( { name } ) => {
			const volatile = VOLATILE[ name.slice( site.prefix.length ) ];
			const rows = site.query< Record< string, unknown > >(
				`SELECT * FROM "${ name }"${
					name.startsWith( site.prefix ) && volatile ? ` WHERE ${ volatile }` : ''
				}`
			);
			return rows.map(
				( row ) =>
					`${ name }/${ String( Object.values( row )[ 0 ] ) }:${ createHash( 'sha1' )
						.update(
							JSON.stringify( row, ( _key, value ) =>
								typeof value === 'bigint' ? String( value ) : value
							)
						)
						.digest( 'hex' ) }`
			);
		} );
	} );
}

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
		await stat( path.join( sitePath, DATABASE ) );
		const stamps = [
			...( await databaseStamps( sitePath ) ),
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

import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { getWordPressVersion } from '@studio/common/lib/get-wordpress-version';
import type { SiteInfo } from '@studio/agent/core/types';

// Facts about a local site read from its own files and its SQLite database,
// read-only and without starting it, one line each, stated on the site_create
// and site_info results. A fact that can't be read is left out.

function tablePrefix( root: string ): string {
	try {
		const config = readFileSync( path.join( root, 'wp-config.php' ), 'utf8' );
		return config.match( /\$table_prefix\s*=\s*['"](\w+)['"]/ )?.[ 1 ] ?? 'wp_';
	} catch {
		return 'wp_';
	}
}

function runsOnMysql( root: string ): boolean {
	const wpContent = path.join( root, 'wp-content' );
	return (
		existsSync( path.join( root, 'wp-config.php' ) ) &&
		! existsSync( path.join( wpContent, 'database', '.ht.sqlite' ) ) &&
		! existsSync( path.join( wpContent, 'mu-plugins', 'sqlite-database-integration' ) )
	);
}

/** WP_DEFAULT_THEME, the theme WordPress falls back to (wp-includes/default-constants.php). */
function defaultTheme( root: string ): string | undefined {
	try {
		const php = readFileSync( path.join( root, 'wp-includes', 'default-constants.php' ), 'utf8' );
		return php.match( /define\(\s*['"]WP_DEFAULT_THEME['"]\s*,\s*['"]([^'"]+)['"]/ )?.[ 1 ];
	} catch {
		return undefined;
	}
}

/**
 * The active theme and the theme it loads with (the `stylesheet` and
 * `template` options), from the site's SQLite database opened read-only.
 */
async function activeThemeOptions(
	root: string
): Promise< { stylesheet?: string; template?: string } > {
	const dbPath = path.join( root, 'wp-content', 'database', '.ht.sqlite' );
	if ( ! existsSync( dbPath ) ) {
		return {};
	}
	try {
		const { DatabaseSync } = await import( 'node:sqlite' );
		// Waits out a running site's write rather than failing.
		const db = new DatabaseSync( dbPath, { readOnly: true, timeout: 5000 } );
		try {
			const rows = db
				.prepare(
					`SELECT option_name AS name, option_value AS value FROM ${ tablePrefix(
						root
					) }options WHERE option_name IN ('stylesheet', 'template')`
				)
				.all() as { name: string; value: string }[];
			const option = ( name: string ) =>
				rows.find( ( row ) => row.name === name && row.value )?.value || undefined;
			return { stylesheet: option( 'stylesheet' ), template: option( 'template' ) };
		} finally {
			db.close();
		}
	} catch {
		return {};
	}
}

/**
 * The WordPress version and the active theme (with its parent for a child
 * theme) of the local site at `root`, noting a theme that is that version's
 * default: models trained before a default changed assume an older one.
 */
export async function readSiteFacts( root: string ): Promise< string[] > {
	const version = getWordPressVersion( root );
	const known = version !== '-' ? version : undefined;
	const fallback = defaultTheme( root );
	const { stylesheet, template } = await activeThemeOptions( root );
	const wordPress = known ? `WordPress ${ known }'s` : "WordPress's";
	const describe = ( theme: string ) =>
		theme === fallback ? `${ theme }, ${ wordPress } default theme` : theme;

	const facts: string[] = [];
	if ( known ) {
		facts.push( `WordPress ${ known }.` );
	}
	if ( runsOnMysql( root ) ) {
		facts.push(
			"Runs on the user's own MySQL server, named in wp-config.php, instead of SQLite. Previews, checkpoints and phpMyAdmin don't support it yet."
		);
	}
	if ( stylesheet ) {
		const parent = template && template !== stylesheet ? template : undefined;
		facts.push(
			parent
				? `Active theme: ${ describe( stylesheet ) }; a child theme of ${ describe( parent ) }.`
				: `Active theme: ${ describe( stylesheet ) }.`
		);
	}
	return facts;
}

// The active local site's DESIGN.md, when it has one.
export async function findActiveSiteDesign(
	site: SiteInfo | null | undefined
): Promise< string | undefined > {
	if ( ! site || site.remoteSite ) {
		return undefined;
	}
	const designPath = path.join( site.path, 'DESIGN.md' );
	return existsSync( designPath ) ? designPath : undefined;
}

import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { getWordPressVersion } from '@studio/common/lib/get-wordpress-version';
import { readWordPressSite } from '@studio/agent/node/site-database';
import type { SiteInfo } from '@studio/agent/core/types';

// Facts about a local site read from its own files and its SQLite database,
// read-only and without starting it, one line each, stated on the site_create
// and site_info results. A fact that can't be read is left out.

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
 * The WordPress version and the active theme (with its parent for a child
 * theme) of the local site at `root`, noting a theme that is that version's
 * default: models trained before a default changed assume an older one.
 */
export async function readSiteFacts( root: string ): Promise< string[] > {
	const version = getWordPressVersion( root );
	const known = version !== '-' ? version : undefined;
	const fallback = defaultTheme( root );
	const [ stylesheet, template ] = await readWordPressSite( root, ( site ) => [
		site.option( 'stylesheet' ),
		site.option( 'template' ),
	] );
	const wordPress = known ? `WordPress ${ known }'s` : "WordPress's";
	const describe = ( theme: string ) =>
		theme === fallback ? `${ theme }, ${ wordPress } default theme` : theme;

	const facts: string[] = [];
	if ( known ) {
		facts.push( `WordPress ${ known }.` );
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

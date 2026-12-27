import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';

const THEME = 'studio-theme';

/**
 * A Studio site's folder with its SQLite database and an active block theme:
 * a static front page (page 2 "Home", with a #services section), pages 3
 * "About" and 5 "Contact", and a header whose navigation menu (post 10) links
 * to both.
 */
export function createWordPressSite() {
	const root = mkdtempSync( path.join( os.tmpdir(), 'studio-site-' ) );
	writeFileSync( path.join( root, 'wp-config.php' ), "<?php\n$table_prefix = 'wp_';\n" );
	mkdirSync( path.join( root, 'wp-content', 'database' ), { recursive: true } );
	// Each write opens and closes the database, as Windows cannot remove an open file.
	const sql = ( statement: string, ...params: Array< string | number > ) => {
		const db = new DatabaseSync( path.join( root, 'wp-content', 'database', '.ht.sqlite' ) );
		try {
			if ( params.length ) {
				db.prepare( statement ).run( ...params );
			} else {
				db.exec( statement );
			}
		} finally {
			db.close();
		}
	};
	const themeFile = ( file: string, content: string ) => {
		const target = path.join( root, 'wp-content', 'themes', THEME, file );
		mkdirSync( path.dirname( target ), { recursive: true } );
		writeFileSync( target, content );
	};
	const savePost = (
		id: number,
		type: string,
		title: string,
		content: string,
		status = 'publish',
		slug = title.toLowerCase()
	) =>
		sql(
			`INSERT OR REPLACE INTO wp_posts ( ID, post_type, post_status, post_name, post_title, post_content ) VALUES ( ?, ?, ?, ?, ?, ? )`,
			id,
			type,
			status,
			slug,
			title,
			content
		);

	sql( `
		CREATE TABLE wp_posts ( ID INTEGER PRIMARY KEY, post_type TEXT, post_status TEXT, post_name TEXT, post_title TEXT, post_content TEXT );
		CREATE TABLE wp_postmeta ( meta_id INTEGER PRIMARY KEY, post_id INTEGER, meta_key TEXT, meta_value TEXT );
		CREATE TABLE wp_options ( option_name TEXT PRIMARY KEY, option_value TEXT );
		CREATE TABLE wp_terms ( term_id INTEGER PRIMARY KEY, name TEXT, slug TEXT );
		CREATE TABLE wp_term_taxonomy ( term_taxonomy_id INTEGER PRIMARY KEY, term_id INTEGER, taxonomy TEXT );
		CREATE TABLE wp_term_relationships ( object_id INTEGER, term_taxonomy_id INTEGER );
		INSERT INTO wp_options VALUES ( 'stylesheet', '${ THEME }' ), ( 'template', '${ THEME }' );
		INSERT INTO wp_options VALUES ( 'show_on_front', 'page' ), ( 'page_on_front', '2' );
		INSERT INTO wp_terms VALUES ( 1, '${ THEME }', '${ THEME }' );
		INSERT INTO wp_term_taxonomy VALUES ( 1, 1, 'wp_theme' );
	` );
	savePost(
		2,
		'page',
		'Home',
		'<!-- wp:group {"anchor":"services"} --><div id="services" class="wp-block-group"><!-- wp:paragraph --><p>What we do</p><!-- /wp:paragraph --></div><!-- /wp:group -->'
	);
	savePost( 3, 'page', 'About', '<!-- wp:paragraph --><p>About us</p><!-- /wp:paragraph -->' );
	savePost( 5, 'page', 'Contact', '<!-- wp:paragraph --><p>Write to us</p><!-- /wp:paragraph -->' );
	savePost(
		10,
		'wp_navigation',
		'Header navigation',
		'<!-- wp:navigation-link {"label":"About","type":"page","id":3,"url":"/about","kind":"post-type"} /--><!-- wp:navigation-link {"label":"Contact","type":"page","id":5,"url":"/contact","kind":"post-type"} /-->'
	);
	themeFile( 'style.css', '/*\nTheme Name: Studio Theme\n*/' );
	themeFile(
		'templates/index.html',
		'<!-- wp:template-part {"slug":"header"} /--><!-- wp:query --><!-- wp:post-template --><!-- wp:post-title /--><!-- /wp:post-template --><!-- /wp:query --><!-- wp:template-part {"slug":"footer"} /-->'
	);
	themeFile(
		'templates/page.html',
		'<!-- wp:template-part {"slug":"header"} /--><!-- wp:post-title /--><!-- wp:post-content /--><!-- wp:template-part {"slug":"footer"} /-->'
	);
	themeFile( 'parts/header.html', '<!-- wp:site-title /--><!-- wp:navigation {"ref":10} /-->' );
	themeFile( 'parts/footer.html', '<!-- wp:paragraph --><p>© Studio</p><!-- /wp:paragraph -->' );

	return {
		root,
		themeFile,
		savePost,
		// A template saved in the Site Editor for the active theme.
		saveTemplate: ( id: number, slug: string, content: string ) => {
			savePost( id, 'wp_template', slug, content, 'publish', slug );
			sql( `INSERT INTO wp_term_relationships VALUES ( ?, 1 )`, id );
		},
		deletePost: ( id: number ) => sql( 'DELETE FROM wp_posts WHERE ID = ?', id ),
		setPostStatus: ( id: number, status: string ) =>
			sql( `UPDATE wp_posts SET post_status = ? WHERE ID = ?`, status, id ),
		editPost: ( id: number, content: string ) =>
			sql( `UPDATE wp_posts SET post_content = ? WHERE ID = ?`, content, id ),
		remove: () => rmSync( root, { recursive: true, force: true } ),
	};
}

export type WordPressSiteFixture = ReturnType< typeof createWordPressSite >;

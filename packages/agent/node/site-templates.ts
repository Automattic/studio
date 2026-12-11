/**
 * A block theme's templates and template parts as WordPress picks them: one
 * saved in the Site Editor for the active theme (a wp_template or
 * wp_template_part post) over the active theme's file, over its parent's file.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { WordPressSite } from '@studio/agent/node/site-database';

export interface ThemeFile {
	slug: string;
	content: string;
	// Where it comes from, as the agent would name it.
	source: string;
}

export interface ThemeTemplates {
	// Whether the active theme is a block theme, which renders templates/*.html.
	blockTheme: boolean;
	template( slug: string ): ThemeFile | undefined;
	part( slug: string ): ThemeFile | undefined;
	// The parts of the header and footer areas.
	headerAndFooter(): ThemeFile[];
	/**
	 * The markup with the patterns, template parts and navigation menus it
	 * includes inlined after each, and whether it includes one Studio could
	 * not read, such as a pattern a plugin registers.
	 */
	expand( content: string ): { content: string; unread: boolean };
}

const PATTERN = /<!--\s*wp:pattern\s+(\{.*?\})\s*\/?-->/g;
const TEMPLATE_PART = /<!--\s*wp:template-part\s+(\{.*?\})\s*\/?-->/g;
const NAVIGATION_REF = /<!--\s*wp:navigation\s+(\{[^]*?\})\s*\/?-->/g;
const MAX_DEPTH = 5;

function attributes( json: string ): Record< string, unknown > {
	try {
		return JSON.parse( json ) as Record< string, unknown >;
	} catch {
		return {};
	}
}

function readText( file: string ): string | undefined {
	try {
		return readFileSync( file, 'utf8' );
	} catch {
		return undefined;
	}
}

/** The folder names of the active theme and its parent, the active one first. */
export function activeThemes( site: WordPressSite ): string[] {
	return [ ...new Set( [ site.option( 'stylesheet' ), site.option( 'template' ) ] ) ].filter(
		( theme ): theme is string => !! theme
	);
}

export function themeDirectory( site: WordPressSite, theme: string ): string {
	return path.join( site.root, 'wp-content', 'themes', theme );
}

export function readThemeTemplates( site: WordPressSite ): ThemeTemplates {
	const themes = activeThemes( site );
	const dirs = themes.map( ( theme ) => themeDirectory( site, theme ) );
	const relative = ( file: string ) =>
		path.relative( site.root, file ).split( path.sep ).join( '/' );

	const saved = ( type: string, slug: string ): ThemeFile | undefined => {
		const [ row ] = site.query< { id: number; content: string } >(
			`SELECT p.ID AS id, p.post_content AS content FROM ${ site.prefix }posts p
			JOIN ${ site.prefix }term_relationships tr ON tr.object_id = p.ID
			JOIN ${ site.prefix }term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
			JOIN ${ site.prefix }terms t ON t.term_id = tt.term_id
			WHERE p.post_type = ? AND p.post_name = ? AND p.post_status = 'publish'
			AND tt.taxonomy = 'wp_theme' AND t.slug = ?
			ORDER BY p.ID DESC LIMIT 1`,
			type,
			slug,
			themes[ 0 ] ?? ''
		);
		return row
			? {
					slug,
					content: row.content,
					source: `the ${ slug } ${
						type === 'wp_template' ? 'template' : 'template part'
					} saved in the Site Editor (post ${ row.id })`,
			  }
			: undefined;
	};
	const file = ( folder: string, slug: string ): ThemeFile | undefined => {
		for ( const dir of dirs ) {
			const name = path.join( dir, folder, `${ slug }.html` );
			const content = readText( name );
			if ( content !== undefined ) {
				return { slug, content, source: relative( name ) };
			}
		}
		return undefined;
	};

	let patterns: Map< string, string > | undefined;
	const pattern = ( slug: string ) => {
		if ( ! patterns ) {
			patterns = new Map();
			for ( const dir of [ ...dirs ].reverse() ) {
				const folder = path.join( dir, 'patterns' );
				const names = existsSync( folder ) ? readdirSync( folder ) : [];
				for ( const name of names.filter( ( entry ) => entry.endsWith( '.php' ) ) ) {
					const content = readText( path.join( folder, name ) ) ?? '';
					const found = /^[\s*]*Slug:\s*(\S+)/im.exec( content )?.[ 1 ];
					if ( found ) {
						patterns.set( found, content );
					}
				}
			}
		}
		return patterns.get( slug );
	};
	const navigation = ( id: number ) =>
		site.query< { content: string } >(
			`SELECT post_content AS content FROM ${ site.prefix }posts WHERE ID = ? AND post_type = 'wp_navigation' AND post_status = 'publish'`,
			id
		)[ 0 ]?.content;

	const templates: ThemeTemplates = {
		blockTheme: dirs.some( ( dir ) => existsSync( path.join( dir, 'templates', 'index.html' ) ) ),
		template: ( slug ) => saved( 'wp_template', slug ) ?? file( 'templates', slug ),
		part: ( slug ) => saved( 'wp_template_part', slug ) ?? file( 'parts', slug ),
		headerAndFooter() {
			const slugs = new Set< string >();
			for ( const dir of dirs ) {
				const folder = path.join( dir, 'parts' );
				for ( const name of existsSync( folder ) ? readdirSync( folder ) : [] ) {
					if ( /^(header|footer).*\.html$/.test( name ) ) {
						slugs.add( name.slice( 0, -'.html'.length ) );
					}
				}
				const json = attributes( readText( path.join( dir, 'theme.json' ) ) ?? '' );
				const declared = Array.isArray( json.templateParts ) ? json.templateParts : [];
				for ( const part of declared as Array< { name?: string; area?: string } > ) {
					if ( part.name && ( part.area === 'header' || part.area === 'footer' ) ) {
						slugs.add( part.name );
					}
				}
			}
			for ( const row of site.query< { slug: string } >(
				`SELECT post_name AS slug FROM ${ site.prefix }posts WHERE post_type = 'wp_template_part' AND post_status = 'publish' AND (post_name LIKE 'header%' OR post_name LIKE 'footer%')`
			) ) {
				slugs.add( row.slug );
			}
			return [ ...slugs ]
				.map( ( slug ) => templates.part( slug ) )
				.filter( ( part ): part is ThemeFile => !! part );
		},
		expand( content ) {
			let unread = false;
			const inline = ( markup: string, depth: number ): string => {
				if ( depth > MAX_DEPTH ) {
					return markup;
				}
				const included = ( found: string | undefined ) => {
					if ( found === undefined ) {
						unread = true;
						return '';
					}
					return inline( found, depth + 1 );
				};
				return markup
					.replace(
						PATTERN,
						( match, json: string ) =>
							match + included( pattern( String( attributes( json ).slug ?? '' ) ) )
					)
					.replace(
						TEMPLATE_PART,
						( match, json: string ) =>
							match + included( templates.part( String( attributes( json ).slug ?? '' ) )?.content )
					)
					.replace( NAVIGATION_REF, ( match, json: string ) => {
						const ref = Number( attributes( json ).ref );
						return ref ? match + included( navigation( ref ) ) : match;
					} );
			};
			return { content: inline( content, 0 ), unread };
		},
	};
	return templates;
}

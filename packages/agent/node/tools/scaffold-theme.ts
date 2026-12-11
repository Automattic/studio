import { Type } from 'typebox';
import { designCatalog, drawDesign, lookThemeJson } from '@studio/agent/node/design-catalog';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { openSite, runSiteWpCli, type SiteAccess } from '../site-access';
import { slugify, textResult } from './utils';

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** A header of a theme's style.css, read as get_file_data() reads it. */
async function readThemeHeader(
	site: SiteAccess,
	themeDir: string,
	header: string
): Promise< string > {
	const css = ( await site.files.read( site.resolve( `${ themeDir }/style.css` ) ) ).toString(
		'utf8'
	);
	return css.match( new RegExp( `^[ \\t/*#@]*${ header }:(.*)$`, 'im' ) )?.[ 1 ].trim() ?? '';
}

// Each part's block states its area, as the block's area variations insert
// it (build_template_part_block_area_variations() in
// wp-includes/blocks/template-part.php), so Studio restores the theme.json
// templateParts entry a rewrite of theme.json drops.
const HEADER = '<!-- wp:template-part {"slug":"header","area":"header"} /-->';
const FOOTER = '<!-- wp:template-part {"slug":"footer","area":"footer"} /-->';
const main = ( blocks: string ) =>
	`${ HEADER }\n\n<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->\n<main class="wp-block-group">${ blocks }</main>\n<!-- /wp:group -->\n\n${ FOOTER }\n`;
const part = ( blocks: string ) =>
	`<!-- wp:group {"layout":{"type":"constrained"}} -->\n<div class="wp-block-group">${ blocks }</div>\n<!-- /wp:group -->\n`;

/**
 * A block theme's structure, and none of its look: WordPress takes a theme
 * with templates/index.html as a block theme (WP_Theme::is_block_theme() in
 * wp-includes/class-wp-theme.php) and falls back to index.html for any
 * template the theme lacks (wp-includes/template.php); a page or post renders
 * through core/post-content (wp-includes/blocks/post-content.php); and a part
 * takes its header or footer area only from theme.json templateParts
 * (_add_block_template_part_area_info() in wp-includes/block-template-utils.php).
 * Its theme.json wears `look`: palette, fonts, and the styles of the page,
 * headings, links and buttons.
 */
const blockThemeFiles = (
	name: string,
	slug: string,
	look: ReturnType< typeof lookThemeJson > | undefined
): Record< string, string > => ( {
	'style.css': `/*\nTheme Name: ${ name }\nDescription: The block theme of ${ name }.\nVersion: 1.0.0\nText Domain: ${ slug }\n*/\n`,
	'theme.json': `${ JSON.stringify(
		{
			$schema: 'https://schemas.wp.org/trunk/theme.json',
			version: 3,
			settings: {
				appearanceTools: true,
				layout: { contentSize: '720px', wideSize: '1200px' },
				// As Twenty Twenty-Three to Twenty-Five set it: the root padding goes
				// inside each .has-global-padding container, and full-width blocks
				// still reach the viewport's edges (get_root_layout_rules()).
				useRootPaddingAwareAlignments: true,
				...look?.settings,
			},
			styles: {
				...look?.styles,
				// Twenty Twenty-Five's: content keeps clear of the viewport's sides.
				spacing: {
					padding: { left: 'var:preset|spacing|50', right: 'var:preset|spacing|50' },
				},
			},
			templateParts: [
				{ name: 'header', title: 'Header', area: 'header' },
				{ name: 'footer', title: 'Footer', area: 'footer' },
			],
		},
		null,
		'\t'
	) }\n`,
	'templates/index.html': main(
		'<!-- wp:query {"query":{"inherit":true}} -->\n<div class="wp-block-query"><!-- wp:post-template -->\n<!-- wp:post-title {"isLink":true} /-->\n\n<!-- wp:post-excerpt /-->\n<!-- /wp:post-template -->\n\n<!-- wp:query-no-results -->\n<!-- wp:paragraph -->\n<p>Nothing was found.</p>\n<!-- /wp:paragraph -->\n<!-- /wp:query-no-results --></div>\n<!-- /wp:query -->'
	),
	'templates/page.html': main(
		'<!-- wp:post-content {"layout":{"type":"constrained"},"align":"full"} /-->'
	),
	'templates/single.html': main(
		'<!-- wp:post-title {"level":1} /-->\n\n<!-- wp:post-date /-->\n\n<!-- wp:post-content {"layout":{"type":"constrained"},"align":"full"} /-->'
	),
	'parts/header.html': part( '<!-- wp:site-title {"level":0} /-->' ),
	'parts/footer.html': part( '<!-- wp:site-title {"level":0} /-->' ),
} );

/**
 * Whether the parent loads its stylesheet by the active theme's URI:
 * get_stylesheet_uri() and get_stylesheet_directory_uri() name the child once
 * it is active (wp-includes/theme.php), so the parent's style.css stops loading.
 */
async function loadsStylesheetOfActiveTheme(
	site: SiteAccess,
	parentDir: string
): Promise< boolean > {
	const phpFiles = ( await site.files.list( parentDir ) ).filter(
		( file ) => file.endsWith( '.php' ) && ! file.split( /[\\/]/ ).includes( 'node_modules' )
	);
	for ( const file of phpFiles ) {
		const php = await site.files
			.read( site.resolve( `${ parentDir }/${ file }` ) )
			.then( ( bytes ) => bytes.toString( 'utf8' ) )
			.catch( () => '' );
		if (
			/\bget_stylesheet_uri\s*\(|\bget_stylesheet_directory_uri\s*\(\s*\)\s*\.\s*['"]\/style\.css/.test(
				php
			)
		) {
			return true;
		}
	}
	return false;
}

/** A child theme's files: its style.css naming the parent, and a functions.php when the parent needs one. */
async function childThemeFiles(
	site: SiteAccess,
	themes: string,
	parent: string,
	name: string,
	slug: string,
	siteName: string
): Promise< { files: Record< string, string >; parentName: string } > {
	const parentDir = site.resolve( `${ themes }/${ parent }` );
	if (
		! SLUG.test( parent ) ||
		( await site.files.type( site.resolve( `${ parentDir }/style.css` ) ) ) !== 'file'
	) {
		throw new Error(
			`No theme ${ parent } is installed on ${ siteName }: wp-content/themes/${ parent }/style.css is missing.`
		);
	}
	const grandparent = await readThemeHeader( site, parentDir, 'Template' );
	if ( grandparent ) {
		throw new Error(
			`${ parent } is a child theme of ${ grandparent }, and WordPress allows two generations: a child of a child theme gets the theme_parent_invalid error and no parent (WP_Theme::__construct() in wp-includes/class-wp-theme.php). Make the child theme of ${ grandparent }, or change ${ parent } itself if it is the site's own.`
		);
	}
	const parentName = ( await readThemeHeader( site, parentDir, 'Theme Name' ) ) || parent;
	const files: Record< string, string > = {
		'style.css': `/*\nTheme Name: ${ name }\nTemplate: ${ parent }\nDescription: A child theme of ${ parentName }.\nVersion: 1.0.0\nText Domain: ${ slug }\n*/\n`,
	};
	if ( await loadsStylesheetOfActiveTheme( site, parentDir ) ) {
		files[
			'functions.php'
		] = `<?php\n/**\n * ${ parentName } loads its stylesheet by the active theme's URI, which names this theme;\n * load ${ parentName }'s here.\n */\nadd_action(\n\t'wp_enqueue_scripts',\n\tfunction () {\n\t\twp_enqueue_style( '${ parent }-parent-style', get_template_directory_uri() . '/style.css', array(), wp_get_theme( get_template() )->get( 'Version' ) );\n\t},\n\t1\n);\n`;
	}
	return { files, parentName };
}

export const scaffoldThemeTool = defineTool(
	'scaffold_theme',
	'Makes a theme on a local site and activates it. ' +
		"Without a parent, a new block theme with its structure and a look: theme.json declaring the header and footer parts and the look's palette, fonts and styles, templates/index.html, page.html and single.html around core/post-content, and parts/header.html and footer.html. " +
		"With a parent, a child theme of that installed theme, so the site's own changes to its look, templates and code live where its updates leave them: style.css naming the parent as its Template, and, when the parent loads its stylesheet by the active theme's URI, a functions.php that loads the parent's.",
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
		name: Type.String( { description: 'The theme\'s name, e.g. "Fern & Field".' } ),
		parentTheme: Type.Optional(
			Type.String( {
				description: "For a child theme, the parent theme's folder name, e.g. 'ollie'.",
			} )
		),
		look: Type.Optional(
			Type.String( {
				description: `For a new block theme, the look its theme.json wears, by name: ${ designCatalog(
					'directions'
				)
					.map( ( look ) => look.name )
					.join( ', ' ) }. A look drawn at random when not given.`,
			} )
		),
		slug: Type.Optional(
			Type.String( {
				description: "The theme's folder name; from the name when not given.",
			} )
		),
	},
	async ( args, context ) => {
		const site = await openSite( context, args.nameOrPath );
		const siteName = context.liveSite
			? site.url
			: ( await context.host.sites.resolve( args.nameOrPath ) ).name;
		const themes = site.resolve( 'wp-content/themes' );
		const name = args.name.trim();
		if ( [ ...name ].some( ( c ) => c.charCodeAt( 0 ) < 32 ) || /\*\/|<\?|\?>/.test( name ) )
			throw new Error( 'Theme name must be plain text on one line.' );
		const slug = args.slug?.trim() || slugify( name );
		if ( ! name || ! SLUG.test( slug ) ) {
			throw new Error(
				'The theme needs a name, and a slug of lowercase letters, digits and dashes.'
			);
		}
		const parent = args.parentTheme?.trim();
		const child = parent
			? await childThemeFiles( site, themes, parent, name, slug, siteName )
			: undefined;
		const dir = site.resolve( `${ themes }/${ slug }` );
		if ( await site.files.type( dir ) ) {
			throw new Error( `wp-content/themes/${ slug } already exists. Choose another slug.` );
		}
		const { looks, layout } = drawDesign( Math.random, args.look );
		const look = looks[ 0 ]?.theme;
		const files = child?.files ?? blockThemeFiles( name, slug, look && lookThemeJson( look ) );
		for ( const [ file, content ] of Object.entries( files ) ) {
			await site.files.write( site.resolve( `${ dir }/${ file }` ), content );
		}
		await runSiteWpCli( site, [ 'theme', 'activate', slug ], context.signal );
		const written = Object.keys( files ).join( ', ' );
		// The files as written, which the agent edits next rather than reads.
		const contents = Object.entries( files ).map(
			( [ file, content ] ) =>
				`wp-content/themes/${ slug }/${ file }:\n~~~\n${ content.trimEnd() }\n~~~`
		);
		const design = child
			? []
			: [
					`theme.json wears look option 1, ${ looks[ 0 ].name }: its palette, fonts, and the styles of the page, headings, links and buttons, which Studio fetches the font files of. ${ looks.length } looks for this site, and one layout. Build the layout with the look that suits what the site is about, and present them to the user as your choices for them; another look takes the place of option 1's palette and fonts in theme.json. A look's colors, fonts and imagery are a starting point: tune them to the business, as a sign or product color it names. A look or layout the user describes in their own words takes their place.`,
					...looks.map(
						( look, i ) =>
							`Look option ${ i + 1 }: ${ look.name }. ${ look.description }\n${ look.details }`
					),
					`Layout: ${ layout.name }. ${ layout.description }\n${ layout.details }`,
			  ];
		return textResult(
			[
				child
					? `Made ${ name }, a child theme of ${ child.parentName }, at wp-content/themes/${ slug }/ (${ written }), and activated it on ${ siteName }. WordPress reads each file it lacks from ${ parent } and merges its theme.json over ${ parent }'s (WP_Theme_JSON_Resolver::get_theme_data() in wp-includes/class-wp-theme-json-resolver.php): add only what changes. A \`file:\` path in its theme.json resolves to its own file, or else the parent's (get_theme_file_uri()).`
					: `Made ${ name }, a block theme, at wp-content/themes/${ slug }/ (${ written }), and activated it on ${ siteName }. Its palette, fonts and styles are in theme.json, its header and footer in its parts. WordPress renders any template it lacks, such as archive or 404, with templates/index.html (wp-includes/template.php).`,
				...design,
				...contents,
			].join( '\n\n' )
		);
	},
	{ annotations: LOCAL_CHANGE }
);

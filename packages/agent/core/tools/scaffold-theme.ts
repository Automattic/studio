import { __ } from '@wordpress/i18n';
import { downloadThemeFonts } from '@studio/common/lib/theme-fonts';
import { parseDesignMd, ThemeJson, themeJsonFromDesign } from '@studio/design-md';
import { join } from '@studio/agent/core/posix-path';
import { Type } from 'typebox';
import { toText } from '@studio/agent/core/bytes';
import { openSite, runSiteWpCli, type SiteAccess } from '@studio/agent/core/site-access';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { ToolError } from './tool-error';
import { textResult } from './utils';

async function activateTheme(
	site: SiteAccess,
	slug: string
): Promise< { ok: boolean; message: string } > {
	try {
		if ( ! ( await site.isRunning() ) ) {
			return {
				ok: false,
				message: `Site is not running. Start it (site_start) then run \`wp theme activate ${ slug }\`.`,
			};
		}
		const stdout = await runSiteWpCli( site, [ 'theme', 'activate', slug ] );
		return { ok: true, message: stdout || `Activated theme '${ slug }'.` };
	} catch ( error ) {
		return {
			ok: false,
			message: error instanceof Error ? error.message : String( error ),
		};
	}
}

export function deriveSlug( input: string ): string {
	return input
		.toLowerCase()
		.normalize( 'NFKD' )
		.replace( /\p{M}/gu, '' )
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' );
}

// In the style.css header of every theme Studio makes, where take_screenshot looks for it.
export const SCAFFOLDED_BY_STUDIO = 'scaffolded by Studio Code';

const MAX_THEME_NAME_LENGTH = 100;

// The name goes into the style.css header and the functions.php docblock, so
// it must not end those comments, open PHP or add header lines.
function validateThemeName( name: string ): void {
	if ( name.length > MAX_THEME_NAME_LENGTH ) {
		throw new Error( `Theme name must be at most ${ MAX_THEME_NAME_LENGTH } characters.` );
	}
	if (
		/[\p{Cc}\p{Zl}\p{Zp}]/u.test( name ) ||
		[ '*/', '<?', '?>' ].some( ( token ) => name.includes( token ) )
	) {
		throw new Error( 'Theme name must be plain text on one line, without "*/", "<?" or "?>".' );
	}
}

function renderStyleCss( name: string, slug: string, description: string ): string {
	return `/*
Theme Name: ${ name }
Description: ${ description }
Requires at least: 6.7
Tested up to: 7.2
Requires PHP: 7.2
Version: 0.1.0
License: GNU General Public License v2 or later
License URI: http://www.gnu.org/licenses/gpl-2.0.html
Text Domain: ${ slug }
Tags: full-site-editing, block-patterns, block-styles, wide-blocks, accessibility-ready, style-variations
*/

/* WordPress inserts a margin-block-start equal to the block gap (24px unless
   theme.json sets styles.spacing.blockGap) between the template's top-level
   sections (header part, main, footer part) — a gap that exists even when no
   markup asks for it. Zero it so sections butt edge-to-edge and own their
   vertical rhythm via padding; this does not affect block gaps inside nested
   layouts. */
.wp-site-blocks > * + * {
	margin-block-start: 0;
}

/* With that gap gone, main carries its own vertical padding so templates this
   theme does not author (WooCommerce shop, product, cart…) still clear the
   header and footer. A descendant selector, not a child one: WooCommerce wraps
   the single-product main in an extra group. Templates built from full-bleed
   sections opt out with is-flush and let the sections own the rhythm. */
.wp-site-blocks main {
	padding-block: var(--wp--preset--spacing--60) var(--wp--preset--spacing--70);
}
.wp-site-blocks main.is-flush {
	padding-block: 0;
}
`;
}

function renderChildStyleCss( name: string, slug: string, parentSlug: string ): string {
	return `/*
Theme Name: ${ name }
Description: A child theme of ${ parentSlug }, ${ SCAFFOLDED_BY_STUDIO }.
Template: ${ parentSlug }
Requires at least: 6.7
Tested up to: 7.2
Requires PHP: 7.2
Version: 0.1.0
License: GNU General Public License v2 or later
License URI: http://www.gnu.org/licenses/gpl-2.0.html
Text Domain: ${ slug }
Tags: full-site-editing, block-patterns, block-styles, wide-blocks, accessibility-ready, style-variations
*/
`;
}

function baseThemeJson(): ThemeJson {
	return {
		$schema: 'https://schemas.wp.org/wp/7.2/theme.json',
		version: 3,
		settings: {
			appearanceTools: true,
			// Without these, WordPress omits the max-width declaration from the
			// constrained-layout rules entirely, so `layout: constrained` stops
			// constraining anything and every block runs the full viewport width.
			layout: {
				contentSize: '1000px',
				wideSize: '1280px',
			},
			// Puts the horizontal padding below on `.has-global-padding` (every
			// constrained block) rather than on `.wp-site-blocks`, so section
			// backgrounds still reach the viewport edge while their content does not.
			useRootPaddingAwareAlignments: true,
		},
		styles: {
			spacing: {
				padding: {
					top: '0px',
					right: 'clamp(1.25rem, 5vw, 3rem)',
					bottom: '0px',
					left: 'clamp(1.25rem, 5vw, 3rem)',
				},
			},
		},
		// `page.html` renders the post title as the page's h1. A designed page whose
		// hero carries its own heading needs a way to opt out of that title without
		// removing it from `page.html`, which every ordinary page still wants.
		customTemplates: [
			{
				name: 'page-no-title',
				title: 'Page (no title)',
				postTypes: [ 'page' ],
			},
		],
	};
}

function childThemeJson(): ThemeJson {
	return {
		$schema: 'https://schemas.wp.org/wp/7.2/theme.json',
		version: 3,
	};
}

function renderThemeJson( data: ThemeJson ): string {
	return JSON.stringify( data, null, '\t' ) + '\n';
}

// A Chinese, Japanese, or Korean font has over a hundred files per weight.
const MAX_SHOWN_FONT_FACES = 24;

/** theme.json as the agent sees it, where a long list of font files is only counted. */
function shownThemeJson( content: string ): { content: string; shortened: boolean } {
	let shortened = false;
	const shown = JSON.parse( content, ( key, value ) => {
		if ( key !== 'fontFace' || ! Array.isArray( value ) || value.length <= MAX_SHOWN_FONT_FACES ) {
			return value;
		}
		shortened = true;
		return `(${ value.length } font files, left out here)`;
	} ) as ThemeJson;
	return { content: shortened ? renderThemeJson( shown ) : content, shortened };
}

/** A base theme.json filled from the site's DESIGN.md, with its fonts downloaded into the theme. */
async function themeJsonOf( site: SiteAccess, themeDir: string, baseJson: ThemeJson ) {
	const tokens =
		( await site.files.type( 'DESIGN.md' ) ) === 'file'
			? parseDesignMd( toText( await site.files.read( 'DESIGN.md' ) ) )
			: undefined;
	let design = tokens && themeJsonFromDesign( tokens, baseJson );
	let fontsError: string | undefined;
	if ( tokens && design?.fontsUrl ) {
		try {
			design = themeJsonFromDesign(
				tokens,
				baseJson,
				await downloadThemeFonts( design.fontsUrl, themeDir, site.files.write )
			);
		} catch ( error ) {
			fontsError = error instanceof Error ? error.message : String( error );
		}
	}
	return { themeJson: design?.themeJson ?? baseJson, design, fontsError };
}

/** Writes a minimal block theme, its theme.json filled from the site's DESIGN.md. */
export async function writeBlockTheme(
	site: SiteAccess,
	{
		name,
		slug,
		description = `A custom block theme ${ SCAFFOLDED_BY_STUDIO }.`,
		layout,
	}: {
		name: string;
		slug: string;
		description?: string;
		layout?: { contentSize: string; wideSize: string };
	}
) {
	const themeDir = join( 'wp-content', 'themes', slug );
	const base = baseThemeJson();
	const filled = await themeJsonOf(
		site,
		themeDir,
		layout ? { ...base, settings: { ...base.settings, layout } } : base
	);
	for ( const folder of [ 'patterns', 'assets/fonts' ] ) {
		await site.files.mkdir( join( themeDir, folder ) );
	}
	const files: Array< [ string, string ] > = [
		[ 'style.css', renderStyleCss( name, slug, description ) ],
		[ 'theme.json', renderThemeJson( filled.themeJson ) ],
		[ 'functions.php', renderFunctionsPhp( name, slug ) ],
		[ 'templates/index.html', TEMPLATE_INDEX ],
		[ 'templates/single.html', TEMPLATE_SINGLE ],
		[ 'templates/page.html', TEMPLATE_PAGE ],
		[ 'templates/page-no-title.html', TEMPLATE_PAGE_NO_TITLE ],
		[ 'templates/archive.html', TEMPLATE_ARCHIVE ],
		[ 'templates/404.html', TEMPLATE_404 ],
		[ 'parts/header.html', PART_HEADER ],
		[ 'parts/footer.html', PART_FOOTER ],
	];
	await writeFiles( site, themeDir, files );
	return { ...filled, files };
}

async function writeFiles( site: SiteAccess, folder: string, files: Array< [ string, string ] > ) {
	for ( const [ relPath, content ] of files ) {
		await site.files.write( join( folder, relPath ), content );
	}
}

function renderFunctionsPhp( name: string, slug: string ): string {
	return `<?php
/**
 * ${ name } theme functions.
 *
 * @package ${ slug }
 */

add_action( 'wp_enqueue_scripts', function () {
	wp_enqueue_style(
		'${ slug }-style',
		get_parent_theme_file_uri( 'style.css' ),
		array(),
		wp_get_theme()->get( 'Version' )
	);
} );

add_action( 'after_setup_theme', function () {
	add_editor_style( 'style.css' );
} );
`;
}

function renderChildFunctionsPhp( name: string, slug: string, parentSlug: string ): string {
	return `<?php
/**
 * ${ name } child theme functions.
 *
 * @package ${ slug }
 */

add_action( 'wp_enqueue_scripts', function () {
	// Parents that enqueue their stylesheet via get_stylesheet_uri() would load
	// the child's near-empty style.css instead — enqueue the parent's directly.
	wp_enqueue_style(
		'${ parentSlug }-parent-style',
		get_template_directory_uri() . '/style.css',
		array(),
		wp_get_theme( get_template() )->get( 'Version' )
	);
	wp_enqueue_style(
		'${ slug }-style',
		get_stylesheet_directory_uri() . '/style.css',
		array( '${ parentSlug }-parent-style' ),
		wp_get_theme()->get( 'Version' )
	);
} );

add_action( 'after_setup_theme', function () {
	add_editor_style( 'style.css' );
} );
`;
}

const TEMPLATE_INDEX = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main"} -->
<main class="wp-block-group">
	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:query {"queryId":1,"query":{"perPage":10,"pages":0,"offset":0,"postType":"post","order":"desc","orderBy":"date","inherit":true}} -->
		<div class="wp-block-query">
			<!-- wp:post-template -->
				<!-- wp:post-title {"isLink":true,"level":2} /-->
				<!-- wp:post-date /-->
				<!-- wp:post-excerpt /-->
			<!-- /wp:post-template -->

			<!-- wp:query-pagination -->
				<!-- wp:query-pagination-previous /-->
				<!-- wp:query-pagination-numbers /-->
				<!-- wp:query-pagination-next /-->
			<!-- /wp:query-pagination -->

			<!-- wp:query-no-results -->
				<!-- wp:paragraph -->
				<p>No posts were found.</p>
				<!-- /wp:paragraph -->
			<!-- /wp:query-no-results -->
		</div>
		<!-- /wp:query -->
	</div>
	<!-- /wp:group -->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const TEMPLATE_SINGLE = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main"} -->
<main class="wp-block-group">
	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:post-title {"level":1} /-->
		<!-- wp:post-date /-->
		<!-- wp:post-featured-image /-->
	</div>
	<!-- /wp:group -->

	<!-- wp:post-content {"layout":{"type":"constrained"}} /-->

	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:post-comments-form /-->
	</div>
	<!-- /wp:group -->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const TEMPLATE_PAGE = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main"} -->
<main class="wp-block-group">
	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:post-title {"level":1} /-->
	</div>
	<!-- /wp:group -->

	<!-- wp:post-content {"layout":{"type":"constrained"}} /-->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const TEMPLATE_PAGE_NO_TITLE = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","className":"is-flush"} -->
<main class="wp-block-group is-flush">
	<!-- wp:post-content {"layout":{"type":"constrained"}} /-->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const TEMPLATE_ARCHIVE = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main"} -->
<main class="wp-block-group">
	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:query-title {"type":"archive"} /-->
		<!-- wp:term-description /-->

		<!-- wp:query {"queryId":1,"query":{"perPage":10,"pages":0,"offset":0,"postType":"post","order":"desc","orderBy":"date","inherit":true}} -->
		<div class="wp-block-query">
			<!-- wp:post-template -->
				<!-- wp:post-title {"isLink":true,"level":2} /-->
				<!-- wp:post-date /-->
				<!-- wp:post-excerpt /-->
			<!-- /wp:post-template -->

			<!-- wp:query-pagination -->
				<!-- wp:query-pagination-previous /-->
				<!-- wp:query-pagination-numbers /-->
				<!-- wp:query-pagination-next /-->
			<!-- /wp:query-pagination -->
		</div>
		<!-- /wp:query -->
	</div>
	<!-- /wp:group -->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const TEMPLATE_404 = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main"} -->
<main class="wp-block-group">
	<!-- wp:group {"layout":{"type":"constrained"}} -->
	<div class="wp-block-group">
		<!-- wp:heading {"level":1} -->
		<h1 class="wp-block-heading">Page not found</h1>
		<!-- /wp:heading -->

		<!-- wp:paragraph -->
		<p>The page you were looking for doesn't exist. Try a search instead.</p>
		<!-- /wp:paragraph -->

		<!-- wp:search {"label":"Search","showLabel":false,"buttonText":"Search"} /-->
	</div>
	<!-- /wp:group -->
</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const PART_HEADER = `<!-- wp:group {"layout":{"type":"constrained"}} -->
<div class="wp-block-group">
	<!-- wp:group {"layout":{"type":"flex","justifyContent":"space-between"},"style":{"spacing":{"padding":{"top":"var:preset|spacing|40","bottom":"var:preset|spacing|40"}}}} -->
	<div class="wp-block-group" style="padding-top:var(--wp--preset--spacing--40);padding-bottom:var(--wp--preset--spacing--40)">
		<!-- wp:site-title {"level":0} /-->
		<!-- wp:navigation /-->
	</div>
	<!-- /wp:group -->
</div>
<!-- /wp:group -->
`;

const PART_FOOTER = `<!-- wp:group {"layout":{"type":"constrained"},"style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50"}}}} -->
<div class="wp-block-group" style="padding-top:var(--wp--preset--spacing--50);padding-bottom:var(--wp--preset--spacing--50)">
	<!-- wp:group {"layout":{"type":"flex","justifyContent":"center"}} -->
	<div class="wp-block-group">
		<!-- wp:paragraph -->
		<p>©</p>
		<!-- /wp:paragraph -->
		<!-- wp:site-title {"isLink":false,"level":0} /-->
	</div>
	<!-- /wp:group -->
</div>
<!-- /wp:group -->
`;

export const scaffoldThemeTool = defineTool(
	'scaffold_theme',
	'Scaffolds a minimal block theme into the given site at wp-content/themes/<slug>/ and activates it by default. ' +
		'Drops in style.css (theme header, a reset zeroing the default block gap between top-level template sections, and default vertical padding on main that full-bleed templates opt out of with the is-flush class), ' +
		'theme.json (appearanceTools, a content/wide layout width, and root-padding-aware horizontal padding so content never touches the viewport edge), ' +
		'functions.php (frontend + editor style enqueue), default templates (index, single, page, archive, 404), ' +
		'a registered page-no-title template that wp_cli saves a page with when its content has its own h1, ' +
		'header/footer parts, and empty assets/fonts and patterns directories. ' +
		'The result holds the content of every file it wrote, so edit them without reading them first. ' +
		'When the site has a DESIGN.md, theme.json is filled from its tokens — palette, font families and sizes, spacing, rounded, and root, heading, link, button and form field styles under the same names — and its Google Fonts are downloaded to assets/fonts and declared in theme.json. ' +
		'Use when the user wants to start a new custom theme — the agent fills in design-specific content afterwards. ' +
		'Pass parentTheme to scaffold a child theme of an installed theme instead — required when customizing a third-party theme, whose files must never be edited directly. ' +
		'Block themes only; does not support classic (PHP template) themes. ' +
		'Fails if the target theme directory already exists. ' +
		'When the site is not running or activation fails, the scaffold still succeeds and the result reports the manual activation command.',
	{
		nameOrPath: Type.String( {
			description: 'The site name or filesystem path of the site to scaffold the theme into.',
		} ),
		name: Type.String( {
			description:
				'Display name of the theme (e.g. "Acme Studio"). Used in style.css Theme Name header.',
		} ),
		slug: Type.Optional(
			Type.String( {
				description:
					'Optional theme slug (lowercase letters, digits, dashes). Used as the directory name and text domain. Derived from the name when omitted.',
			} )
		),
		parentTheme: Type.Optional(
			Type.String( {
				description:
					"Slug of an installed theme to use as the parent (e.g. 'ollie'). When set, scaffolds a CHILD theme instead of a blank theme — templates, parts, patterns, theme.json settings, and styles inherit from the parent. Use to customize an installed third-party theme instead of editing its files (a theme update would wipe direct edits). The parent must already exist under wp-content/themes/.",
			} )
		),
		activate: Type.Optional(
			Type.Boolean( {
				description:
					'Whether to activate the theme after scaffolding via WP-CLI (`theme activate <slug>`). Defaults to true. Set to false to leave the theme inactive.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await openSite( context, args.nameOrPath );

			const trimmedName = args.name.trim();
			if ( ! trimmedName ) {
				throw new Error( 'Theme name must not be empty.' );
			}
			validateThemeName( trimmedName );

			const slug = ( args.slug ?? deriveSlug( trimmedName ) ).trim();
			if ( ! slug || ! /^[a-z0-9][a-z0-9-]*$/.test( slug ) ) {
				throw new Error(
					'Theme slug must contain only lowercase letters, digits and dashes, and start with a letter or digit.'
				);
			}

			const themesDir = join( 'wp-content', 'themes' );
			if ( ! ( await site.files.type( themesDir ) ) ) {
				throw new Error(
					`wp-content/themes directory not found in site: ${ site.resolve( themesDir ) }`
				);
			}

			// An empty parentTheme means "no parent" — models tend to send "" for
			// optional fields, and rejecting it as a bad slug nudges them into naming
			// the active theme as parent when they wanted a blank scaffold.
			const parentSlug = args.parentTheme?.trim() || undefined;
			if ( parentSlug !== undefined ) {
				if ( ! parentSlug || ! /^[a-z0-9][a-z0-9-]*$/.test( parentSlug ) ) {
					throw new Error(
						'Parent theme slug must contain only lowercase letters, digits and dashes, and start with a letter or digit.'
					);
				}
				if ( parentSlug === slug ) {
					throw new Error(
						'parentTheme must be different from the child theme slug. Pick a distinct slug for the child theme.'
					);
				}
				const parentStyleCssPath = join( themesDir, parentSlug, 'style.css' );
				if ( ! ( await site.files.type( parentStyleCssPath ) ) ) {
					throw new Error(
						`Parent theme '${ parentSlug }' is not installed at wp-content/themes/${ parentSlug }/.`
					);
				}
				const grandparentMatch = toText( await site.files.read( parentStyleCssPath ) ).match(
					/^[ \t/*#@]*Template:[ \t]*(\S+)/im
				);
				if ( grandparentMatch ) {
					throw new Error(
						`'${ parentSlug }' is itself a child theme of '${ grandparentMatch[ 1 ] }' — WordPress does not support grandchild themes. Use parentTheme: '${ grandparentMatch[ 1 ] }' instead.`
					);
				}
			}

			const themeDir = join( themesDir, slug );
			if ( await site.files.type( themeDir ) ) {
				throw new Error(
					`A theme already exists at wp-content/themes/${ slug }. Choose a different slug or remove the existing directory first.`
				);
			}

			let theme: Awaited< ReturnType< typeof writeBlockTheme > >;
			if ( parentSlug !== undefined ) {
				// A block child theme inherits templates, parts, patterns, theme.json
				// settings, and styles from the parent by path resolution — the child
				// only needs the three root files until the agent adds overrides.
				const filled = await themeJsonOf( site, themeDir, childThemeJson() );
				const files: Array< [ string, string ] > = [
					[ 'style.css', renderChildStyleCss( trimmedName, slug, parentSlug ) ],
					[ 'theme.json', renderThemeJson( filled.themeJson ) ],
					[ 'functions.php', renderChildFunctionsPhp( trimmedName, slug, parentSlug ) ],
				];
				await writeFiles( site, themeDir, files );
				theme = { ...filled, files };
			} else {
				theme = await writeBlockTheme( site, { name: trimmedName, slug } );
			}
			const { design, fontsError, files: themeFiles } = theme;

			const shouldActivate = args.activate ?? true;
			const activation = shouldActivate ? await activateTheme( site, slug ) : null;

			const summaryLines =
				parentSlug !== undefined
					? [
							`Child theme '${ trimmedName }' of '${ parentSlug }' scaffolded at wp-content/themes/${ slug }/.`,
							`Templates, parts, patterns, theme.json settings, and styles inherit from '${ parentSlug }'.`,
							'Override by creating files at the same relative path inside the child theme; put CSS and theme.json changes in the child, never in the parent.',
					  ]
					: [ `Block theme '${ trimmedName }' scaffolded at wp-content/themes/${ slug }/.` ];

			if ( design ) {
				summaryLines.push(
					`theme.json carries the DESIGN.md tokens under the same names (${ design.summary })${
						design.fontsUrl && ! fontsError
							? ', with its fonts downloaded to assets/fonts and declared as fontFace'
							: ''
					}. Edit it only for what DESIGN.md does not cover.`
				);
			}
			if ( fontsError ) {
				summaryLines.push(
					`Downloading the fonts failed (${ fontsError }): theme.json declares the font families without font files.`
				);
			}

			if ( ! activation ) {
				summaryLines.push( `Activate with: wp theme activate ${ slug }` );
			} else if ( activation.ok ) {
				summaryLines.push( `Activated: ${ activation.message }` );
			} else {
				summaryLines.push(
					`Activation skipped: ${ activation.message }`,
					`Activate manually with: wp theme activate ${ slug }`
				);
			}

			// A build changes the root files and the parts, and nearly never a template, so the
			// templates are named and not shown.
			let fontFilesLeftOut = false;
			const templates = themeFiles
				.map( ( [ relPath ] ) => relPath )
				.filter( ( relPath ) => relPath.startsWith( 'templates/' ) );
			const shownFiles = themeFiles
				.filter( ( [ relPath ] ) => ! templates.includes( relPath ) )
				.map( ( [ relPath, content ] ) => {
					if ( relPath !== 'theme.json' ) {
						return `\n<file path="${ relPath }">\n${ content }</file>`;
					}
					const shown = shownThemeJson( content );
					fontFilesLeftOut = shown.shortened;
					return `\n<file path="${ relPath }">\n${ shown.content }</file>`;
				} );
			if ( templates.length ) {
				summaryLines.push(
					'',
					`Templates it wrote, each the header part, the content and the footer part: ${ templates.join(
						', '
					) }. They need no change for most sites; Read one before you change it.`
				);
			}
			summaryLines.push(
				'',
				fontFilesLeftOut
					? 'The other files it wrote: Edit or overwrite them without reading them first, except theme.json, shown without its long fontFace lists. Change it with Edit, since overwriting it would lose the fonts.'
					: 'The other files it wrote, in full: Edit or overwrite them without reading them first.',
				...shownFiles
			);

			return textResult( summaryLines.join( '\n' ) );
		} catch ( error ) {
			throw new ToolError(
				`Failed to scaffold theme: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		title: () => __( 'Scaffold a theme' ),
		annotations: LOCAL_CHANGE,
		promptSnippet:
			"Scaffold a minimal block theme (style.css, theme.json, functions.php with frontend + editor enqueue, default templates and parts, empty assets/fonts and patterns dirs) into a site, activate it, and return every file's content; when the site has a DESIGN.md, theme.json is filled from its tokens under the same names and its Google Fonts are downloaded into the theme. Use as the first step when starting a new custom theme; the agent fills design-specific content afterwards. Pass parentTheme with an installed theme's slug to scaffold a child theme instead of editing that theme's files. Block themes only.",
	}
);

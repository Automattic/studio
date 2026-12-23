import { downloadThemeFonts } from '@studio/common/lib/theme-fonts';
import { parseDesignMd, themeJsonFromDesign, type ThemeJson } from '@studio/design-md';
import {
	directSection,
	drawOption,
	inTurn,
	openingWords,
	paintBrand,
	paintOpening,
	paintSection,
	pixels,
	sectionWords,
	settleBrand,
	writeConcepts,
	writePage,
	type Brand,
	type BrandTokens,
	type Concept,
	type DirectedSection,
	type FontManifest,
	type Identity,
	type LivePosts,
	type PageDraft,
} from '@studio/designer';
import { adapterCss, blocksFromHtml, roleSelectors } from '@studio/html-blocks';
import { __ } from '@wordpress/i18n';
import { Type, type Static } from 'typebox';
import { toText } from '@studio/agent/core/bytes';
import { designerCapabilities, type DesignSpend } from '@studio/agent/core/designer';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { join } from '@studio/agent/core/posix-path';
import {
	evalWithData,
	openSite,
	runSiteWpCli,
	type SiteAccess,
} from '@studio/agent/core/site-access';
import { defineTool, REMOTE_CHANGE, REMOTE_OVERWRITE, type ToolContext } from './define-tool';
import { textResult } from './utils';

const HEROES = 4;
const THEME_MARK = 'painted in WordPress Studio';
const ASSET = /assets\/(?=[a-z0-9][a-z0-9-]*\.(?:jpg|png)\b)/gu;

/** An opening, with the brand it was painted from. */
interface PaintedHero {
	concept: Concept;
	tokens: BrandTokens;
	fonts: FontManifest;
}

const heroFile = ( number: number ) => `hero-${ number }.png`;
const boardFile = ( number: number ) => `board-${ number }.jpg`;
const optionFile = ( number: number ) => `option-${ number }.jpg`;
const devicesFile = ( number: number ) => `devices-${ number }.jpg`;

interface SavedDesign {
	siteName: string;
	brief: string;
	pagePurpose: string;
	navigation: string[];
	/** The site's own design document, when its look stays. */
	keptDesignMd?: string;
	heroes: PaintedHero[];
}

/** The brand of the picked opening. */
interface SavedBrand extends Brand {
	hero: number;
}

interface SavedSection {
	id: string;
	name: string;
	footer: boolean;
	/** Its items are these posts of the site. */
	posts?: LivePosts;
	direction: DirectedSection;
}

/** The painting work kept between the steps, in a folder of the site. */
function workFolder( site: SiteAccess, { liveSite }: ToolContext ) {
	const folder = liveSite ? join( liveSite.drafts, 'painted-site' ) : '.design';
	const file = ( ...parts: string[] ) => join( folder, ...parts );
	return {
		path: ( ...parts: string[] ) => site.resolve( file( ...parts ) ),
		read: ( ...parts: string[] ) => site.files.read( file( ...parts ) ),
		write: ( name: string, content: string | Uint8Array ) =>
			site.files.write( file( name ), content ),
		has: async ( name: string ) => ( await site.files.type( file( name ) ) ) === 'file',
		remove: async ( name: string ) => {
			if ( await site.files.type( file( name ) ) ) {
				await site.files.remove( file( name ) );
			}
		},
		readJson: async < T >( name: string, missing: string ): Promise< T > => {
			if ( ( await site.files.type( file( name ) ) ) !== 'file' ) {
				throw new Error( missing );
			}
			return JSON.parse( toText( await site.files.read( file( name ) ) ) ) as T;
		},
		writeJson: ( name: string, value: unknown ) =>
			site.files.write( file( name ), JSON.stringify( value, null, '\t' ) + '\n' ),
	};
}

type WorkFolder = ReturnType< typeof workFolder >;

type SavedDraft = Omit< PageDraft, 'parts' > & {
	parts: Record<
		string,
		Omit< PageDraft[ 'parts' ][ string ], 'assets' > & {
			assets: { name: string; mediaType: string }[];
		}
	>;
};

async function keepDraft( work: WorkFolder, { pageCss, parts }: PageDraft, kept: Set< string > ) {
	const saved: SavedDraft = { pageCss, parts: {} };
	for ( const [ id, { assets, ...part } ] of Object.entries( parts ) ) {
		for ( const { name, bytes } of assets ) {
			if ( ! kept.has( name ) ) {
				await work.write( `asset-${ name }`, bytes );
				kept.add( name );
			}
		}
		saved.parts[ id ] = {
			...part,
			assets: assets.map( ( { name, mediaType } ) => ( { name, mediaType } ) ),
		};
	}
	await work.writeJson( 'page.json', saved );
}

async function readDraft( work: WorkFolder ): Promise< PageDraft | undefined > {
	if ( ! ( await work.has( 'page.json' ) ) ) {
		return undefined;
	}
	const { pageCss, parts } = await work.readJson< SavedDraft >( 'page.json', '' );
	const draft: PageDraft = { pageCss, parts: {} };
	for ( const [ id, part ] of Object.entries( parts ) ) {
		draft.parts[ id ] = {
			...part,
			assets: await Promise.all(
				part.assets.map( async ( asset ) => ( {
					...asset,
					bytes: await work.read( `asset-${ asset.name }` ),
				} ) )
			),
		};
	}
	return draft;
}

async function painting( context: ToolContext, nameOrPath: string ) {
	const site = await openSite( context, nameOrPath );
	const { caps, spend } = await designerCapabilities(
		context.host,
		( message ) => context.onProgress( message ),
		context.signal
	);
	return { site, work: workFolder( site, context ), caps, spend, started: Date.now() };
}

const spent = ( spend: DesignSpend, started: number ) =>
	`Used ${ spend.images } images, ${ spend.inputTokens } input and ${
		spend.outputTokens
	} output tokens, in ${ Math.round( ( Date.now() - started ) / 1000 ) } seconds.`;

const NO_OPENINGS = 'No openings yet: run paint_heroes first.';
const NO_SECTIONS = 'No sections yet: run paint_sections first.';
const NO_BRAND = 'No brand yet: run settle_brand with the picked opening first.';
const DESIGN_MD = 'DESIGN.md';

const readDesignMd = async ( site: SiteAccess ) =>
	( await site.files.type( DESIGN_MD ) ) === 'file'
		? toText( await site.files.read( DESIGN_MD ) )
		: undefined;

const pickedOpening = ( { heroes }: SavedDesign, number: number ) => {
	const hero = heroes[ number - 1 ];
	if ( ! hero ) {
		throw new Error( `There is no opening ${ number }: pick 1 to ${ heroes.length }.` );
	}
	return hero;
};

const wordsSchema = {
	headline: Type.String(),
	body: Type.Array( Type.String(), { description: 'Its sentences, one per paragraph.' } ),
	items: Type.Array( Type.Object( { title: Type.String(), text: Type.String() } ), {
		description: 'What it lists, such as services or dates. Empty when it lists nothing.',
	} ),
	actions: Type.Array( Type.String(), { description: 'Its button labels.' } ),
};

const nameOrPath = Type.String( { description: 'The site name or file system path.' } );

export const paintHeroesTool = defineTool(
	'paint_heroes',
	`A step of the work-of-art skill. Comes up with up to ${ HEROES } ideas for the business, and for each paints the board of a brand of its own (colors, type, buttons, people and places, logo, graphic devices, icons and textures), then the opening of the home page from that board. Takes several minutes. Returns the files of each and the preview, showing both, to pass to present_design_options.`,
	{
		nameOrPath,
		siteName: Type.String( { description: 'The business or site name, as it is written.' } ),
		brief: Type.String( {
			description:
				'What the business is, who it is for and what the user asked for, in their words, including any taste, color or typeface they stated.',
		} ),
		pagePurpose: Type.String( {
			description: 'What the home page is for, in a sentence.',
		} ),
		navigation: Type.Array( Type.String(), {
			description: 'The navigation links the opening carries, three to five short labels.',
		} ),
		headline: Type.String( {
			description: 'What the headline says. Each opening words it in its own way.',
		} ),
		body: Type.Array( Type.String(), { description: 'One or two sentences.' } ),
		actions: Type.Array( Type.String(), { description: 'Its button labels, one or two.' } ),
		facts: Type.Array( Type.String(), {
			description:
				'What an opening may also state, such as the place, the opening hours or a price. Only what the user gave.',
		} ),
		options: Type.Optional(
			Type.Union( [ Type.Literal( 1 ), Type.Literal( HEROES ) ], {
				description: `${ HEROES } for the user to pick from (the default), 1 when nobody is picking.`,
			} )
		),
		keepLook: Type.Optional(
			Type.Boolean( {
				description:
					'True when the user asked to keep the look in the DESIGN.md of the site: every opening stays in it, painted from one board. False otherwise.',
			} )
		),
		feedback: Type.Optional(
			Type.String( {
				description:
					'What the user asked for after seeing earlier openings. The new ones follow it and repeat none of the earlier ones.',
			} )
		),
		basedOn: Type.Optional(
			Type.Integer( {
				minimum: 1,
				description:
					'With feedback, the number of the earlier opening the user wants changed, when they name one. The new ones are variations of it.',
			} )
		),
	},
	async ( args, context ) => {
		const { site, work, caps, spend, started } = await painting( context, args.nameOrPath );
		const { siteName, brief, pagePurpose, navigation } = args;
		const keptDesignMd = args.keepLook ? await readDesignMd( site ) : undefined;
		if ( args.keepLook && ! keptDesignMd ) {
			throw new Error( 'The site has no DESIGN.md, so there is no look to keep.' );
		}
		const earlier =
			args.feedback && ( await work.has( 'design.json' ) )
				? await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS )
				: undefined;

		context.onProgress( 'Coming up with ideas for the opening…' );
		const concepts = await writeConcepts( caps, {
			count: args.options ?? HEROES,
			siteName,
			brief,
			navigation,
			words: {
				headline: [ args.headline ],
				body: args.body,
				actions: args.actions,
				supporting: args.facts,
			},
			designMd: keptDesignMd,
			feedback: args.feedback,
			earlier: earlier?.heroes.map( ( { concept } ) => concept ),
			basedOn: earlier && args.basedOn ? pickedOpening( earlier, args.basedOn ).concept : undefined,
		} );

		const total = concepts.length;
		const brandOf = async ( concept: Concept ) =>
			paintBrand( caps, { concept, siteName, brief, designMd: keptDesignMd } );
		const kept = keptDesignMd ? brandOf( concepts[ 0 ] ) : undefined;
		let boards = 0;
		let openings = 0;
		let failure: unknown;
		context.onProgress( `Painting ${ kept ? 'the brand board' : `${ total } brand boards` }…` );
		const attempts = await Promise.all(
			concepts.map( async ( concept ) => {
				try {
					const brand = await ( kept ?? brandOf( concept ) );
					if ( ! kept ) {
						context.onProgress( `Painted ${ ++boards } of ${ total } brand boards…` );
					}
					const image = await paintOpening( caps, { concept, brand, brief, siteName, navigation } );
					context.onProgress( `Painted ${ ++openings } of ${ total } openings…` );
					return { concept, brand, image, option: await drawOption( image, brand.board ) };
				} catch ( error ) {
					context.signal?.throwIfAborted();
					failure = error;
					return undefined;
				}
			} )
		);
		const painted = attempts.filter( ( attempt ) => attempt !== undefined );
		if ( ! painted.length ) {
			throw failure;
		}
		for ( const [ index, { brand, image, option } ] of painted.entries() ) {
			const number = index + 1;
			await work.write( heroFile( number ), image );
			await work.write( boardFile( number ), brand.board );
			await work.write( optionFile( number ), option );
			if ( brand.devices ) {
				await work.write( devicesFile( number ), brand.devices );
			} else {
				await work.remove( devicesFile( number ) );
			}
		}
		await work.writeJson( 'design.json', {
			siteName,
			brief,
			pagePurpose,
			navigation,
			keptDesignMd,
			heroes: painted.map( ( { concept, brand: { tokens, fonts } } ) => ( {
				concept,
				tokens,
				fonts,
			} ) ),
		} satisfies SavedDesign );
		await work.remove( 'brand.json' );
		await work.remove( 'sections.json' );
		await work.remove( 'page.json' );

		return textResult(
			[
				...painted.flatMap( ( { concept, brand }, index ) => {
					const number = index + 1;
					return [
						`Opening ${ number }: ${ concept.name }`,
						`  Idea: ${ concept.direction.slice( 0, 400 ).replace( /\s+/g, ' ' ) }`,
						`  File: ${ work.path( heroFile( number ) ) }`,
						`  Brand board: ${ work.path( boardFile( number ) ) }`,
						`  Preview: <!doctype html><body style="margin:0"><img src="${ work.path(
							optionFile( number )
						) }" style="display:block;width:100%"></body>`,
						...brand.unpainted.map( ( line ) => `  Left out of the board: ${ line }` ),
					];
				} ),
				...( failure
					? [
							`${ concepts.length - painted.length } more could not be painted: ${
								failure instanceof Error ? failure.message : String( failure )
							}`,
					  ]
					: [] ),
				'',
				spent( spend, started ),
			].join( '\n' )
		);
	},
	{
		title: () => __( 'Design creative directions' ),
		annotations: REMOTE_CHANGE,
		settlesPendingWork: true,
	}
);

export const settleBrandTool = defineTool(
	'settle_brand',
	'A step of the work-of-art skill. Makes the brand of the picked opening the brand of the site, and writes it down as DESIGN.md at the site root, in place of the current one unless the look is kept. The sections and the other pages follow it and its board.',
	{
		nameOrPath,
		hero: Type.Integer( {
			minimum: 1,
			description: 'The number of the picked opening, from paint_heroes.',
		} ),
	},
	async ( args, context ) => {
		const { site, work, caps } = await painting( context, args.nameOrPath );
		const { hero } = args;
		const design = await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS );
		const { tokens, fonts } = pickedOpening( design, hero );
		const brand = await settleBrand( caps, {
			tokens,
			fonts,
			opening: await work.read( heroFile( hero ) ),
			devices: ( await work.has( devicesFile( hero ) ) )
				? await work.read( devicesFile( hero ) )
				: undefined,
			siteName: design.siteName,
			designMd: design.keptDesignMd,
		} );
		await work.writeJson( 'brand.json', { hero, ...brand } satisfies SavedBrand );
		await work.remove( 'sections.json' );
		await work.remove( 'page.json' );
		if ( design.keptDesignMd ) {
			return textResult( 'Kept DESIGN.md as it was.' );
		}
		await site.files.write( DESIGN_MD, brand.siteDesignMd );
		return textResult( `Wrote ${ site.resolve( DESIGN_MD ) }.` );
	},
	{
		title: () => __( 'Set up brand' ),
		annotations: REMOTE_OVERWRITE,
	}
);

const sectionSchema = Type.Object( {
	id: Type.String( {
		pattern: '^[a-z][a-z0-9-]*$',
		description: 'A short lowercase id, unique on the page, such as "classes".',
	} ),
	name: Type.String( { description: 'Its name, such as "Classes".' } ),
	ask: Type.String( {
		description:
			'What the section is for: "the three class styles, each with who it suits". Not how it looks.',
	} ),
	...wordsSchema,
	postType: Type.String( {
		pattern: '^[\\w-]*$',
		description:
			'When its items are entries the site keeps, such as articles, products or events: their post type ("post", "product"). The page then lists them live, newest first; give the newest three to six as `items`, each with its real title and, as `text`, its date, its excerpt or nothing, and say in `ask` whether they have pictures. Empty for anything else.',
	} ),
	postCount: Type.Integer( {
		minimum: 0,
		description: 'How many of those entries the page lists. 0 without a post type.',
	} ),
	footer: Type.Optional(
		Type.Boolean( { description: 'True for the footer, the last section.' } )
	),
} );

function checkSections( sections: Static< typeof sectionSchema >[] ) {
	const ids = sections.map( ( section ) => section.id );
	if ( new Set( ids ).size !== ids.length || ids.includes( 'hero' ) ) {
		throw new Error( 'Give each section an id of its own, other than "hero".' );
	}
	if ( sections.findIndex( ( section ) => section.footer ) !== sections.length - 1 ) {
		throw new Error( 'End with the footer: the last section, and only it, has `footer: true`.' );
	}
}

async function sectionPainter( context: ToolContext, site: string, total: number ) {
	const { work, caps, spend, started } = await painting( context, site );
	const design = await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS );
	const { hero, tokens, designMd } = await work.readJson< SavedBrand >( 'brand.json', NO_BRAND );
	const identity: Identity = {
		tokens,
		designMd,
		brief: design.brief,
		board: await work.read( boardFile( hero ) ),
		hero: await pixels.jpeg( await pixels.decode( await work.read( heroFile( hero ) ) ) ),
	};
	let painted = 0;
	return {
		work,
		caps,
		design,
		identity,
		paint: async ( id: string, direction: DirectedSection ) => {
			const { painting: section } = await paintSection( caps, identity, direction );
			await work.write( `section-${ id }.png`, section );
			painted++;
			context.onProgress( `Painted ${ painted } of ${ total } sections…` );
		},
		result: ( sections: SavedSection[] ) =>
			textResult(
				[
					...sections.map(
						( { id, name } ) => `${ name }: ${ work.path( `section-${ id }.png` ) }`
					),
					'',
					spent( spend, started ),
				].join( '\n' )
			),
	};
}

export const paintSectionsTool = defineTool(
	'paint_sections',
	'A step of the work-of-art skill. Paints the sections of the home page below the picked opening, from the brand board and with exactly the words given. Replaces the sections painted before. Takes a few minutes. Continue with write_painted_page.',
	{
		nameOrPath,
		sections: Type.Array( sectionSchema, {
			minItems: 1,
			maxItems: 8,
			description: 'The sections in order, the footer last.',
		} ),
	},
	async ( args, context ) => {
		checkSections( args.sections );
		const { work, caps, design, identity, paint, result } = await sectionPainter(
			context,
			args.nameOrPath,
			args.sections.length
		);
		const directions: Promise< DirectedSection >[] = [];
		const sections = await inTurn(
			args.sections,
			async (
				{ id, name, ask, footer = false, postType, postCount, ...words },
				index
			): Promise< SavedSection > => {
				const posts = postType && postCount ? { type: postType, count: postCount } : undefined;
				// Each is designed knowing the ones above it, which are painted meanwhile.
				directions[ index ] = Promise.all( directions.slice( 0, index ) ).then( ( above ) =>
					directSection( caps, identity, {
						ask,
						above,
						pagePurpose: design.pagePurpose,
						words,
						posts,
					} )
				);
				const direction = await directions[ index ];
				await paint( id, direction );
				return { id, name, footer, posts, direction };
			}
		);
		await work.writeJson( 'sections.json', sections );
		await work.remove( 'page.json' );
		return result( sections );
	},
	{
		title: () => __( 'Design sections' ),
		annotations: REMOTE_CHANGE,
	}
);

export const repaintSectionsTool = defineTool(
	'repaint_sections',
	'A step of the work-of-art skill. Paints sections of the home page again with the design and words they have, when a painting came out wrong. The other sections stay.',
	{
		nameOrPath,
		ids: Type.Array( Type.String(), {
			minItems: 1,
			description: 'The ids given to paint_sections.',
		} ),
	},
	async ( args, context ) => {
		const { work, paint, result } = await sectionPainter(
			context,
			args.nameOrPath,
			args.ids.length
		);
		const saved = await work.readJson< SavedSection[] >( 'sections.json', NO_SECTIONS );
		const sections = saved.filter( ( { id } ) => args.ids.includes( id ) );
		if ( sections.length !== new Set( args.ids ).size ) {
			throw new Error(
				`The painted sections are: ${ saved.map( ( { id } ) => id ).join( ', ' ) }.`
			);
		}
		await inTurn( sections, ( { id, direction } ) => paint( id, direction ) );
		await work.remove( 'page.json' );
		return result( sections );
	},
	{
		title: () => __( 'Redesign sections' ),
		annotations: REMOTE_CHANGE,
	}
);

const headerPart = (
	navigation: string[]
) => `<!-- wp:group {"align":"full","style":{"spacing":{"padding":{"top":"24px","bottom":"24px","left":"5vw","right":"5vw"}}},"layout":{"type":"flex","justifyContent":"space-between"}} -->
<div class="wp-block-group alignfull" style="padding-top:24px;padding-right:5vw;padding-bottom:24px;padding-left:5vw"><!-- wp:site-title {"level":0} /-->

<!-- wp:navigation {"overlayMenu":"mobile"} -->
${ navigation
	.map( ( label ) => `<!-- wp:navigation-link ${ JSON.stringify( { label, url: '/' } ) } /-->` )
	.join( '\n' ) }
<!-- /wp:navigation --></div>
<!-- /wp:group -->
`;

const TEXT_WIDTH = '760px';

const pageTemplate = (
	content: string,
	width: string
) => `<!-- wp:template-part {"slug":"header"} /-->

<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"64px","bottom":"96px","left":"5vw","right":"5vw"}}},"layout":{"type":"constrained","contentSize":"${ width }"}} -->
<main class="wp-block-group" style="padding-top:64px;padding-right:5vw;padding-bottom:96px;padding-left:5vw">${ content }</main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer"} /-->
`;

const single = ( width: string ) => `<!-- wp:post-title {"level":1} /-->

<!-- wp:post-content {"layout":{"type":"constrained","contentSize":"${ width }"}} /-->`;

const LIST = `<!-- wp:query {"query":{"perPage":10,"inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->
<!-- wp:post-excerpt /-->
<!-- /wp:post-template -->

<!-- wp:query-pagination -->
<!-- wp:query-pagination-previous /-->
<!-- wp:query-pagination-next /-->
<!-- /wp:query-pagination --></div>
<!-- /wp:query -->`;

const functionsPhp = ( slug: string ) => `<?php
defined( 'ABSPATH' ) || exit;

$page_styles = function () {
	$file = 'assets/page.css';
	wp_enqueue_style( '${ slug }-page', get_theme_file_uri( $file ), array(), (string) filemtime( get_theme_file_path( $file ) ) );
};
// After WordPress's own layout and block styles, so the design's win.
add_action( 'wp_enqueue_scripts', $page_styles, 20 );
if ( is_admin() ) {
	add_action( 'enqueue_block_assets', $page_styles );
}

// Keeps the words as the design sets them, straight quotes and dashes included.
add_filter( 'run_wptexturize', '__return_false' );
`;

const PUBLISH_HOME = `kses_remove_filters();
$content = wp_slash( file_get_contents( $data['file'] ) );
$id = (int) get_option( 'page_on_front' );
if ( $id && 'page' === get_post_type( $id ) ) {
	$id = wp_update_post( array( 'ID' => $id, 'post_content' => $content, 'post_status' => 'publish' ), true );
} else {
	$id = wp_insert_post( array( 'post_type' => 'page', 'post_title' => 'Home', 'post_status' => 'publish', 'post_content' => $content ), true );
}
if ( is_wp_error( $id ) ) {
	WP_CLI::error( $id->get_error_message() );
}
update_option( 'show_on_front', 'page' );
update_option( 'page_on_front', $id );
echo $id;`;

// A folder for the theme that holds no other theme: a painted one is replaced by the next.
async function themeSlug( site: SiteAccess, siteName: string ): Promise< string > {
	const base =
		siteName
			.toLowerCase()
			.normalize( 'NFKD' )
			.replace( /\p{M}/gu, '' )
			.replace( /[^a-z0-9]+/g, '-' )
			.replace( /^-|-$/g, '' ) || 'painted-site';
	for ( let number = 1; ; number++ ) {
		const slug = number === 1 ? base : `${ base }-${ number }`;
		const folder = join( 'wp-content/themes', slug );
		if ( ! ( await site.files.type( folder ) ) ) {
			return slug;
		}
		const styles = join( folder, 'style.css' );
		if (
			( await site.files.type( styles ) ) === 'file' &&
			toText( await site.files.read( styles ) ).includes( THEME_MARK )
		) {
			return slug;
		}
	}
}

async function writeTheme(
	site: SiteAccess,
	slug: string,
	{ siteName, navigation }: SavedDesign,
	{ siteDesignMd }: SavedBrand,
	pageWidth: string
): Promise< string | undefined > {
	const folder = join( 'wp-content/themes', slug );
	const write = ( file: string, content: string ) =>
		site.files.write( join( folder, file ), content );
	const base: ThemeJson = {
		$schema: 'https://schemas.wp.org/wp/7.2/theme.json',
		version: 3,
		settings: { appearanceTools: true, layout: { contentSize: TEXT_WIDTH, wideSize: '1280px' } },
	};
	const look = parseDesignMd( siteDesignMd );
	let design = themeJsonFromDesign( look, base );
	let problem: string | undefined;
	if ( design?.fontsUrl ) {
		try {
			design = themeJsonFromDesign(
				look,
				base,
				await downloadThemeFonts( design.fontsUrl, folder, site.files.write )
			);
		} catch ( error ) {
			problem = `Downloading the fonts failed: ${
				error instanceof Error ? error.message : String( error )
			}`;
		}
	}
	const themeJson: ThemeJson = design?.themeJson ?? base;
	const name = siteName.replace( /[\p{Cc}*<>?]/gu, '' );
	const files: Record< string, string > = {
		'style.css': `/*\nTheme Name: ${ name }\nDescription: The ${ name } site, ${ THEME_MARK }.\nVersion: 1.0.0\nText Domain: ${ slug }\n*/\n`,
		'theme.json':
			JSON.stringify(
				{
					...themeJson,
					styles: {
						...( themeJson.styles as object | undefined ),
						spacing: { blockGap: '24px', padding: { top: '0px', bottom: '0px' } },
					},
				},
				null,
				'\t'
			) + '\n',
		'functions.php': functionsPhp( slug ),
		'templates/front-page.html':
			'<!-- wp:post-content {"align":"full","className":"page-sections","layout":{"type":"default"}} /-->\n\n<!-- wp:template-part {"slug":"footer"} /-->\n',
		'templates/index.html': pageTemplate( LIST, TEXT_WIDTH ),
		'templates/page.html': pageTemplate( single( pageWidth ), pageWidth ),
		'templates/single.html': pageTemplate( single( TEXT_WIDTH ), TEXT_WIDTH ),
		'parts/header.html': headerPart( navigation ),
	};
	for ( const [ file, content ] of Object.entries( files ) ) {
		await write( file, content );
	}
	return problem;
}

export const writePaintedPageTool = defineTool(
	'write_painted_page',
	"A step of the work-of-art skill. Writes the home page from its paintings as core blocks in a block theme of its own, checked against the paintings at five screen widths, then activates the theme and publishes the page as the site's home page, in place of the current one. Takes several minutes. When it fails after the page is written, call it again: it continues from there.",
	{ nameOrPath },
	async ( args, context ) => {
		const { site, work, caps, spend, started } = await painting( context, args.nameOrPath );
		const design = await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS );
		const brand = await work.readJson< SavedBrand >( 'brand.json', NO_BRAND );
		const { hero, tokens, fonts, designMd } = brand;
		const sections = await work.readJson< SavedSection[] >( 'sections.json', NO_SECTIONS );
		if ( ! ( await site.isRunning() ) ) {
			throw new Error( 'The site is not running: start it with site_start, then try again.' );
		}

		context.onProgress( `Writing ${ sections.length + 1 } sections from their paintings…` );
		const draft = await readDraft( work );
		const kept = new Set(
			Object.values( draft?.parts ?? {} ).flatMap( ( { assets } ) =>
				assets.map( ( { name } ) => name )
			)
		);
		let keeping = Promise.resolve();
		const page = await writePage( caps, {
			designMd,
			tokens,
			fonts,
			parts: [
				{
					id: 'hero',
					name: 'Opening',
					painting: await work.read( heroFile( hero ) ),
					words: openingWords(
						design.siteName,
						design.navigation,
						pickedOpening( design, hero ).concept.opening
					),
					opening: true,
					footer: false,
				},
				...( await Promise.all(
					sections.map( async ( { id, name, footer, posts, direction } ) => ( {
						id,
						name,
						painting: await work.read( `section-${ id }.png` ),
						words: sectionWords( direction ),
						posts,
						opening: false,
						footer,
					} ) )
				) ),
			],
			draft,
			keep: ( { pageCss, parts } ) => {
				const now = { pageCss, parts: { ...parts } };
				return ( keeping = keeping.then( () => keepDraft( work, now, kept ) ) );
			},
		} );

		context.onProgress( 'Writing the theme…' );
		const slug = await themeSlug( site, design.siteName );
		const folder = join( 'wp-content/themes', slug );
		const fontProblem = await writeTheme(
			site,
			slug,
			design,
			brand,
			/--container:\s*([\d.]+(?:px|rem))/u.exec( page.css )?.[ 1 ] ?? '1200px'
		);
		for ( const { name, bytes } of page.assets ) {
			await site.files.write( join( folder, 'assets/images', name ), bytes );
		}
		await site.files.write(
			join( folder, 'assets/page.css' ),
			`*,*::before,*::after{box-sizing:border-box}
img{max-width:100%}
.page-sections{margin-block:0}
:root :where(.page-sections,.wp-site-blocks>footer) :where(.is-layout-flow)>*,.page-sections>*,.wp-site-blocks>*{margin-block:0}
:where(.page-sections,.wp-site-blocks>footer) .wp-block-table :is(td,th){border:0;padding:0}
:where(.page-sections,.wp-site-blocks>footer) .wp-block-table thead{border:0}
${ adapterCss() }
${ roleSelectors( page.css.replace( ASSET, 'images/' ) ) }`
		);
		const themeUrl = (
			await evalWithData( site, "echo content_url( 'themes/' . $data['slug'] );", { slug } )
		).trim();
		const icons = new Map< string, string >();
		const blocksOf = ( html: string ) =>
			blocksFromHtml( html.replace( ASSET, `${ themeUrl }/assets/images/` ), {
				css: page.css,
				ink: tokens.color.foreground,
				saveIcon: ( svg ) => {
					const name = `icon-${ icons.size + 1 }.svg`;
					icons.set( name, svg );
					return `${ themeUrl }/assets/images/${ name }`;
				},
			} );
		const footerId = sections.at( -1 )!.id;
		const frozen = sections.filter(
			( { id, posts } ) =>
				posts && ! page.parts.find( ( part ) => part.id === id )?.html.includes( 'data-posts=' )
		);
		const homeBlocks = page.parts
			.filter( ( part ) => part.id !== footerId )
			.flatMap( ( part ) => blocksOf( part.html ) );
		const footerBlocks = page.parts
			.filter( ( part ) => part.id === footerId )
			.flatMap( ( part ) => blocksOf( part.html ) );
		for ( const [ name, svg ] of icons ) {
			await site.files.write( join( folder, 'assets/images', name ), svg );
		}

		context.onProgress( 'Making the blocks in the editor…' );
		const editor = { signIn: site.signIn, siteCertificate: site.siteCertificate };
		const home = await pageJobs.serializeBlocks( homeBlocks, site.url, editor );
		const footer = await pageJobs.serializeBlocks( footerBlocks, site.url, editor );
		await site.files.write( join( folder, 'parts/footer.html' ), footer + '\n' );
		await work.write( 'home.html', home );

		context.onProgress( 'Publishing the home page…' );
		await runSiteWpCli( site, [ 'theme', 'activate', slug ] );
		const output = await evalWithData( site, PUBLISH_HOME, { file: work.path( 'home.html' ) } );
		const id = output.trim().split( '\n' ).pop();
		const report = await pageJobs.validateBlocks( `${ home }\n${ footer }`, site.url, editor );
		await work.remove( 'page.json' );

		return textResult(
			[
				`Published the home page (page ${ id }) in the theme "${ slug }", at ${ site.resolve(
					folder
				) }.`,
				report.error
					? `The blocks could not be validated: ${ report.error }`
					: `Blocks: ${ report.validBlocks } of ${ report.totalBlocks } valid.`,
				'The styles of every section are in assets/page.css, on the classes the blocks carry. The footer is parts/footer.html. The other pages open with parts/header.html, whose links all go to "/" so far.',
				...( fontProblem ? [ fontProblem ] : [] ),
				...frozen.map(
					( { name, posts } ) =>
						`"${ name }" came out as fixed text: put a query loop of ${ posts!.count } ${
							posts!.type
						} entries in its place, with the same classes.`
				),
				...( page.left.length
					? [
							'Differences from the paintings the writer could not settle:',
							...page.left.map( ( line ) => `- ${ line }` ),
					  ]
					: [] ),
				'',
				spent( spend, started ),
			].join( '\n' )
		);
	},
	{
		title: () => __( 'Build home page' ),
		annotations: REMOTE_OVERWRITE,
		settlesPendingWork: true,
	}
);

/** The steps of the work-of-art skill, which need images and model calls. */
export const WORK_OF_ART_TOOLS = [
	paintHeroesTool,
	settleBrandTool,
	paintSectionsTool,
	repaintSectionsTool,
	writePaintedPageTool,
];

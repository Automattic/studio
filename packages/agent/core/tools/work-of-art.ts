import {
	directSection,
	drawOption,
	inTurn,
	brandProperties,
	checkSection,
	cutPicture,
	facesSaid,
	inPalette,
	onPresets,
	openingLayout,
	openingWords,
	paintBrand,
	paintOpening,
	paintPlate,
	paintSection,
	pixels,
	sectionWords,
	settleBrand,
	writeConcepts,
	type Brand,
	type BrandTokens,
	type Concept,
	type DirectedSection,
	type FontManifest,
	type Identity,
	type LivePosts,
} from '@studio/designer';
import { adapterCss, blockSelectors, blocksFromHtml } from '@studio/blocks-engine';
import { __ } from '@wordpress/i18n';
import { Type, type Static } from 'typebox';
import { toBase64, toText } from '@studio/agent/core/bytes';
import { importChatMedia } from '@studio/agent/core/chat-media';
import { answerDesign, askingTheAgent } from '@studio/agent/core/design-rounds';
import { designerCapabilities, THIS_AGENT, type DesignSpend } from '@studio/agent/core/designer';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { join } from '@studio/agent/core/posix-path';
import {
	evalWithData,
	openSite,
	runSiteWpCli,
	type SiteAccess,
} from '@studio/agent/core/site-access';
import {
	defineTool,
	REMOTE_CHANGE,
	REMOTE_OVERWRITE,
	REMOTE_READ,
	type ToolContext,
} from './define-tool';
import { deriveSlug, writeBlockTheme } from './scaffold-theme';
import { textResult } from './utils';

const HEROES = 4;
const THEME_MARK = 'painted in WordPress Studio';
const ASSET = /assets\/([a-z0-9][a-z0-9-]*\.(?:jpg|png))\b/gu;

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
	/** The provider whose design model the user picked. */
	designWith?: string;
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

async function painting(
	context: ToolContext,
	nameOrPath: string,
	{ picked, fresh }: { picked?: string; fresh?: boolean } = {}
) {
	const site = await openSite( context, nameOrPath );
	const work = workFolder( site, context );
	const saved =
		! fresh && ( await work.has( 'design.json' ) )
			? await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS )
			: undefined;
	const designWith = picked || saved?.designWith;
	const { caps, spend } = await designerCapabilities( context, designWith );
	return { site, work, caps, spend, started: Date.now(), saved, designWith };
}

const spent = ( spend: DesignSpend, started: number ) =>
	`Used ${ spend.images } images${
		spend.outputTokens
			? `, ${ spend.inputTokens } input and ${ spend.outputTokens } output tokens`
			: ''
	}, in ${ Math.round( ( Date.now() - started ) / 1000 ) } seconds.`;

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

export const designModelsTool = defineTool(
	'design_models',
	'A step of the work-of-art skill. Lists the models that can design the site, for the user to pick from when there is more than one.',
	{},
	async ( _args, { host } ) => {
		const models = ( await host.designModels?.() ) ?? [];
		if ( models.length + Number( Boolean( host.agentDesigns ) ) < 2 ) {
			return textResult( 'There is nothing to pick: leave `designWith` empty.' );
		}
		return textResult(
			[
				...models.map(
					( { id, label, provider } ) =>
						`- \`${ id }\`: ${ label }, from ${ provider }. ${
							id === 'wpcom'
								? 'Recommended: the model this way of designing was tuned with. Its calls use AI credits.'
								: `Its calls go through the user’s ${ provider } account.`
						}`
				),
				...( host.agentDesigns
					? [
							`- \`${ THIS_AGENT }\`: the model you run on, which the user picks in this app. You design the site yourself, on their plan here, and only the images use the account that makes them. Takes longer.`,
					  ]
					: [] ),
			].join( '\n' )
		);
	},
	{
		title: () => __( 'Check design models' ),
		annotations: REMOTE_READ,
	}
);

export const answerDesignTool = defineTool(
	'answer_design',
	'A step of the work-of-art skill. Answers the design questions paint_heroes, settle_brand or paint_sections came back with, and goes on with that step: it returns more questions, or what the step returns. Takes several minutes when it goes on to paint.',
	{
		answers: Type.Array(
			Type.Object( {
				question: Type.String( { description: 'Its id, such as "q3".' } ),
				answer: Type.String( { description: 'The JSON the question asks for, complete.' } ),
			} ),
			{ minItems: 1, description: 'An answer to every question of the step.' }
		),
	},
	( { answers }, context ) => answerDesign( answers, context ),
	{
		title: () => __( 'Design site' ),
		annotations: REMOTE_OVERWRITE,
		settlesPendingWork: true,
	}
);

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
		designWith: Type.Optional(
			Type.String( {
				description:
					'The id from design_models of the model the user picked. Empty when they were not asked, or with feedback, which stays with their pick.',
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
	askingTheAgent( async ( args, context ) => {
		const {
			site,
			work,
			caps,
			spend,
			started,
			saved: earlier,
			designWith,
		} = await painting( context, args.nameOrPath, {
			picked: args.designWith,
			fresh: ! args.feedback,
		} );
		const { siteName, brief, pagePurpose, navigation } = args;
		const keptDesignMd = args.keepLook ? await readDesignMd( site ) : undefined;
		if ( args.keepLook && ! keptDesignMd ) {
			throw new Error( 'The site has no DESIGN.md, so there is no look to keep.' );
		}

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
					const [ brand, layout ] = await Promise.all( [
						kept ?? brandOf( concept ),
						openingLayout( caps, { concept, siteName, navigation } ),
					] );
					if ( ! kept ) {
						context.onProgress( `Painted ${ ++boards } of ${ total } brand boards…` );
					}
					const image = await paintOpening( caps, {
						concept,
						brand,
						layout,
						brief,
						siteName,
						navigation,
					} );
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
			designWith,
			keptDesignMd,
			heroes: painted.map( ( { concept, brand: { tokens, fonts } } ) => ( {
				concept,
				tokens,
				fonts,
			} ) ),
		} satisfies SavedDesign );
		await work.remove( 'brand.json' );
		await work.remove( 'sections.json' );

		return textResult(
			[
				...painted.flatMap( ( { concept, brand }, index ) => {
					const number = index + 1;
					return [
						`Opening ${ number }: ${ concept.name }`,
						`  Idea: ${ concept.direction.slice( 0, 400 ).replace( /\s+/g, ' ' ) }`,
						`  File: ${ work.path( heroFile( number ) ) }`,
						`  Brand board: ${ work.path( boardFile( number ) ) }`,
						`  Preview: ${ work.path( optionFile( number ) ) }`,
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
	} ),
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
	askingTheAgent( async ( args, context ) => {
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
		if ( design.keptDesignMd ) {
			return textResult( 'Kept DESIGN.md as it was.' );
		}
		await site.files.write( DESIGN_MD, brand.siteDesignMd );
		return textResult( `Wrote ${ site.resolve( DESIGN_MD ) }.` );
	} ),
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
	'A step of the work-of-art skill. Paints the sections of the home page below the picked opening, from the brand board and with exactly the words given. Replaces the sections painted before. Takes a few minutes. Continue with prepare_page.',
	{
		nameOrPath,
		sections: Type.Array( sectionSchema, {
			minItems: 1,
			maxItems: 8,
			description: 'The sections in order, the footer last.',
		} ),
	},
	askingTheAgent( async ( args, context ) => {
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
		return result( sections );
	} ),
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
		return result( sections );
	},
	{
		title: () => __( 'Redesign sections' ),
		annotations: REMOTE_CHANGE,
	}
);

const TEXT_WIDTH = '760px';

// Sections that run edge to edge, as the home page's do.
const SECTIONS = `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->

<!-- wp:group {"tagName":"main","className":"is-flush"} -->
<main class="wp-block-group is-flush"><!-- wp:post-content {"align":"full","className":"page-sections","layout":{"type":"default"}} /--></main>
<!-- /wp:group -->

<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->
`;

const pageStyles = ( slug: string ) => `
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

// The design sizes the home page's images: dimensions written on them would change it.
$sized = function ( $add ) {
	return $add && ! is_front_page();
};
add_filter( 'wp_img_tag_add_width_and_height_attr', $sized );
add_filter( 'wp_img_tag_add_auto_sizes', $sized );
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
	const base = deriveSlug( siteName ) || 'painted-site';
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

async function writeTheme( site: SiteAccess, slug: string, siteName: string, pageWidth: string ) {
	const name = siteName.replace( /[\p{Cc}*<>?]/gu, '' );
	const { files, themeJson, fontsError } = await writeBlockTheme( site, {
		name,
		slug,
		description: `The ${ name } site, ${ THEME_MARK }.`,
		layout: { contentSize: TEXT_WIDTH, wideSize: pageWidth },
	} );
	const folder = join( 'wp-content/themes', slug );
	const [ , functions ] = files.find( ( [ file ] ) => file === 'functions.php' )!;
	for ( const [ file, content ] of [
		[ 'functions.php', functions + pageStyles( slug ) ],
		[ 'templates/front-page.html', SECTIONS ],
		[ 'templates/page-no-title.html', SECTIONS ],
	] ) {
		await site.files.write( join( folder, file ), content );
	}
	return { themeJson, fontsError };
}

const HEADER = 'header';
const plateFile = ( id: string ) => `plate-${ id }.jpg`;
const paintingFile = ( id: string, hero: number ) =>
	id === 'hero' ? heroFile( hero ) : `section-${ id }.png`;

/** The page being written, in the files the agent keeps in the work folder. */
async function pageInWork( context: ToolContext, nameOrPath: string ) {
	const site = await openSite( context, nameOrPath );
	const work = workFolder( site, context );
	const design = await work.readJson< SavedDesign >( 'design.json', NO_OPENINGS );
	const brand = await work.readJson< SavedBrand >( 'brand.json', NO_BRAND );
	const sections = await work.readJson< SavedSection[] >( 'sections.json', NO_SECTIONS );
	const source = async ( name: string ) => {
		if ( ! ( await work.has( `page/${ name }` ) ) ) {
			throw new Error( `Write ${ work.path( 'page', name ) } first.` );
		}
		return toText( await work.read( 'page', name ) );
	};
	return {
		site,
		work,
		design,
		brand,
		sections,
		html: ( id: string ) => source( `${ id }.html` ),
		css: async ( ids: string[] ) =>
			( await Promise.all( [ 'page', ...ids ].map( ( id ) => source( `${ id }.css` ) ) ) ).join(
				'\n'
			),
		/** The pictures some source shows, by name; none for one that was not cut. */
		pictures: async ( from: string ) =>
			new Map(
				await Promise.all(
					[ ...new Set( [ ...from.matchAll( ASSET ) ].map( ( match ) => match[ 1 ] ) ) ].map(
						async ( name ) =>
							[
								name,
								( await work.has( `page/assets/${ name }` ) )
									? await work.read( 'page/assets', name )
									: undefined,
							] as const
					)
				)
			),
	};
}

/** A picture for the model, small enough for a chat to keep one of every section. */
const jpegContent = ( bytes: Uint8Array ) => ( {
	type: 'image' as const,
	data: toBase64( bytes ),
	mimeType: 'image/jpeg',
} );

export const preparePageTool = defineTool(
	'prepare_page',
	'A step of the work-of-art skill. Prepares the painted home page to be written: paints each section again without its words, for its pictures to be cut from, and returns each painting and its plate, the copy without words, with what it holds, and the brand values to write it on. Takes a minute.',
	{ nameOrPath },
	async ( args, context ) => {
		const { work, design, brand, sections } = await pageInWork( context, args.nameOrPath );
		const { caps, spend } = await designerCapabilities( context, design.designWith );
		const started = Date.now();
		const parts = [
			{
				id: 'hero',
				name: 'Opening',
				words: openingWords(
					design.siteName,
					design.navigation,
					pickedOpening( design, brand.hero ).concept.opening
				),
				posts: undefined,
			},
			...sections.map( ( { id, name, posts, direction } ) => ( {
				id,
				name,
				words: sectionWords( direction ),
				posts,
			} ) ),
		];
		context.onProgress( 'Preparing the pictures…' );
		const said = await Promise.all(
			parts.map( async ( { id, name, words, posts } ) => {
				const file = paintingFile( id, brand.hero );
				const painting = await pixels.decode( await work.read( file ) );
				const plate = await paintPlate( caps, id, painting );
				if ( plate ) {
					await work.write( plateFile( id ), await pixels.jpeg( plate, 92 ) );
				} else {
					await work.remove( plateFile( id ) );
				}
				const text = [
					`## ${ name } (${ id })`,
					...( posts ? [ `Lists the site's posts live: ${ posts.type }:${ posts.count }` ] : [] ),
					words,
					`Its painting, ${ painting.width }x${ painting.height }px:`,
				].join( '\n' );
				return [
					{ type: 'text' as const, text },
					jpegContent( await pixels.jpeg( painting, 76 ) ),
					{
						type: 'text' as const,
						text: plate
							? 'Its plate, the same without its words:'
							: 'It has no plate: box its pictures clear of the words, "from" the painting.',
					},
					...( plate ? [ jpegContent( await pixels.jpeg( plate, 70 ) ) ] : [] ),
				];
			} )
		);
		return {
			content: [
				...said.flat(),
				...textResult(
					[
						`## Custom properties, already set\n${ brandProperties( brand.tokens ) }`,
						`## Typefaces, already loaded\n${ facesSaid( brand.tokens, brand.fonts ) }`,
						`Write the page in ${ work.path( 'page' ) }.`,
						spent( spend, started ),
					].join( '\n\n' )
				).content,
			],
		};
	},
	{
		title: () => __( 'Prepare home page' ),
		annotations: REMOTE_CHANGE,
	}
);

export const cutPicturesTool = defineTool(
	'cut_pictures',
	'A step of the work-of-art skill. Cuts the pictures of the home page out of its paintings, at twice their size, into page/assets. Returns the color the edges of each average, which its ground must match when the picture is to show no box.',
	{
		nameOrPath,
		pictures: Type.Array(
			Type.Object( {
				file: Type.String( {
					pattern: '^[a-z0-9][a-z0-9-]*\\.(jpg|png)$',
					description:
						'Its file name, starting with the section id: "hero-loaf.jpg". A .png only for crisp edges, such as a logo.',
				} ),
				section: Type.String( {
					description: 'The id of the section it is in; "hero" for the opening.',
				} ),
				from: Type.Union( [ Type.Literal( 'plate' ), Type.Literal( 'painting' ) ], {
					description:
						'"plate", the copy without words, for every photograph and illustration; "painting" for a mark that only the design holds, such as a logo.',
				} ),
				x: Type.Number(),
				y: Type.Number(),
				width: Type.Number(),
				height: Type.Number(),
			} ),
			{ minItems: 1, description: 'Each box is in the pixels of the painting.' }
		),
	},
	async ( args, context ) => {
		const { work, brand } = await pageInWork( context, args.nameOrPath );
		const sources = new Map< string, Promise< pixels.Pixels > >();
		const sourceOf = async ( section: string, from: string ) => {
			const file =
				from === 'plate' && ( await work.has( plateFile( section ) ) )
					? plateFile( section )
					: paintingFile( section, brand.hero );
			if ( ! ( await work.has( file ) ) ) {
				throw new Error( `There is no section "${ section }".` );
			}
			const source = sources.get( file ) ?? work.read( file ).then( pixels.decode );
			sources.set( file, source );
			return source;
		};
		return textResult(
			(
				await Promise.all(
					args.pictures.map( async ( { file, section, from, ...box } ) => {
						const { bytes, edge } = await cutPicture(
							await sourceOf( section, from ),
							box,
							file.endsWith( '.png' )
						);
						await work.write( `page/assets/${ file }`, bytes );
						return `assets/${ file }: edges ${ edge }`;
					} )
				)
			).join( '\n' )
		);
	},
	{
		title: () => __( 'Cut pictures' ),
		annotations: REMOTE_CHANGE,
	}
);

export const checkPageTool = defineTool(
	'check_page',
	'A step of the work-of-art skill. Draws sections of the home page as written so far. For each, returns the painting beside the section at 1280px wide, the section at 390, 768 and 1920px side by side, and what it measured at five widths.',
	{
		nameOrPath,
		ids: Type.Array( Type.String(), {
			minItems: 1,
			maxItems: 4,
			description: 'The section ids. "hero" is drawn with the header.',
		} ),
	},
	async ( args, context ) => {
		const { work, brand, html, css, pictures } = await pageInWork( context, args.nameOrPath );
		const checked = await Promise.all(
			args.ids.map( async ( id ) => {
				const ids = id === 'hero' ? [ HEADER, id ] : [ id ];
				const markup = ( await Promise.all( ids.map( html ) ) ).join( '\n' );
				const styles = await css( ids );
				const cut = await pictures( `${ markup }\n${ styles }` );
				const inlined = ( source: string ) =>
					source.replace( ASSET, ( match, name: string ) => {
						const bytes = cut.get( name );
						return bytes
							? `data:${ pixels.mediaTypeOf( bytes ) };base64,${ toBase64( bytes ) }`
							: match;
					} );
				const { beside, screens, findings } = await checkSection( pageJobs.renderDocument, {
					html: inlined( markup ),
					css: inlined( styles ),
					tokens: brand.tokens,
					fonts: brand.fonts,
					painting: await work.read( paintingFile( id, brand.hero ) ),
					signal: context.signal,
				} );
				const missing = [ ...cut ].filter( ( [ , bytes ] ) => ! bytes ).map( ( [ name ] ) => name );
				return [
					{
						type: 'text' as const,
						text: [
							`## ${ id }: the painting, then the section`,
							...findings,
							...( missing.length ? [ `Not cut yet: ${ missing.join( ', ' ) }` ] : [] ),
						].join( '\n' ),
					},
					jpegContent( beside ),
					jpegContent( screens ),
				];
			} )
		);
		return { content: checked.flat() };
	},
	{
		title: () => __( 'Check sections' ),
		annotations: REMOTE_CHANGE,
	}
);

export const publishPageTool = defineTool(
	'publish_page',
	"A step of the work-of-art skill. Turns the home page written in the page folder into core blocks in a block theme of its own, activates the theme and publishes the page as the site's home page, in place of the current one.",
	{ nameOrPath },
	async ( args, context ) => {
		const { site, work, design, brand, sections, html, css, pictures } = await pageInWork(
			context,
			args.nameOrPath
		);
		const { tokens } = brand;
		if ( ! ( await site.isRunning() ) ) {
			throw new Error( 'The site is not running: start it with site_start, then try again.' );
		}
		const footerId = sections.at( -1 )!.id;
		const ids = [ HEADER, 'hero', ...sections.map( ( { id } ) => id ) ];
		const markup = new Map(
			await Promise.all( ids.map( async ( id ) => [ id, await html( id ) ] as const ) )
		);
		const written = await css( ids );
		const cut = await pictures( `${ [ ...markup.values() ].join( '\n' ) }\n${ written }` );
		const missing = [ ...cut ].filter( ( [ , bytes ] ) => ! bytes ).map( ( [ name ] ) => name );
		if ( missing.length ) {
			throw new Error( `Cut these pictures first: ${ missing.join( ', ' ) }.` );
		}
		const { css: styles, moved } = inPalette( written, tokens );
		const designCss = `${ brandProperties( tokens ) }\n${ styles }`;

		context.onProgress( 'Writing the theme…' );
		const slug = await themeSlug( site, design.siteName );
		const folder = join( 'wp-content/themes', slug );
		const { themeJson, fontsError } = await writeTheme(
			site,
			slug,
			design.siteName,
			/--container:\s*([\d.]+(?:px|rem))/u.exec( styles )?.[ 1 ] ?? '1200px'
		);
		const pageCss = `*,*::before,*::after{box-sizing:border-box}
img{max-width:100%}
.page-sections{margin-block:0}
:root :where(.page-sections,.wp-site-blocks>:is(header,footer)) :where(.is-layout-flow)>*,.page-sections>*,.wp-site-blocks>*{margin-block:0}
:where(.page-sections,.wp-site-blocks>:is(header,footer)) .wp-block-table :is(td,th){border:0;padding:0}
:where(.page-sections,.wp-site-blocks>:is(header,footer)) .wp-block-table thead{border:0}
${ adapterCss() }
${ blockSelectors( onPresets( designCss, themeJson ) ) }`;
		await site.files.write(
			join( folder, 'assets/page.css' ),
			pageCss.replace( ASSET, 'images/$1' )
		);
		const themeUrl = (
			await evalWithData( site, "echo content_url( 'themes/' . $data['slug'] );", { slug } )
		).trim();

		context.onProgress( 'Adding the images to the media library…' );
		const sharedHtml = `${ markup.get( HEADER ) }${ markup.get( footerId ) }`;
		const assets = [ ...cut ].map( ( [ name, bytes ] ) => ( { name, bytes: bytes! } ) );
		const imported = assets.length ? await importChatMedia( context, args.nameOrPath, assets ) : [];
		const media = new Map< string, number >();
		const addresses = new Map< string, string >();
		for ( const [ index, { name, bytes } ] of assets.entries() ) {
			const image = imported[ index ];
			if ( image && 'url' in image ) {
				media.set( image.url, image.id );
				addresses.set( name, image.url );
			}
			// What a file of the theme shows comes with the theme.
			if (
				! addresses.has( name ) ||
				`${ pageCss }${ sharedHtml }`.includes( `assets/${ name }` )
			) {
				await site.files.write( join( folder, 'assets/images', name ), bytes );
			}
		}
		const icons = new Map< string, string >();
		const blocksOf = ( html: string, folderUrl: string, addressOf = new Map< string, string >() ) =>
			blocksFromHtml(
				html.replace(
					ASSET,
					( _, name: string ) => addressOf.get( name ) ?? `${ folderUrl }/${ name }`
				),
				{
					css: designCss,
					ink: tokens.color.foreground,
					media,
					saveIcon: ( svg ) => {
						const name = `icon-${ icons.size + 1 }.svg`;
						icons.set( name, svg );
						return `${ folderUrl }/${ name }`;
					},
				}
			);
		const frozen = sections.filter(
			( { id, posts } ) => posts && ! markup.get( id )!.includes( 'data-posts=' )
		);
		const homeBlocks = ids
			.filter( ( id ) => id !== HEADER && id !== footerId )
			.flatMap( ( id ) => blocksOf( markup.get( id )!, `${ themeUrl }/assets/images`, addresses ) );
		// A theme file has no address of the site in it, so the theme works wherever it goes.
		const shared = [ HEADER, footerId ].map( ( id ) =>
			blocksOf( markup.get( id )!, `/wp-content/themes/${ slug }/assets/images` )
		);
		for ( const [ name, svg ] of icons ) {
			await site.files.write( join( folder, 'assets/images', name ), svg );
		}

		context.onProgress( 'Making the blocks in the editor…' );
		const editor = { signIn: site.signIn, siteCertificate: site.siteCertificate };
		const home = await pageJobs.serializeBlocks( homeBlocks, site.url, editor );
		const [ header, footer ] = [
			await pageJobs.serializeBlocks( shared[ 0 ], site.url, editor ),
			await pageJobs.serializeBlocks( shared[ 1 ], site.url, editor ),
		];
		await site.files.write( join( folder, 'parts/header.html' ), header + '\n' );
		await site.files.write( join( folder, 'parts/footer.html' ), footer + '\n' );
		await work.write( 'home.html', home );

		context.onProgress( 'Publishing the home page…' );
		await runSiteWpCli( site, [ 'theme', 'activate', slug ] );
		const output = await evalWithData( site, PUBLISH_HOME, { file: work.path( 'home.html' ) } );
		const id = output.trim().split( '\n' ).pop();
		const report = await pageJobs.validateBlocks(
			`${ header }\n${ home }\n${ footer }`,
			site.url,
			editor
		);

		return textResult(
			[
				`Published the home page (page ${ id }) in the theme "${ slug }", at ${ site.resolve(
					folder
				) }.`,
				report.error
					? `The blocks could not be validated: ${ report.error }`
					: `Blocks: ${ report.validBlocks } of ${ report.totalBlocks } valid.`,
				'The styles of every section are in assets/page.css, on the classes the blocks carry; their colors, typefaces and text sizes come from theme.json. The images are in the media library. The header and footer, which every page has, are parts/header.html and parts/footer.html.',
				'Give the other designed pages the page-no-title template, whose sections run edge to edge as on the home page: a group with a ground class holds a group with the class "container".',
				...( fontsError ? [ `Downloading the fonts failed: ${ fontsError }` ] : [] ),
				...frozen.map(
					( { name, posts } ) =>
						`"${ name }" came out as fixed text: put a query loop of ${ posts!.count } ${
							posts!.type
						} entries in its place, with the same classes.`
				),
				...( moved.length
					? [ `Colors off the brand's palette were set as its nearest: ${ moved.join( '; ' ) }.` ]
					: [] ),
			].join( '\n' )
		);
	},
	{
		title: () => __( 'Publish home page' ),
		annotations: REMOTE_OVERWRITE,
		settlesPendingWork: true,
	}
);

/** The steps of the work-of-art skill, which need images and model calls. */
export const WORK_OF_ART_TOOLS = [
	designModelsTool,
	paintHeroesTool,
	settleBrandTool,
	paintSectionsTool,
	repaintSectionsTool,
	preparePageTool,
	cutPicturesTool,
	checkPageTool,
	publishPageTool,
];

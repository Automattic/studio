import { contrast, HEX } from '../colour';
import { servedWeights } from '../fonts';
import { askJson } from '../json';
import { solidifyTranslucentColours } from '../token-guards';
import { CONCEPT_TOKEN_INSTRUCTIONS } from '../token-prompt';
import { BANNED_TYPEFACES } from './concept-prompts';
import { tokensAt } from './document';
import { keptLook, type Concept } from './concepts';
import type { BrandTokens, FontManifest } from '../tokens';
import type { Capabilities } from '../types';

const SIZES = [ 'display', 'h1', 'h2', 'h3', 'body', 'small', 'nav', 'button' ];
const SPACES = [ 'canvasWidth', 'unit', 'gutter', 'sectionPadding', 'componentGap' ] as const;
const COLOURS = [ 'background', 'foreground', 'primary', 'primaryForeground' ] as const;
const PARTS = [ 'button', 'buttonOnContrast', 'link', 'rule', 'navigation' ] as const;
const READABLE = 4.5;
const CANVAS = 1536;

const slugOf = ( name: string ) =>
	name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-|-$/g, '' ) || 'colour';

function problemsOf( tokens: BrandTokens ): string[] {
	const { color, typography: type, spacing, shape, chrome, icons } = tokens ?? {};
	const faces = type?.fontFamilies;
	const hexes = COLOURS.filter( ( key ) => ! HEX.test( color?.[ key ] ) );
	const readable = ( ink: string, ground: string, said: string ) =>
		hexes.length || contrast( ink, ground ) >= READABLE
			? []
			: [ `${ said } must reach ${ READABLE }:1 contrast` ];
	const problem = ( wrong: unknown, said: string ) => ( wrong ? [ said ] : [] );
	return [
		...problem(
			! Array.isArray( color?.palette ) ||
				! color.palette.length ||
				! color.palette.every( ( entry ) => HEX.test( entry?.hex ) && entry.role ),
			'color.palette must list colours, each with a six-digit hex and a role'
		),
		...hexes.map( ( key ) => `color.${ key } must be a six-digit hex` ),
		...( hexes.length
			? []
			: [
					...readable( color.foreground, color.background, 'color.foreground on the background' ),
					...readable(
						color.primaryForeground,
						color.primary,
						'color.primaryForeground on primary'
					),
			  ] ),
		...problem(
			! [ faces?.display, faces?.body ].every( ( face ) => face?.family && Number( face.weight ) ),
			'typography.fontFamilies needs display and body, each with a family and a weight'
		),
		...SIZES.filter( ( size ) => typeof type?.fontSizes?.[ size ] !== 'number' ).map(
			( size ) => `typography.fontSizes.${ size } must be a number`
		),
		...problem(
			! type?.lineHeight || ! type.letterSpacing || ! type.casing,
			'typography needs lineHeight, letterSpacing and casing'
		),
		...SPACES.filter( ( space ) => typeof spacing?.[ space ] !== 'number' ).map(
			( space ) => `spacing.${ space } must be a number`
		),
		...problem( ! Array.isArray( spacing?.scale ), 'spacing.scale must be a list of numbers' ),
		...problem(
			typeof shape?.buttonRadius !== 'number' || typeof shape.cardRadius !== 'number',
			'shape needs buttonRadius and cardRadius numbers'
		),
		...PARTS.filter( ( part ) => ! chrome?.spec?.[ part ] ).map(
			( part ) => `chrome.spec.${ part } is required`
		),
		...problem( ! icons?.sizes, 'icons needs a style, a strokeWidth, corners, sizes and a color' ),
		...problem(
			typeof tokens?.imagery !== 'string' || typeof tokens.motifs !== 'string',
			'imagery and motifs are required sentences'
		),
		...problem( ! tokens?.premise?.trim(), 'premise is required, one or two sentences' ),
	];
}

/** The palette under slugs of its own, its ground, ink and accent named as every stylesheet names them. */
function namedPalette( { palette, background, foreground, primary }: BrandTokens[ 'color' ] ) {
	const roles = new Map( [
		[ foreground.toLowerCase(), 'text' ],
		[ background.toLowerCase(), 'background' ],
		[ primary.toLowerCase(), 'primary' ],
	] );
	const named = new Map< string, BrandTokens[ 'color' ][ 'palette' ][ number ] >();
	const slugs = new Set( roles.values() );
	const entries = [
		...palette,
		...[ ...roles ].map( ( [ hex, name ] ) => ( { slug: name, name, hex, role: name } ) ),
	];
	for ( const entry of entries ) {
		const hex = entry.hex.toLowerCase();
		if ( named.has( hex ) ) {
			continue;
		}
		const base = slugOf( entry.slug || entry.name );
		let slug = roles.get( hex ) ?? base;
		for ( let number = 2; ! roles.has( hex ) && slugs.has( slug ); number++ ) {
			slug = `${ base }-${ number }`;
		}
		slugs.add( slug );
		named.set( hex, { ...entry, name: entry.name || slug, slug, hex } );
	}
	return [ ...named.values() ];
}

const nearest = ( weight: number, weights: number[] ) =>
	weights.reduce( ( best, each ) =>
		Math.abs( each - weight ) < Math.abs( best - weight ) ? each : best
	);

/** The faces set in weights Google Fonts serves; a family it does not serve gives way to the other. */
async function servedFaces(
	caps: Capabilities,
	tokens: BrandTokens
): Promise< { tokens: BrandTokens; fonts: FontManifest } > {
	const { display, body, heading } = tokens.typography.fontFamilies;
	const [ displayWeights, bodyWeights ] = await Promise.all(
		[ display, body ].map( ( { family } ) => servedWeights( family, caps.signal ) )
	);
	const faces = {
		display: displayWeights.length ? display : { ...body, weight: display.weight },
		body: bodyWeights.length ? body : { ...display, weight: body.weight },
	};
	const served = {
		display: displayWeights.length ? displayWeights : bodyWeights,
		body: bodyWeights.length ? bodyWeights : displayWeights,
	};
	if ( ! served.display.length ) {
		throw new Error( `Google Fonts serves neither ${ display.family } nor ${ body.family }.` );
	}
	const set = ( role: 'display' | 'body', weight: number ) => ( {
		family: faces[ role ].family,
		weight: nearest( weight, served[ role ] ),
	} );
	const companion =
		heading && set( heading.family === display.family ? 'display' : 'body', heading.weight );
	const fontFamilies = {
		display: set( 'display', display.weight ),
		body: set( 'body', body.weight ),
		...( companion && { heading: companion } ),
	};
	const spec = { ...tokens.chrome.spec! };
	const roleOf = ( face: string ) => ( face === 'display' ? 'display' : 'body' );
	spec.button = {
		...spec.button,
		weight: set( roleOf( spec.button.face ), spec.button.weight ).weight,
	};
	spec.link = { ...spec.link, weight: set( roleOf( spec.link.face ), spec.link.weight ).weight };
	spec.navigation = {
		...spec.navigation,
		weight: set( roleOf( spec.navigation.face ), spec.navigation.weight ).weight,
	};
	const manifest = ( role: 'display' | 'body' ) => ( {
		family: fontFamilies[ role ].family,
		weights: [
			...new Set( [
				fontFamilies[ role ].weight,
				...( companion?.family === fontFamilies[ role ].family ? [ companion.weight ] : [] ),
				...[ spec.button, spec.link, spec.navigation ]
					.filter( ( part ) => roleOf( part.face ) === role )
					.map( ( part ) => part.weight ),
				...( role === 'body' ? [ 400, 700 ].filter( ( w ) => served.body.includes( w ) ) : [] ),
			] ),
		],
	} );
	return {
		tokens: {
			...tokens,
			typography: { ...tokens.typography, fontFamilies },
			chrome: { ...tokens.chrome, spec },
		},
		fonts: { display: manifest( 'display' ), body: manifest( 'body' ) },
	};
}

async function typeAsked(
	caps: Capabilities,
	{ fonts }: Concept,
	keepsLook: boolean
): Promise< string > {
	if ( ! fonts ) {
		return 'No font manifest was recorded; name the exact Google Fonts the direction describes.';
	}
	const roles = [ 'display', 'body' ] as const;
	const usable = await Promise.all(
		roles.map(
			async ( role ) =>
				( keepsLook || ! BANNED_TYPEFACES.includes( fonts[ role ].family ) ) &&
				( await servedWeights( fonts[ role ].family, caps.signal ) ).length > 0
		)
	);
	const kept = roles.filter( ( _, index ) => usable[ index ] );
	const dropped = roles.filter( ( _, index ) => ! usable[ index ] );
	return dropped.length
		? `The direction names ${ dropped
				.map( ( role ) => fonts[ role ].family )
				.join(
					' and '
				) }, which may not be used or Google Fonts does not serve. Choose the closest Google Font in the same spirit for the ${ dropped.join(
				' and the '
		  ) } role, a family Google Fonts serves by that exact name, none of these: ${ BANNED_TYPEFACES.join(
				', '
		  ) }.${ kept
				.map( ( role ) => ` Keep ${ fonts[ role ].family } as the ${ role } face exactly.` )
				.join( '' ) }`
		: `Font manifest, fixed: ${ roles
				.map(
					( role ) => `${ role } ${ fonts[ role ].family } ${ fonts[ role ].weights.join( '/' ) }`
				)
				.join( '; ' ) }.`;
}

/** The brand an idea implies, written down as the exact values every later step holds to. */
export async function settleTokens(
	caps: Capabilities,
	concept: Concept,
	brief: string,
	designMd?: string
): Promise< { tokens: BrandTokens; fonts: FontManifest } > {
	const answer = await askJson(
		caps,
		{
			operation: `tokens:${ concept.name }`,
			instructions: CONCEPT_TOKEN_INSTRUCTIONS + keptLook( designMd ),
			messages: [
				{
					role: 'user',
					content: `Approved direction "${ concept.name }":\n${
						concept.direction
					}\n\n${ await typeAsked( caps, concept, Boolean( designMd ) ) }${
						designMd
							? '\n\nThe sizes in the design document are for a page 1280px wide: copy them as they are, with a canvasWidth of 1280.'
							: ''
					}\n\nBusiness brief for context:\n${ brief }\n\nAlso return "premise" beside the other keys: one or two sentences on the idea behind the look and how it feels, true of every section and page of the site. Every later section is designed from it, so it describes nothing of the opening itself: not its layout, its words or its picture.`,
				},
			],
			maxTokens: 8000,
		},
		( value ) => {
			const read = solidifyTranslucentColours( value ) as BrandTokens;
			const problems = problemsOf( read );
			if ( problems.length ) {
				throw new Error( problems.join( '; ' ) );
			}
			return read;
		}
	);
	const tokens = tokensAt( answer, CANVAS );
	return servedFaces( caps, {
		...tokens,
		color: { ...tokens.color, palette: namedPalette( tokens.color ) },
		shape: { ...tokens.shape, borderWidth: tokens.shape.borderWidth ?? 1 },
	} );
}

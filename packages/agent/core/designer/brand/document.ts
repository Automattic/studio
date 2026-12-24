import { contrast, isLight } from '../colour';
import { designGrid, type BrandTokens } from '../tokens';
import { fluidSizes } from '../write/scale';
import { coloursByJob } from './palette';
import { casing, chromeFace, headingFace, typefaces } from './type';

const STEPS = [ 'xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl' ];

/** The text styles a page's sizes have another name for. */
const PAGE_SIZES: Record< string, 'h1' | 'button' > = { headline: 'h1', label: 'button' };

/** The tokens with every length as it is on a page `width` pixels wide. */
export function tokensAt( tokens: BrandTokens, width: number ): BrandTokens {
	const { spacing, shape, typography, chrome, icons } = tokens;
	const factor = width / spacing.canvasWidth;
	const scale = ( value: number ) => Math.round( value * factor );
	const each = < T extends object >( values: T ) =>
		Object.fromEntries(
			Object.entries( values ).map( ( [ key, value ] ) => [
				key,
				typeof value === 'number' ? scale( value ) : value,
			] )
		) as T;
	const spec = chrome.spec!;
	return {
		...tokens,
		typography: {
			...typography,
			fontSizes: each( typography.fontSizes ),
			scale: typography.scale?.map( scale ),
		},
		spacing: {
			...each( spacing ),
			scale: spacing.scale.map( scale ),
			headingGap: spacing.headingGap,
			grid: spacing.grid && { ...each( spacing.grid ), columns: spacing.grid.columns },
		},
		shape: { ...each( shape ), borderWidth: shape.borderWidth },
		chrome: {
			...chrome,
			spec: {
				...spec,
				button: {
					...spec.button,
					radius: scale( spec.button.radius ),
					paddingX: scale( spec.button.paddingX ),
					paddingY: scale( spec.button.paddingY ),
				},
				navigation: {
					...spec.navigation,
					size: scale( spec.navigation.size ),
					gap: scale( spec.navigation.gap ),
				},
			},
		},
		icons: icons && { ...icons, sizes: each( icons.sizes ) },
	};
}

function textStyles( { typography, chrome }: BrandTokens ) {
	const { fontSizes, lineHeight, letterSpacing, fontFamilies } = typography;
	const spec = chrome.spec!;
	const heading = ( level: number ) => ( {
		face: headingFace( typography, level ),
		leading: lineHeight.heading,
		tracking: letterSpacing.heading,
	} );
	const label = ( { face, weight }: { face: string; weight: number } ) => ( {
		face: { ...chromeFace( typography, face ), weight },
		leading: 1,
		tracking: letterSpacing.body,
	} );
	const copy = {
		face: fontFamilies.body,
		leading: lineHeight.body,
		tracking: letterSpacing.body,
	};
	const display = {
		face: fontFamilies.display,
		leading: lineHeight.display,
		tracking: letterSpacing.display,
	};
	return [
		{ name: 'display', size: fontSizes.display, ...display },
		{ name: 'headline', size: fontSizes.h1, ...heading( 1 ) },
		{ name: 'h2', size: fontSizes.h2, ...heading( 2 ) },
		{ name: 'h3', size: fontSizes.h3, ...heading( 3 ) },
		...( fontSizes.h4 ? [ { name: 'h4', size: fontSizes.h4, ...heading( 4 ) } ] : [] ),
		{ name: 'body', size: fontSizes.body, ...copy },
		{ name: 'small', size: fontSizes.small, ...copy },
		{ name: 'nav', size: fontSizes.nav, ...label( spec.navigation ) },
		{ name: 'label', size: fontSizes.button, ...label( spec.button ) },
	];
}

const clause = ( sentence: string ) => sentence.trim().replace( /\.$/u, '' );

/** The brand as a DESIGN.md: its tokens as front matter, then how to use them. */
export function designDocument( {
	name,
	tokens,
	fluid,
}: {
	name: string;
	tokens: BrandTokens;
	/** The sizes of a site's own document, which follow the screen as its pages' do. */
	fluid?: ReturnType< typeof fluidSizes >;
} ): string {
	const { color, typography, spacing, shape, chrome, icons, devices } = tokens;
	const spec = chrome.spec!;
	const { page, grounds, contrastGround, marks } = coloursByJob( tokens );
	const slugs = new Map( color.palette.map( ( { hex, slug } ) => [ hex.toLowerCase(), slug ] ) );
	const slugOf = ( hex: string | null | undefined ) => slugs.get( hex?.toLowerCase() ?? '' );
	const named = ( hex: string | null | undefined ) =>
		hex ? `\`${ slugOf( hex ) ?? hex }\`` : 'the ink of its ground';
	const value = ( hex: string ) =>
		JSON.stringify( slugOf( hex ) ? `{colors.${ slugOf( hex ) }}` : hex );
	const radii = [
		...new Set( [ spec.button.radius, shape.inputRadius ?? spec.button.radius, shape.cardRadius ] ),
	].sort( ( a, b ) => a - b );
	const radiusNames = new Map(
		radii.map( ( radius, index ) => [
			radius,
			radius === 0 ? 'none' : [ 'sm', 'md', 'lg' ][ index ],
		] )
	);
	const rounded = ( radius: number ) => `"{rounded.${ radiusNames.get( radius ) }}"`;
	const grid = designGrid( tokens );
	const padding = `${ spec.button.paddingY }px ${ spec.button.paddingX }px`;
	const button = ( fill: string, label: string ) => [
		`    backgroundColor: ${ value( fill ) }`,
		`    textColor: ${ value( label ) }`,
		'    typography: "{typography.label}"',
		`    rounded: ${ rounded( spec.button.radius ) }`,
		`    padding: ${ padding }`,
	];
	const rules =
		spec.rule.weight === 0
			? 'There are no rules; grounds meet edge to edge.'
			: spec.rule.opacity !== undefined
			? `Every rule and border is ${
					shape.borderWidth
			  }px in the ink of the ground it sits on at ${ Math.round(
					spec.rule.opacity * 100
			  ) }% opacity, never a full-strength line.`
			: `Rules and borders are ${ shape.borderWidth }px in ${ named(
					spec.rule.color ?? shape.borderColor
			  ) }.`;

	const frontMatter = [
		`name: ${ JSON.stringify( name ) }`,
		`theme: ${ isLight( color.background ) ? 'light' : 'dark' }`,
		'colors:',
		...color.palette.map( ( { slug, hex } ) => `  ${ slug }: "${ hex }"` ),
		'typography:',
		...textStyles( tokens ).flatMap( ( { name: style, size, face, leading, tracking } ) => [
			`  ${ style }:`,
			`    fontFamily: ${ JSON.stringify( face.family ) }`,
			`    fontSize: ${
				fluid ? `"${ fluid.text[ PAGE_SIZES[ style ] ?? ( style as 'body' ) ] }"` : `${ size }px`
			}`,
			`    fontWeight: ${ face.weight }`,
			`    lineHeight: ${ leading }`,
			`    letterSpacing: "${ tracking }em"`,
		] ),
		'rounded:',
		...radii.map( ( radius ) => `  ${ radiusNames.get( radius ) }: ${ radius }px` ),
		'spacing:',
		...spacing.scale
			.slice( 0, STEPS.length )
			.map( ( step, index ) => `  "${ STEPS[ index ] }": ${ step }px` ),
		`  gutter: ${ spacing.gutter }px`,
		`  section-padding: ${
			fluid ? `"${ fluid.sectionPadding }"` : `${ spacing.sectionPadding }px`
		}`,
		`  component-gap: ${ spacing.componentGap }px`,
		'components:',
		'  button-primary:',
		...button( spec.button.fill ?? color.background, spec.button.label ),
		'  button-on-contrast:',
		...button( spec.buttonOnContrast.fill ?? contrastGround.hex, spec.buttonOnContrast.label ),
		'  card:',
		`    backgroundColor: ${ value( color.surface ?? color.background ) }`,
		`    textColor: ${ value( color.foreground ) }`,
		`    rounded: ${ rounded( shape.cardRadius ) }`,
	];

	const sections: Array< [ string, ...string[] ] > = [
		[ 'Overview', tokens.premise ],
		[
			'Colors',
			[
				'| Token | Hex | Job | Ink on it |',
				'| --- | --- | --- | --- |',
				...grounds.map(
					( { slug, hex, role, ink } ) =>
						`| \`${ slug }\` | \`${ hex }\` | ${ role }${
							slug === page.slug ? ', most of the canvas' : ''
						} | ${ named( ink ) } |`
				),
				...marks.map(
					( { slug, hex, role } ) =>
						`| \`${ slug }\` | \`${ hex }\` | ${ role }, never a ground (${ contrast(
							hex,
							page.hex
						).toFixed( 1 ) }:1 on \`${ page.slug }\`) | |`
				),
			].join( '\n' ),
			`\`${ page.slug }\` is the default ground; a change of ground is the exception that gives a section weight. Ink follows the ground it sits on, not the page. \`primary\` goes on controls, links and marks in a small share.`,
		],
		[
			'Typography',
			`${ typefaces( typography ) }. The display headline is set in ${ casing(
				typography.casing.display
			) }, headings in ${ casing( typography.casing.headings ) }, navigation in ${ casing(
				typography.casing.nav
			) } and buttons in ${ casing( typography.casing.button ) }.`,
		],
		[
			'Layout',
			[ chrome.panels, chrome.groups, chrome.heads ].filter( Boolean ).join( ' ' ),
			`${
				fluid ? 'Text sizes and `section-padding` follow the screen; the other sizes' : 'Sizes'
			} are for a page ${ spacing.canvasWidth }px wide. Content runs ${ Math.round(
				grid.contentWidth
			) }px wide in ${ grid.columns } columns with ${
				grid.gap
			}px between them, centred inside \`gutter\`. Sections carry \`section-padding\` above and below; elements inside them are \`component-gap\` apart, and every other gap is a step of the scale.`,
		],
		[
			'Elevation & Depth',
			`${
				tokens.elevation
					? `Panels and cards lift on one shadow, \`${ tokens.elevation.shadow }\`; nothing else casts one.`
					: 'Nothing casts a shadow.'
			} ${ rules }`,
		],
		[
			'Shapes',
			radii.length === 1 && radii[ 0 ] === 0
				? 'Square corners everywhere: controls, panels and pictures.'
				: `Controls are rounded ${ spec.button.radius }px, panels and pictures ${ shape.cardRadius }px.`,
		],
		[
			'Components',
			`\`button-primary\`: ${ clause( chrome.button ) }. On \`${
				contrastGround.slug
			}\` it is \`button-on-contrast\`${
				spec.buttonOnContrast.border
					? `, outlined in ${ named( spec.buttonOnContrast.border ) }`
					: ''
			}. Links: ${ clause( chrome.link ) }. Navigation: ${ clause( chrome.navigation ) }.`,
		],
		[
			"Do's and Don'ts",
			[
				'- Do spend `primary` on controls and marks only.',
				"- Don't introduce a color, a typeface, a radius or a text size that is not in the front matter.",
				"- Don't let a gap fall between two steps of the spacing scale.",
			].join( '\n' ),
		],
		[ 'Imagery', tokens.imagery ],
		[
			'Devices',
			tokens.motifs,
			( devices ?? [] )
				.map( ( device ) => `- **${ device.name }**: ${ device.description } ${ device.use }` )
				.join( '\n' ),
		],
		...( icons
			? [
					[
						'Icons',
						`${ icons.style } icons at a ${ icons.strokeWidth }px stroke with ${
							icons.corners
						} corners in ${ named( icons.color ) }; ${ icons.sizes.inline }px beside body copy, ${
							icons.sizes.item
						}px beside a card title, ${ icons.sizes.feature }px alone.`,
					] as [ string, string ],
			  ]
			: [] ),
	];
	return `---\n${ frontMatter.join( '\n' ) }\n---\n\n${ sections
		.map( ( [ title, ...parts ] ) =>
			[ `## ${ title }`, ...parts.filter( Boolean ) ].join( '\n\n' )
		)
		.join( '\n\n' ) }\n`;
}

/** The document cut to its colours and the sections named, for a painter who draws one thing. */
export function documentPart( document: string, titles: readonly string[] ): string {
	const [ , frontMatter = '', body = document ] =
		/^---\n([\s\S]*?)\n---\n([\s\S]*)$/u.exec( document ) ?? [];
	const colours = /^colors:\n(?:[ \t]+.*\n?)*/mu.exec( frontMatter )?.[ 0 ] ?? '';
	const kept = body
		.split( /^(?=## )/mu )
		.filter( ( section ) =>
			[ 'Colors', ...titles ].includes( /^## (.*)/u.exec( section )?.[ 1 ].trim() ?? '' )
		);
	return `${ colours.trim() }\n\n${ kept.join( '' ).trim() }`;
}

import { parse, parseDocument } from 'yaml';

export type Style = Record< string, unknown >;
type Tokens = Record< string, unknown >;

export interface DesignTokens {
	name?: unknown;
	description?: unknown;
	colors?: Tokens;
	typography?: Record< string, Style >;
	rounded?: Tokens;
	spacing?: Tokens;
	components?: Record< string, Style >;
	imagery?: { filter?: unknown; overlay?: unknown };
}

export interface ThemeJson {
	settings?: Record< string, unknown >;
	styles?: Record< string, unknown >;
	[ key: string ]: unknown;
}

export interface ThemeJsonFromDesign {
	themeJson: ThemeJson;
	fontsUrl?: string;
	summary: string;
}

const SPACING_NAMES: Record< string, string > = {
	xs: 'Extra small',
	sm: 'Small',
	md: 'Medium',
	lg: 'Large',
	xl: 'Extra large',
};

export const titleCase = ( key: string ) =>
	key.replace( /[-_]+/g, ' ' ).replace( /\b\w/g, ( char ) => char.toUpperCase() );

const slugify = ( name: string ) =>
	name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' );

const dimension = ( value: unknown ) =>
	typeof value === 'number' ? `${ value }px` : String( value );

const plural = ( count: number, one: string, many: string ) =>
	`${ count } ${ count === 1 ? one : many }`;

/**
 * Splits the YAML front matter off a DESIGN.md document and parses it.
 * Throws when the document does not open with front matter or never closes it.
 */
export function parseDesignMd( design: string ): DesignTokens {
	const frontMatter = design.trimStart().match( /^---\r?\n([\s\S]*?)\r?\n---/ )?.[ 1 ];
	if ( ! frontMatter ) {
		if ( design.trimStart().startsWith( '---' ) ) {
			throw new Error(
				"The DESIGN.md draft's front matter is never closed — end the YAML block with a second --- line before the prose."
			);
		}
		throw new Error(
			'The DESIGN.md draft must start with YAML front matter, opening with a --- line.'
		);
	}
	return parse( frontMatter ) ?? {};
}

/** The first family of a CSS font-family list, unquoted. */
export function fontFamilyName( value: unknown ): string {
	return String( value ?? '' )
		.split( ',' )[ 0 ]
		.trim()
		.replace( /^["']|["']$/g, '' );
}

export function typographyStyles( tokens: DesignTokens ): Array< [ string, Style ] > {
	return Object.entries( tokens.typography ?? {} ).filter(
		( entry ): entry is [ string, Style ] => typeof entry[ 1 ] === 'object' && entry[ 1 ] !== null
	);
}

function fontFamilies( styles: Style[] ) {
	const families = new Map< string, { fallback: string; weights: Set< string > } >();
	for ( const style of styles ) {
		const [ first = '', ...rest ] = String( style.fontFamily ?? '' ).split( ',' );
		const family = fontFamilyName( first );
		if ( family ) {
			const entry = families.get( family ) ?? {
				fallback: rest.join( ',' ).trim() || 'sans-serif',
				weights: new Set< string >(),
			};
			entry.weights.add( String( style.fontWeight ?? 400 ) );
			families.set( family, entry );
		}
	}
	return families;
}

/** A Google Fonts stylesheet URL covering every family and weight the styles use. */
export function googleFontsUrl(
	styles: Style[],
	display: 'swap' | 'block' = 'swap'
): string | undefined {
	const query = [ ...fontFamilies( styles ) ]
		.filter(
			( [ family ] ) =>
				! [
					'serif',
					'sans-serif',
					'monospace',
					'cursive',
					'fantasy',
					'system-ui',
					'ui-serif',
					'ui-sans-serif',
					'ui-monospace',
					'ui-rounded',
					'emoji',
					'math',
					'fangsong',
				].includes( family.toLowerCase() )
		)
		.map(
			( [ family, { weights } ] ) =>
				`family=${ family.replace( / /g, '+' ) }:wght@${ [ ...weights ]
					.sort( ( a, b ) => Number( a ) - Number( b ) )
					.join( ';' ) }`
		)
		.join( '&' );
	return query ? `https://fonts.googleapis.com/css2?${ query }&display=${ display }` : undefined;
}

/**
 * Lays the DESIGN.md tokens over a base theme.json: palette, font families and sizes,
 * spacing, radii, and root, heading, link, button and form field styles, each under the DESIGN.md name.
 * `fontFaces` (theme.json fontFace entries keyed by family name) declares the font files
 * each family loads. Returns undefined when the tokens carry no colors.
 */
export function themeJsonFromDesign(
	tokens: DesignTokens,
	themeJson: ThemeJson,
	fontFaces: Record< string, object[] > = {}
): ThemeJsonFromDesign | undefined {
	const colors = Object.entries( tokens.colors ?? {} ).filter(
		( entry ): entry is [ string, string ] => typeof entry[ 1 ] === 'string'
	);
	if ( ! colors.length ) {
		return undefined;
	}

	const styles = typographyStyles( tokens );
	const spacing = Object.entries( tokens.spacing ?? {} );
	const rounded = tokens.rounded ?? {};
	const families = fontFamilies( styles.map( ( [ , style ] ) => style ) );

	const resolve = ( value: unknown ): string =>
		dimension( value ).replace(
			/\{(colors|spacing|rounded)\.([\w-]+)\}/g,
			( match, group: string, key: string ) => {
				if ( group === 'rounded' ) {
					return key in rounded ? dimension( rounded[ key ] ) : match;
				}
				return `var:preset|${ group === 'colors' ? 'color' : 'spacing' }|${ key }`;
			}
		);

	const typography = ( style: Style | undefined, withSize: boolean ) => {
		if ( ! style ) {
			return undefined;
		}
		const family = fontFamilyName( style.fontFamily );
		const sizeSlug = styles.find( ( [ , candidate ] ) => candidate === style )?.[ 0 ];
		return compact( {
			fontFamily: family && `var:preset|font-family|${ slugify( family ) }`,
			fontSize: withSize && style.fontSize !== undefined && `var:preset|font-size|${ sizeSlug }`,
			fontWeight: style.fontWeight !== undefined && String( style.fontWeight ),
			lineHeight: style.lineHeight !== undefined && String( style.lineHeight ),
			letterSpacing: style.letterSpacing !== undefined && dimension( style.letterSpacing ),
			textTransform: style.textTransform !== undefined && String( style.textTransform ),
		} );
	};

	const byName = Object.fromEntries( styles );
	const color = ( key: string ) =>
		tokens.colors?.[ key ] !== undefined && `var:preset|color|${ key }`;
	const button = tokens.components?.[ 'button-primary' ];
	const padding =
		button?.padding !== undefined ? String( button.padding ).trim().split( /\s+/ ) : [];
	const [ top, right = top, bottom = top, left = right ] = padding.map( resolve );
	const radius = button?.rounded !== undefined && resolve( button.rounded );
	const field = compact( {
		color: compact( { background: color( 'background' ), text: color( 'text' ) } ),
		border: compact( {
			width: '1px',
			style: 'solid',
			color: color( 'text' ),
			radius: radius && fieldRadius( radius ),
		} ),
		spacing: padding.length > 0 && { padding: { top, right, bottom, left } },
		typography: typography( byName.body, true ),
		':focus-visible': color( 'primary' ) && {
			outline: { color: color( 'primary' ), style: 'solid', width: '2px', offset: '2px' },
		},
	} );
	const labelFont = typography( byName.label, false )?.fontFamily;

	const settings = themeJson.settings ?? {};
	const result: ThemeJson = {
		...themeJson,
		settings: {
			...settings,
			color: {
				...( settings.color as object ),
				// WordPress's own presets would win over the design's of the same name.
				defaultPalette: false,
				palette: textFirst(
					colors.map( ( [ slug, value ] ) => ( {
						slug,
						color: value,
						name: titleCase( slug ),
					} ) )
				),
			},
			...( families.size && {
				typography: {
					...( settings.typography as object ),
					fontFamilies: [ ...families ].map( ( [ family, { fallback } ] ) => ( {
						slug: slugify( family ),
						name: family,
						fontFamily: `"${ family }", ${ fallback }`,
						...( fontFaces[ family ] && { fontFace: fontFaces[ family ] } ),
					} ) ),
					fontSizes: styles
						.filter( ( [ , style ] ) => style.fontSize !== undefined )
						.map( ( [ slug, style ] ) => ( {
							slug,
							size: dimension( style.fontSize ),
							name: titleCase( slug ),
						} ) ),
					defaultFontSizes: false,
				},
			} ),
			...( spacing.length && {
				spacing: {
					...( settings.spacing as object ),
					spacingSizes: spacing.map( ( [ slug, value ] ) => ( {
						slug,
						size: dimension( value ),
						name: SPACING_NAMES[ slug ] ?? titleCase( slug ),
					} ) ),
				},
			} ),
			...( Object.keys( rounded ).length && {
				custom: {
					...( settings.custom as object ),
					rounded: Object.fromEntries(
						Object.entries( rounded ).map( ( [ key, value ] ) => [ key, dimension( value ) ] )
					),
				},
			} ),
		},
		styles: {
			...themeJson.styles,
			color: compact( { background: color( 'background' ), text: color( 'text' ) } ),
			typography: typography( byName.body, true ),
			elements: compact( {
				heading: compact( {
					typography: typography( byName.headline ?? byName.heading ?? byName.display, false ),
				} ),
				link: color( 'primary' ) && { color: { text: color( 'primary' ) } },
				button:
					button &&
					compact( {
						color: compact( {
							background: button.backgroundColor !== undefined && resolve( button.backgroundColor ),
							text: button.textColor !== undefined && resolve( button.textColor ),
						} ),
						border: button.rounded !== undefined && { radius: resolve( button.rounded ) },
						spacing: padding.length > 0 && { padding: { top, right, bottom, left } },
						typography: typography( byName.label, true ),
					} ),
				textInput: field,
				select: field,
				// The family only: `label` also matches checkbox sentences such as the
				// comment form's consent line, which the label style's weight would bolden.
				label: labelFont && { typography: { fontFamily: labelFont } },
			} ),
		},
	};

	return {
		themeJson: result,
		fontsUrl: googleFontsUrl( styles.map( ( [ , style ] ) => style ) ),
		summary: [
			plural( colors.length, 'color', 'colors' ),
			plural( families.size, 'font family', 'font families' ),
			plural( styles.length, 'text style', 'text styles' ),
			plural( spacing.length, 'spacing step', 'spacing steps' ),
		].join( ', ' ),
	};
}

/**
 * WordPress prints a preset's class in palette order, and the `text` one, `has-text-color`,
 * is also on every block with a text color: a color listed before it would lose to it.
 */
function textFirst< T extends { slug?: unknown } >( palette: T[] ): T[] {
	return [ ...palette ].sort(
		( a, b ) => Number( b.slug === 'text' ) - Number( a.slug === 'text' )
	);
}

// A pill radius turns a textarea into a stadium that clips its text, so form
// fields cap the button's radius at 1.5rem.
function fieldRadius( radius: string ): string {
	const [ , size, unit ] = radius.match( /^(\d*\.?\d+)(px|r?em)?$/ ) ?? [];
	return size !== undefined && Number( size ) <= ( unit === 'px' ? 24 : 1.5 )
		? radius
		: `min(${ radius }, 1.5rem)`;
}

function luminance( color: string ): number {
	const hex = color.trim().match( /^#([0-9a-f]{6}|[0-9a-f]{3})/i )?.[ 1 ];
	if ( ! hex ) {
		return 0.5;
	}
	const full = hex.length === 3 ? [ ...hex ].map( ( digit ) => digit + digit ).join( '' ) : hex;
	const [ r, g, b ] = [ 0, 2, 4 ].map( ( start ) => {
		const channel = parseInt( full.slice( start, start + 2 ), 16 ) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ( ( channel + 0.055 ) / 1.055 ) ** 2.4;
	} );
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export interface DesignSheet {
	colors: Array< [ string, string ] >;
	/** primary, background and text first, then every other color once. */
	palette: Array< [ string, string ] >;
	background: string;
	text: string;
	primary: string;
	accent: string;
	/** The text or background color, whichever reads better on the surface. */
	ink: ( surface: string ) => string;
	styles: Array< [ string, Style ] >;
	display: Style;
	headline: Style;
	body: Style;
	label: Style;
	button: {
		backgroundColor: string;
		textColor: string;
		rounded: unknown;
		padding: unknown;
		typography: Style;
	};
}

/**
 * The roles a design-system sheet shows, picked from the tokens: the page colors,
 * the display/headline/body/label styles and the primary button.
 * Throws when the tokens carry fewer than two colors or no typography style.
 */
export function designSheet( tokens: DesignTokens ): DesignSheet {
	const colors = Object.entries( tokens.colors ?? {} ).filter(
		( entry ): entry is [ string, string ] => typeof entry[ 1 ] === 'string'
	);
	const styles = typographyStyles( tokens );
	if ( colors.length < 2 || ! styles.length ) {
		throw new Error(
			'The DESIGN.md front matter needs at least two colors, as quoted hex values (primary: "#c2552b"), and one typography style.'
		);
	}

	const named = ( key: string ) => colors.find( ( [ name ] ) => name === key )?.[ 1 ];
	const byLuminance = colors
		.map( ( [ , value ] ) => value )
		.sort( ( a, b ) => luminance( a ) - luminance( b ) );
	const background = named( 'background' ) ?? byLuminance[ byLuminance.length - 1 ];
	const text =
		named( 'text' ) ??
		( luminance( background ) > 0.2 ? byLuminance[ 0 ] : byLuminance[ byLuminance.length - 1 ] );
	const primary = named( 'primary' ) ?? colors[ 0 ][ 1 ];
	const ink = ( surface: string ) =>
		Math.abs( luminance( text ) - luminance( surface ) ) >=
		Math.abs( luminance( background ) - luminance( surface ) )
			? text
			: background;
	const seen = new Set< string >();
	const palette = (
		[ [ 'primary', primary ], [ 'background', background ], [ 'text', text ], ...colors ] as Array<
			[ string, string ]
		>
	 ).filter(
		( [ , value ] ) => ! seen.has( value.toLowerCase() ) && seen.add( value.toLowerCase() )
	);

	const styleNamed = ( name: string ) => styles.find( ( [ key ] ) => key.includes( name ) )?.[ 1 ];
	const display = styleNamed( 'display' ) ?? styles[ 0 ][ 1 ];
	const body = styleNamed( 'body' ) ?? styles[ styles.length - 1 ][ 1 ];
	const label = styleNamed( 'label' ) ?? body;

	const resolve = ( value: unknown ): unknown => {
		const reference = typeof value === 'string' ? value.match( /^\{([^}]+)\}$/ )?.[ 1 ] : undefined;
		return reference
			? reference
					.split( '.' )
					.reduce< unknown >( ( node, key ) => ( node as Style | undefined )?.[ key ], tokens )
			: value;
	};
	const button = tokens.components?.[ 'button-primary' ] ?? {};
	const buttonBackground = String( resolve( button.backgroundColor ) ?? primary );
	const buttonType = resolve( button.typography );

	return {
		colors,
		palette,
		background,
		text,
		primary,
		accent: palette[ 3 ]?.[ 1 ] ?? text,
		ink,
		styles,
		display,
		headline: styleNamed( 'headline' ) ?? display,
		body,
		label,
		button: {
			backgroundColor: buttonBackground,
			textColor: String( resolve( button.textColor ) ?? ink( buttonBackground ) ),
			rounded: resolve( button.rounded ) ?? 0,
			padding: resolve( button.padding ) ?? '14px 28px',
			typography: buttonType && typeof buttonType === 'object' ? ( buttonType as Style ) : label,
		},
	};
}

export interface DesignDrift {
	/**
	 * `style-font` is the font a theme.json style (body, heading, button) uses, and
	 * `style-color` a color it uses (background, text, button).
	 */
	kind: 'color' | 'font-family' | 'font-size' | 'spacing' | 'style-font' | 'style-color';
	slug: string;
	design: string;
	theme?: string;
	/** The site's value comes from the styles saved in the Site Editor, not theme.json. */
	siteEditor?: boolean;
}

export interface DesignFix {
	kind: DesignDrift[ 'kind' ];
	slug: string;
	to: 'theme' | 'design';
}

type Preset = { slug?: unknown; [ key: string ]: unknown };
type Tree = Record< string, unknown >;

const PRESET_LISTS: Record<
	Exclude< DesignDrift[ 'kind' ], 'style-font' | 'style-color' >,
	[ string, string, string ]
> = {
	color: [ 'color', 'palette', 'color' ],
	'font-family': [ 'typography', 'fontFamilies', 'fontFamily' ],
	'font-size': [ 'typography', 'fontSizes', 'size' ],
	spacing: [ 'spacing', 'spacingSizes', 'size' ],
};

// Where each style's font lives in theme.json `styles`, and the DESIGN.md
// typography styles themeJsonFromDesign draws it from.
const STYLE_FONTS: Record< string, { path: string[]; styles: string[] } > = {
	body: { path: [ 'typography', 'fontFamily' ], styles: [ 'body' ] },
	heading: {
		path: [ 'elements', 'heading', 'typography', 'fontFamily' ],
		styles: [ 'headline', 'heading', 'display' ],
	},
	button: { path: [ 'elements', 'button', 'typography', 'fontFamily' ], styles: [ 'label' ] },
};

// Where each style's color lives in theme.json `styles`, and the DESIGN.md token
// themeJsonFromDesign draws it from.
const STYLE_COLORS: Record< string, { path: string[]; token: string[] } > = {
	background: { path: [ 'color', 'background' ], token: [ 'colors', 'background' ] },
	text: { path: [ 'color', 'text' ], token: [ 'colors', 'text' ] },
	'button-background': {
		path: [ 'elements', 'button', 'color', 'background' ],
		token: [ 'components', 'button-primary', 'backgroundColor' ],
	},
	'button-text': {
		path: [ 'elements', 'button', 'color', 'text' ],
		token: [ 'components', 'button-primary', 'textColor' ],
	},
};

const STYLE_PATHS = { 'style-font': STYLE_FONTS, 'style-color': STYLE_COLORS };

function presetSlug( value: unknown, kind: 'color' | 'font-family' ): string | undefined {
	return String( value ?? '' ).match(
		new RegExp( `(?:var:preset\\|${ kind }\\||--wp--preset--${ kind }--)([\\w-]+)` )
	)?.[ 1 ];
}

const sameValue = ( a: unknown, b: unknown ) =>
	String( a ).replace( /\s+/g, '' ).toLowerCase() ===
	String( b ).replace( /\s+/g, '' ).toLowerCase();

const sameFamily = ( a: unknown, b: unknown ) =>
	fontFamilyName( a ).toLowerCase() === fontFamilyName( b ).toLowerCase();

const isStyleKind = ( kind: DesignDrift[ 'kind' ] ): kind is keyof typeof STYLE_PATHS =>
	kind in STYLE_PATHS;

// A style's color as a value: a palette reference resolves through the palette.
function colorValue( value: unknown, palette: Preset[] ): string | undefined {
	if ( typeof value !== 'string' ) {
		return undefined;
	}
	const slug = presetSlug( value, 'color' );
	const color = slug ? palette.find( ( preset ) => preset.slug === slug )?.color : value;
	return typeof color === 'string' ? color : undefined;
}

/**
 * The styles WordPress renders: theme.json with the styles saved in the Site Editor
 * (its user global styles, as WordPress stores them) laid over it. A preset list
 * saved for the theme replaces the theme's, and saved custom presets, such as
 * Font Library fonts, come first, so they win over a theme preset of the same slug.
 */
function withSavedStyles( themeJson: ThemeJson, saved?: ThemeJson | null ): ThemeJson {
	if ( ! saved ) {
		return themeJson;
	}
	let settings = themeJson.settings as Tree | undefined;
	for ( const [ group, list ] of Object.values( PRESET_LISTS ) ) {
		const origins = getIn( saved.settings, [ group, list ] ) as Tree | undefined;
		if ( Array.isArray( origins?.theme ) || Array.isArray( origins?.custom ) ) {
			settings = setIn(
				settings,
				[ group, list ],
				[
					...( Array.isArray( origins?.custom ) ? origins.custom : [] ),
					...( Array.isArray( origins?.theme )
						? origins.theme
						: presets( themeJson.settings, group, list ) ),
				]
			);
		}
	}
	const styles = mergeTrees( themeJson.styles, saved.styles );
	return { ...themeJson, ...( settings && { settings } ), ...( styles && { styles } ) };
}

function mergeTrees( base: unknown, over: unknown ): Tree | undefined {
	const isTree = ( value: unknown ): value is Tree =>
		typeof value === 'object' && value !== null && ! Array.isArray( value );
	if ( ! isTree( over ) ) {
		return isTree( base ) ? base : undefined;
	}
	if ( ! isTree( base ) ) {
		return over;
	}
	return Object.fromEntries(
		[ ...new Set( [ ...Object.keys( base ), ...Object.keys( over ) ] ) ].map( ( key ) => [
			key,
			isTree( base[ key ] ) && isTree( over[ key ] )
				? mergeTrees( base[ key ], over[ key ] )
				: over[ key ] ?? base[ key ],
		] )
	);
}

function presets( settings: unknown, group: string, list: string ): Preset[] {
	const value = ( settings as Record< string, Tree > | undefined )?.[ group ]?.[ list ];
	return Array.isArray( value ) ? value : [];
}

function getIn( tree: unknown, path: string[] ): unknown {
	return path.reduce< unknown >( ( node, key ) => ( node as Tree | undefined )?.[ key ], tree );
}

function setIn( tree: Tree | undefined, [ key, ...rest ]: string[], value: unknown ): Tree {
	return {
		...tree,
		[ key ]: rest.length ? setIn( tree?.[ key ] as Tree | undefined, rest, value ) : value,
	};
}

function unsetIn( tree: Tree | undefined, [ key, ...rest ]: string[] ): Tree | undefined {
	if ( ! tree || ! ( key in tree ) ) {
		return tree;
	}
	const { [ key ]: child, ...others } = tree;
	const kept = rest.length ? unsetIn( child as Tree | undefined, rest ) : undefined;
	return kept && Object.keys( kept ).length ? { ...others, [ key ]: kept } : others;
}

/**
 * Where a theme.json no longer matches the DESIGN.md it was generated from: every
 * palette color, font family, font size and spacing step that theme.json lacks
 * or sets to a different value (a font may have another slug, and the background
 * and text may differ in the palette when the site uses DESIGN.md's), every body,
 * heading or button style that uses another font, and every background, text or
 * button color that is neither the same palette slug nor the same value. A
 * theme.json that uses fewer than half of DESIGN.md's palette slugs wasn't
 * generated from it (e.g. the default theme before the design is built), so it has
 * no drift. With `saved`, the Site Editor's
 * styles, it compares the styles WordPress renders and marks the drifts they cause.
 */
export function designDrift(
	tokens: DesignTokens,
	base: ThemeJson,
	saved?: ThemeJson | null
): DesignDrift[] {
	const themeJson = withSavedStyles( base, saved );
	const expected = themeJsonFromDesign( tokens, {} )?.themeJson;
	const palette = presets( themeJson.settings, 'color', 'palette' );
	const colors = presets( expected?.settings, 'color', 'palette' );
	const shared = colors.filter( ( color ) =>
		palette.some( ( candidate ) => candidate.slug === color.slug )
	);
	if ( shared.length * 2 < colors.length ) {
		return [];
	}
	// The site's background and text: DESIGN.md has one token for each and its palette entry.
	const usedColor = ( slug: string ) => {
		const style = Object.values( STYLE_COLORS ).find(
			( { token } ) => token[ 0 ] === 'colors' && token[ 1 ] === slug
		);
		return style && colorValue( getIn( themeJson.styles, style.path ), palette );
	};
	const presetDrift = ( Object.keys( PRESET_LISTS ) as Array< keyof typeof PRESET_LISTS > ).flatMap(
		( kind ): DesignDrift[] => {
			const [ group, list, field ] = PRESET_LISTS[ kind ];
			const actual = presets( themeJson.settings, group, list );
			return presets( expected?.settings, group, list ).flatMap( ( preset ) => {
				const design = kind === 'font-family' ? String( preset.name ) : String( preset[ field ] );
				const match =
					actual.find( ( candidate ) => candidate.slug === preset.slug ) ??
					( kind === 'font-family'
						? actual.find( ( candidate ) => sameFamily( candidate.fontFamily, design ) )
						: undefined );
				const theme =
					match?.[ field ] === undefined
						? undefined
						: kind === 'font-family'
						? fontFamilyName( match[ field ] )
						: String( match[ field ] );
				const same =
					kind === 'font-family'
						? sameFamily( design, theme )
						: sameValue( design, theme ) ||
						  ( kind === 'color' && sameValue( design, usedColor( String( preset.slug ) ) ) );
				return theme !== undefined && same
					? []
					: [ { kind, slug: String( preset.slug ), design, theme } ];
			} );
		}
	);

	const families = [
		...presets( themeJson.settings, 'typography', 'fontFamilies' ),
		...presets( expected?.settings, 'typography', 'fontFamilies' ),
	];
	const familyName = ( value: unknown ) => {
		const slug = presetSlug( value, 'font-family' );
		const family = slug
			? families.find( ( candidate ) => candidate.slug === slug )?.fontFamily ?? slug
			: value;
		return fontFamilyName( family ) || undefined;
	};
	const styleDrift = Object.entries( STYLE_FONTS ).flatMap(
		( [ style, { path } ] ): DesignDrift[] => {
			const design = familyName( getIn( expected?.styles, path ) );
			const theme = familyName( getIn( themeJson.styles, path ) );
			return ! design || theme?.toLowerCase() === design.toLowerCase()
				? []
				: [ { kind: 'style-font', slug: style, design, theme } ];
		}
	);
	const colorDrift = Object.entries( STYLE_COLORS ).flatMap(
		( [ style, { path } ] ): DesignDrift[] => {
			const expectedColor = getIn( expected?.styles, path );
			const actualColor = getIn( themeJson.styles, path );
			const design = colorValue( expectedColor, colors );
			const theme = colorValue( actualColor, palette );
			const expectedSlug = presetSlug( expectedColor, 'color' );
			const sameSlug =
				expectedSlug !== undefined && expectedSlug === presetSlug( actualColor, 'color' );
			return ! design || sameSlug || sameValue( design, theme )
				? []
				: [ { kind: 'style-color', slug: style, design, theme } ];
		}
	);
	const savedInSiteEditor = ( { kind, slug }: DesignDrift ) => {
		if ( isStyleKind( kind ) ) {
			return getIn( saved?.styles, STYLE_PATHS[ kind ][ slug ].path ) !== undefined;
		}
		const [ group, list ] = PRESET_LISTS[ kind ];
		return [ 'theme', 'custom' ].some( ( origin ) => {
			const entries = getIn( saved?.settings, [ group, list, origin ] );
			return Array.isArray( entries ) && entries.some( ( preset: Preset ) => preset.slug === slug );
		} );
	};
	return [ ...presetDrift, ...styleDrift, ...colorDrift ].map( ( drift ) =>
		savedInSiteEditor( drift ) ? { ...drift, siteEditor: true } : drift
	);
}

/**
 * Takes the Site Editor's say off each drift it causes, once `themeJson` holds the
 * DESIGN.md values: a style it saved is removed, a theme preset it saved takes the
 * one `themeJson` has under that slug, and a custom preset of that slug is removed.
 */
export function applyThemeJsonToSavedStyles(
	saved: ThemeJson,
	themeJson: ThemeJson,
	drift: DesignDrift[]
): ThemeJson {
	let result: Tree = saved;
	for ( const { kind, slug, siteEditor } of drift ) {
		if ( ! siteEditor ) {
			continue;
		}
		if ( isStyleKind( kind ) ) {
			result = {
				...result,
				styles: unsetIn( result.styles as Tree | undefined, STYLE_PATHS[ kind ][ slug ].path ),
			};
			continue;
		}
		const [ group, list ] = PRESET_LISTS[ kind ];
		const preset = presets( themeJson.settings, group, list ).find(
			( entry ) => entry.slug === slug
		);
		const forOrigin = ( origin: string, entries: Preset[] ) =>
			origin === 'theme' && preset
				? entries.map( ( entry ) => ( entry.slug === slug ? preset : entry ) )
				: entries.filter( ( entry ) => entry.slug !== slug );
		for ( const origin of [ 'theme', 'custom' ] ) {
			const path = [ 'settings', group, list, origin ];
			const entries = getIn( result, path );
			if ( Array.isArray( entries ) ) {
				result = setIn( result, path, forOrigin( origin, entries ) );
			}
		}
	}
	return result;
}

/**
 * Writes the DESIGN.md value of each drift into theme.json: the preset DESIGN.md
 * generates replaces the one theme.json has under that slug, or is added; a style
 * gets DESIGN.md's font or color, adding the font's preset when theme.json lacks it.
 * `fontFaces` carries the downloaded font files of the families being written.
 */
export function applyDesignToThemeJson(
	tokens: DesignTokens,
	themeJson: ThemeJson,
	drift: DesignDrift[],
	fontFaces: Record< string, object[] > = {}
): ThemeJson {
	const expected = themeJsonFromDesign( tokens, {}, fontFaces )?.themeJson;
	let settings = { ...themeJson.settings } as Tree;
	let styles = themeJson.styles;
	const put = ( group: string, list: string, preset: Preset, replace: boolean ) => {
		const current = presets( settings, group, list );
		const index = current.findIndex( ( entry ) => entry.slug === preset.slug );
		if ( index === -1 || replace ) {
			const updated =
				index === -1
					? [ ...current, preset ]
					: current.map( ( entry, position ) => ( position === index ? preset : entry ) );
			settings = setIn(
				settings,
				[ group, list ],
				list === 'palette' ? textFirst( updated ) : updated
			);
		}
	};
	for ( const { kind, slug, design } of drift ) {
		if ( isStyleKind( kind ) ) {
			const { path } = STYLE_PATHS[ kind ][ slug ];
			styles = setIn( styles, path, getIn( expected?.styles, path ) );
			const family =
				kind === 'style-font' &&
				presets( expected?.settings, 'typography', 'fontFamilies' ).find(
					( preset ) => preset.name === design
				);
			if ( family ) {
				put( 'typography', 'fontFamilies', family, false );
			}
			continue;
		}
		const [ group, list ] = PRESET_LISTS[ kind ];
		const preset = presets( expected?.settings, group, list ).find(
			( entry ) => entry.slug === slug
		);
		if ( preset ) {
			put( group, list, preset, true );
		}
	}
	return { ...themeJson, settings, ...( styles && { styles } ) };
}

/**
 * Writes the theme.json value of each drift back into the DESIGN.md front matter,
 * leaving the rest of the document as written. A font moves to every typography
 * style using it, or for `style-font` to the styles that style is drawn from. A
 * `style-color` moves to the token it is drawn from, a component referencing the
 * DESIGN.md color of that value. Drifts theme.json has no value for are skipped.
 */
export function applyThemeToDesign( design: string, drift: DesignDrift[] ): string {
	const frontMatter = design.match( /^\s*---\r?\n([\s\S]*?)\r?\n---/ )?.[ 1 ];
	if ( frontMatter === undefined ) {
		return design;
	}
	const document = parseDocument( frontMatter );
	for ( const { kind, slug, design: value, theme } of drift ) {
		if ( theme === undefined ) {
			continue;
		}
		const tokens: DesignTokens = document.toJS();
		const typography = typographyStyles( tokens );
		if ( kind === 'style-color' ) {
			const { token } = STYLE_COLORS[ slug ];
			const named =
				token[ 0 ] === 'components' &&
				Object.entries( tokens.colors ?? {} ).find( ( [ , color ] ) =>
					sameValue( color, theme )
				)?.[ 0 ];
			document.setIn( token, named ? `{colors.${ named }}` : theme );
		} else if ( kind === 'color' ) {
			document.setIn( [ 'colors', slug ], theme );
		} else if ( kind === 'spacing' ) {
			document.setIn( [ 'spacing', slug ], theme );
		} else if ( kind === 'font-size' ) {
			document.setIn( [ 'typography', slug, 'fontSize' ], theme );
		} else {
			for ( const [ name, style ] of typography ) {
				if (
					fontFamilyName( style.fontFamily ) === value &&
					( kind === 'font-family' || STYLE_FONTS[ slug ].styles.includes( name ) )
				) {
					// Reuse the stack of a style already using the theme's font, so its
					// fallback comes along.
					const stack = typography.find(
						( [ , other ] ) => fontFamilyName( other.fontFamily ) === theme
					)?.[ 1 ].fontFamily;
					document.setIn(
						[ 'typography', name, 'fontFamily' ],
						stack ?? String( style.fontFamily ).replace( value, theme )
					);
				}
			}
		}
	}
	return design.replace( frontMatter, () =>
		document.toString( { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE' } ).replace( /\n$/, '' )
	);
}

function compact< T extends Record< string, unknown > >( object: T ): Partial< T > | undefined {
	const entries = Object.entries( object ).filter(
		( [ , value ] ) =>
			value !== undefined &&
			value !== false &&
			value !== '' &&
			! ( typeof value === 'object' && value !== null && ! Object.keys( value ).length )
	);
	return entries.length ? ( Object.fromEntries( entries ) as Partial< T > ) : undefined;
}

export { themeJsonDesign } from './theme-json';

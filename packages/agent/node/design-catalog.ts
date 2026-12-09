/// <reference types="vite/client" />

/**
 * Trunk's design catalogs: artistic directions (a site's look) and layout
 * concepts (its page structure), one markdown file per entry. A new block
 * theme gets looks to choose from and a layout, drawn at random, so one site
 * differs from the next.
 */
export interface DesignEntry {
	name: string;
	description: string;
	details: string;
	/** A look's theme.json values: its palette, the colors' roles, and its type. */
	theme?: LookTheme;
}

interface LookType {
	/** A CSS font family list, the font first. */
	font: string;
	size: string;
	lineHeight: string;
	weight?: string;
	letterSpacing?: string;
	textTransform?: string;
}

export interface LookTheme {
	/** Color names to hex values; the roles name colors of it. */
	palette: Record< string, string >;
	background: string;
	text: string;
	button: string;
	buttonText: string;
	link: string;
	headings: LookType;
	body: LookType;
}

// The files' text, bundled with the code.
const files = {
	directions: import.meta.glob< string >( './design-catalog/directions/*.md', {
		query: '?raw',
		import: 'default',
		eager: true,
	} ),
	layouts: import.meta.glob< string >( './design-catalog/layouts/*.md', {
		query: '?raw',
		import: 'default',
		eager: true,
	} ),
};

function parseEntry( contents: string ): DesignEntry | undefined {
	const match = contents.match( /^---\n([\s\S]*?)\n---\n([\s\S]*)$/ );
	// Each frontmatter value is a JSON string.
	const field = ( key: string ) => {
		const value = match?.[ 1 ].match( new RegExp( `^${ key }: (".*")$`, 'm' ) )?.[ 1 ];
		return value ? String( JSON.parse( value ) ) : undefined;
	};
	const [ title, description ] = [ field( 'title' ), field( 'description' ) ];
	const theme = match?.[ 1 ].match( /^theme: (\{.*\})$/m )?.[ 1 ];
	// The body says what to build; its Avoid line, a list of what to leave out,
	// stays in the catalog.
	const details = match?.[ 2 ]
		.split( '\n' )
		.filter( ( line ) => ! /^(\*\*)?Avoid(\*\*)?:/.test( line ) )
		.join( '\n' )
		.trim();
	return title && description && details
		? { name: title, description, details, ...( theme && { theme: JSON.parse( theme ) } ) }
		: undefined;
}

export function designCatalog( kind: 'directions' | 'layouts' ): DesignEntry[] {
	return Object.entries( files[ kind ] )
		.filter( ( [ file ] ) => ! file.endsWith( '/README.md' ) )
		.sort( ( [ a ], [ b ] ) => a.localeCompare( b ) )
		.map( ( [ , contents ] ) => parseEntry( contents ) )
		.filter( ( entry ): entry is DesignEntry => !! entry );
}

// The looks a new theme gets to choose from.
const LOOK_OPTIONS = 3;

/**
 * Different looks to choose from and one layout, drawn at random; the look
 * named `first`, when the catalog has it, comes first.
 */
export function drawDesign( random: () => number = Math.random, first?: string ) {
	const draw = ( entries: DesignEntry[], count: number ) =>
		Array.from(
			{ length: Math.min( count, entries.length ) },
			() => entries.splice( Math.floor( random() * entries.length ), 1 )[ 0 ]
		);
	const directions = designCatalog( 'directions' );
	const named = directions.findIndex(
		( look ) => look.name.toLowerCase() === first?.trim().toLowerCase()
	);
	const chosen = named < 0 ? [] : directions.splice( named, 1 );
	return {
		looks: [ ...chosen, ...draw( directions, LOOK_OPTIONS - chosen.length ) ],
		layout: draw( designCatalog( 'layouts' ), 1 )[ 0 ],
	};
}

/**
 * A look as theme.json settings and styles: its colors as palette presets
 * named by role, as Twenty Twenty-Five names them (base, contrast, accent-N),
 * so retuning a color keeps its slug true; its fonts as font family presets,
 * whose files Studio fetches; a type scale from the look's body size to its
 * h1 size, and a spacing scale, with Twenty Twenty-Five's slugs; and the
 * colors and type of the page, its headings, links and buttons, and the
 * site title, by those presets.
 */
export function lookThemeJson( theme: LookTheme ) {
	const names = Object.keys( theme.palette );
	const accents = names.filter( ( name ) => name !== theme.background && name !== theme.text );
	const slugOf = ( name: string ) =>
		name === theme.background
			? 'base'
			: name === theme.text
			? 'contrast'
			: `accent-${ accents.indexOf( name ) + 1 }`;
	const color = ( name: string ) => `var:preset|color|${ slugOf( name ) }`;
	const fonts = [ ...new Set( [ theme.headings.font, theme.body.font ] ) ];
	const fontSlug = ( font: string ) =>
		fonts.length === 1 ? 'body' : font === theme.headings.font ? 'heading' : 'body';
	const type = ( { font, size, lineHeight, weight, letterSpacing, textTransform }: LookType ) => ( {
		fontFamily: `var:preset|font-family|${ fontSlug( font ) }`,
		fontSize: size,
		lineHeight,
		...( weight && { fontWeight: weight } ),
		...( letterSpacing && { letterSpacing } ),
		...( textTransform && { textTransform } ),
	} );
	const { fontSize: display, ...heading } = type( theme.headings );
	const fontSizes = [
		[ 'small', 'Small', '0.875rem' ],
		[ 'medium', 'Medium', theme.body.size ],
		[ 'large', 'Large', 'clamp(1.25rem, 2vw, 1.5rem)' ],
		[ 'x-large', 'Extra Large', 'clamp(1.5rem, 3vw, 2.25rem)' ],
		[ 'xx-large', 'Extra Extra Large', 'clamp(2rem, 4.5vw, 3.5rem)' ],
		[ 'display', 'Display', display ],
	].map( ( [ slug, name, size ] ) => ( { slug, name, size } ) );
	const spacingSizes = [
		[ '20', '2X-Small', '0.5rem' ],
		[ '30', 'X-Small', '1rem' ],
		[ '40', 'Small', 'clamp(1.5rem, 2.5vw, 2rem)' ],
		[ '50', 'Medium', 'clamp(2rem, 4vw, 3rem)' ],
		[ '60', 'Large', 'clamp(3rem, 6vw, 4.5rem)' ],
		[ '70', 'X-Large', 'clamp(4rem, 8vw, 6.5rem)' ],
		[ '80', '2X-Large', 'clamp(5.5rem, 11vw, 9rem)' ],
	].map( ( [ slug, name, size ] ) => ( { slug, name, size } ) );
	const sized = ( slug: string ) => ( {
		typography: { fontSize: `var:preset|font-size|${ slug }` },
	} );
	return {
		settings: {
			color: {
				palette: [ theme.background, theme.text, ...accents ].map( ( name ) => ( {
					slug: slugOf( name ),
					name,
					color: theme.palette[ name ],
				} ) ),
			},
			typography: {
				fontFamilies: fonts.map( ( font ) => ( {
					slug: fontSlug( font ),
					name: font.split( ',' )[ 0 ],
					fontFamily: font,
				} ) ),
				fontSizes,
			},
			spacing: { defaultSpacingSizes: false, spacingSizes },
		},
		styles: {
			color: { background: color( theme.background ), text: color( theme.text ) },
			typography: { ...type( theme.body ), fontSize: 'var:preset|font-size|medium' },
			elements: {
				heading: { typography: heading },
				h1: sized( 'display' ),
				h2: sized( 'xx-large' ),
				h3: sized( 'x-large' ),
				h4: sized( 'large' ),
				h5: sized( 'medium' ),
				h6: sized( 'small' ),
				link: { color: { text: color( theme.link ) } },
				button: {
					color: { background: color( theme.button ), text: color( theme.buttonText ) },
				},
			},
			blocks: {
				'core/site-title': {
					typography: { ...heading, fontSize: 'var:preset|font-size|large' },
					elements: { link: { typography: { textDecoration: 'none' } } },
				},
			},
		},
	};
}

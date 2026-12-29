import { fontFamilyName, type ThemeJson } from '@studio/design-md';
import postcss from 'postcss';

type Preset = { slug: string; [ key: string ]: unknown };

/** The page's sizes the design document has another name for. */
const NAMED: Record< string, string > = {
	h1: 'headline',
	button: 'label',
	'section-pad': 'section-padding',
};

/** A slug as WordPress writes it in the preset's custom property: `h2` is `h-2`. */
const inProperty = ( slug: string ) =>
	slug
		.replace( /[a-z](?=[A-Z\d])|\d(?=[a-z])/gu, '$&-' )
		.replace( /[^a-z\d]+/giu, '-' )
		.toLowerCase();

const same = ( one: unknown, other: string ) =>
	String( one ).replace( /\s+/gu, '' ).toLowerCase() === other.replace( /\s+/gu, '' ).toLowerCase();

/**
 * A page's stylesheet with the colours, text sizes and typefaces it shares with its theme read from
 * the theme's presets, so changing one in the Site Editor changes the page.
 */
export function onPresets( css: string, { settings }: ThemeJson ): string {
	const { color, typography, spacing } = ( settings ?? {} ) as Record<
		string,
		Record< string, Preset[] > | undefined
	>;
	const lists = [
		{ property: /^--color-(.+)$/u, kind: 'color', field: 'color', presets: color?.palette },
		{
			property: /^--text-(.+)$/u,
			kind: 'font-size',
			field: 'size',
			presets: typography?.fontSizes,
		},
		{
			property: /^--(section-pad)$/u,
			kind: 'spacing',
			field: 'size',
			presets: spacing?.spacingSizes,
		},
	];
	const families = new Map(
		( typography?.fontFamilies ?? [] ).map( ( { slug, fontFamily } ) => [
			fontFamilyName( fontFamily ).toLowerCase(),
			slug,
		] )
	);
	const root = postcss.parse( css );
	root.walkDecls( ( decl ) => {
		for ( const { property, kind, field, presets = [] } of lists ) {
			const name = property.exec( decl.prop )?.[ 1 ];
			if ( name ) {
				const equal = presets.filter( ( preset ) => same( preset[ field ], decl.value ) );
				// Two sizes can be equal by chance: only the one of the same name is the page's.
				const preset =
					equal.find( ( { slug } ) => slug === ( NAMED[ name ] ?? name ) ) ??
					( kind === 'color' ? equal[ 0 ] : undefined );
				if ( preset ) {
					decl.value = `var(--wp--preset--${ kind }--${ inProperty( preset.slug ) })`;
				}
				return;
			}
		}
		if ( decl.prop === 'font-family' || decl.prop.startsWith( '--' ) ) {
			const slug = families.get( fontFamilyName( decl.value ).toLowerCase() );
			if ( slug ) {
				decl.value = `var(--wp--preset--font-family--${ inProperty( slug ) })`;
			}
		}
	} );
	return root.toString();
}

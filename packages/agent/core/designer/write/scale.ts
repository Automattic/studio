import postcss from 'postcss';
import type { BrandTokens } from '../tokens';

const NARROW = 360;
const WIDE = 1440;
const SMALLEST_BODY = 16;
const SMALLEST = 14;
/** Up to this size, text is as large on a phone as on a desktop. */
const READING = 20;

const fluid = ( wide: number ) => {
	const narrow = wide <= READING ? wide : READING + ( wide - READING ) / 4;
	const slope = ( wide - narrow ) / ( WIDE - NARROW );
	const rem = ( px: number ) => `${ Number( ( px / 16 ).toFixed( 4 ) ) }rem`;
	return slope
		? `clamp(${ rem( narrow ) },${ rem( narrow - slope * NARROW ) } + ${ Number(
				( slope * 100 ).toFixed( 4 )
		  ) }vw,${ rem( wide ) })`
		: rem( wide );
};

/** The brand's text sizes and section padding, each fluid between a phone and a desktop. */
export function fluidSizes( { typography, spacing }: BrandTokens ) {
	const { fontSizes: sizes } = typography;
	const factor = WIDE / spacing.canvasWidth;
	const h4 = sizes.h4 ?? Math.sqrt( sizes.h3 * sizes.body );
	const text = {
		display: sizes.display,
		h1: sizes.h1,
		h2: sizes.h2,
		h3: sizes.h3,
		h4,
		lead: Math.sqrt( h4 * sizes.body ),
		body: Math.max( sizes.body, SMALLEST_BODY / factor ),
		nav: sizes.nav,
		button: sizes.button,
		small: sizes.small,
	};
	return {
		text: Object.fromEntries(
			Object.entries( text ).map( ( [ name, size ] ) => [
				name,
				fluid( Math.max( SMALLEST, size * factor ) ),
			] )
		) as Record< keyof typeof text, string >,
		sectionPadding: fluid( spacing.sectionPadding * factor ),
	};
}

/** Those sizes as the custom properties the page is written on. */
export function sizeProperties( tokens: BrandTokens ): string {
	const { text, sectionPadding } = fluidSizes( tokens );
	return `:root{${ Object.entries( text )
		.map( ( [ name, size ] ) => `--text-${ name }:${ size }` )
		.join( ';' ) };--section-pad:${ sectionPadding }}`;
}

/** The sizes a stylesheet sets text in that are none of the page's own. */
export function offScale( css: string ): string[] {
	const own = /var\(--text-|^(?:inherit|0|[\d.]+(?:em|%))$/u;
	const found: string[] = [];
	postcss.parse( css ).walkDecls( 'font-size', ( { value, parent } ) => {
		if ( ! own.test( value ) ) {
			found.push( `${ ( parent as postcss.Rule ).selector }: ${ value }` );
		}
	} );
	return found;
}

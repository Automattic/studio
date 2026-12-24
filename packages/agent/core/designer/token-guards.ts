const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;
const RGBA =
	/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(\d*\.?\d+)(%?)\s*)?\)$/iu;

/** A colour string as channels and alpha, or null when it is not a plain colour. */
function channelsOf( value: string ): { rgb: [ number, number, number ]; alpha: number } | null {
	const hex = HEX.exec( value.trim() );
	if ( hex !== null ) {
		const digits =
			hex[ 1 ]!.length === 3
				? hex[ 1 ]!
						.split( '' )
						.map( ( digit ) => digit + digit )
						.join( '' )
				: hex[ 1 ]!;
		const channel = ( index: number ) => parseInt( digits.slice( index, index + 2 ), 16 );
		return {
			rgb: [ channel( 0 ), channel( 2 ), channel( 4 ) ],
			alpha: digits.length === 8 ? channel( 6 ) / 255 : 1,
		};
	}
	const rgba = RGBA.exec( value.trim() );
	if ( rgba === null ) return null;
	const alpha = rgba[ 4 ] === undefined ? 1 : Number( rgba[ 4 ] ) / ( rgba[ 5 ] === '%' ? 100 : 1 );
	return {
		rgb: [ Number( rgba[ 1 ] ), Number( rgba[ 2 ] ), Number( rgba[ 3 ] ) ],
		alpha: Math.min( 1, Math.max( 0, alpha ) ),
	};
}

const toHex = ( rgb: number[] ) =>
	`#${ rgb
		.map( ( channel ) =>
			Math.round( Math.min( 255, Math.max( 0, channel ) ) )
				.toString( 16 )
				.padStart( 2, '0' )
		)
		.join( '' ) }`;

/**
 * Tokens hold solid six-digit colours, but a direction's hairlines and borders are often
 * written translucent (#1F3A2B1F, rgba(30, 42, 34, 0.18)). Each such colour is set down as the
 * solid colour it shows on the page's own ground, so the look is kept and the tokens validate
 * the first time rather than costing the whole pass again.
 */
export function solidifyTranslucentColours( value: unknown ): unknown {
	if ( typeof value !== 'object' || value === null ) return value;
	const background = ( value as { color?: { background?: unknown } } ).color?.background;
	const ground = typeof background === 'string' ? channelsOf( background ) : null;
	const under: [ number, number, number ] = ground === null ? [ 255, 255, 255 ] : ground.rgb;
	const walk = ( node: unknown ): unknown => {
		if ( typeof node === 'string' ) {
			if ( /^#[0-9a-f]{6}$/iu.test( node.trim() ) ) return node;
			const colour = channelsOf( node );
			if ( colour === null ) return node;
			return toHex(
				colour.rgb.map(
					( channel, index ) => channel * colour.alpha + under[ index ]! * ( 1 - colour.alpha )
				)
			);
		}
		if ( Array.isArray( node ) ) return node.map( walk );
		if ( typeof node === 'object' && node !== null )
			return Object.fromEntries(
				Object.entries( node ).map( ( [ key, child ] ) => [ key, walk( child ) ] )
			);
		return node;
	};
	return walk( value );
}

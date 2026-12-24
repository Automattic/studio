export const HEX = /^#[0-9a-f]{6}$/iu;

const channels = ( hex: string ) =>
	[ 1, 3, 5 ].map( ( at ) => Number.parseInt( hex.slice( at, at + 2 ), 16 ) );

const luminance = ( hex: string ) => {
	const [ r, g, b ] = channels( hex ).map( ( value ) => {
		const channel = value / 255;
		return channel <= 0.04045 ? channel / 12.92 : ( ( channel + 0.055 ) / 1.055 ) ** 2.4;
	} );
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast( one: string, other: string ): number {
	const [ dark, light ] = [ luminance( one ), luminance( other ) ].sort( ( a, b ) => a - b );
	return ( light + 0.05 ) / ( dark + 0.05 );
}

export const isLight = ( hex: string ) => contrast( hex, '#000000' ) > contrast( hex, '#ffffff' );

/** `base` moved towards `other` by a share of the way. */
export function mix( base: string, other: string, share: number ): string {
	const to = channels( other );
	return `#${ channels( base )
		.map( ( value, index ) =>
			Math.round( value + ( to[ index ] - value ) * share )
				.toString( 16 )
				.padStart( 2, '0' )
		)
		.join( '' ) }`;
}

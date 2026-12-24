import type { Pixels } from '@studio/images';

const GRAIN = 60;
const MARGIN = 8;

/**
 * A logo cut from the flat ground it was painted on, trimmed to what is drawn: shown one on its
 * ground, a painter paints the ground too, as a box behind it.
 */
export function cutOut( { data, width, height }: Pixels ): Pixels | undefined {
	const distances = new Uint16Array( width * height );
	let solid = 0;
	let [ left, top, right, bottom ] = [ width, height, -1, -1 ];
	for ( let at = 0; at < distances.length; at++ ) {
		const distance = [ 0, 1, 2 ].reduce(
			( sum, channel ) => sum + Math.abs( data[ at * 4 + channel ] - data[ channel ] ),
			0
		);
		distances[ at ] = distance;
		if ( distance > GRAIN ) {
			solid = Math.max( solid, distance );
			const x = at % width;
			const y = Math.floor( at / width );
			left = Math.min( left, x );
			right = Math.max( right, x );
			top = Math.min( top, y );
			bottom = Math.max( bottom, y );
		}
	}
	if ( right < 0 ) {
		return undefined;
	}
	const mark = {
		width: right - left + 1 + MARGIN * 2,
		height: bottom - top + 1 + MARGIN * 2,
	};
	const cut = new Uint8ClampedArray( mark.width * mark.height * 4 );
	for ( let y = top; y <= bottom; y++ ) {
		for ( let x = left; x <= right; x++ ) {
			const from = y * width + x;
			const to = ( ( y - top + MARGIN ) * mark.width + x - left + MARGIN ) * 4;
			const covered =
				distances[ from ] > GRAIN / 2 ? Math.min( 1, distances[ from ] / ( solid / 2 ) ) : 0;
			for ( let channel = 0; channel < 3 && covered; channel++ ) {
				const ground = data[ channel ];
				cut[ to + channel ] = ground + ( data[ from * 4 + channel ] - ground ) / covered;
			}
			cut[ to + 3 ] = covered * 255;
		}
	}
	return { data: cut, ...mark };
}

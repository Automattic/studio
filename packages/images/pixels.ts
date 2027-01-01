/** A decoded image: RGBA, four bytes a pixel, row by row from the top left. */
export interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

/** Part of an image. The box is rounded to whole pixels and kept inside the image. */
export function crop(
	{ data, ...image }: Pixels,
	box: { x: number; y: number; width: number; height: number }
): Pixels {
	const within = ( value: number, least: number, most: number ) =>
		Math.max( least, Math.min( most, Math.round( value ) ) );
	const x = within( box.x, 0, image.width - 1 );
	const y = within( box.y, 0, image.height - 1 );
	const width = within( box.width, 1, image.width - x );
	const height = within( box.height, 1, image.height - y );
	const out = new Uint8ClampedArray( width * height * 4 );
	for ( let row = 0; row < height; row++ ) {
		const from = ( ( y + row ) * image.width + x ) * 4;
		out.set( data.subarray( from, from + width * 4 ), row * width * 4 );
	}
	return { data: out, width, height };
}

/**
 * An image at another size: area-averaged when shrinking, bilinear when growing. Without a
 * `height` it keeps its proportions.
 */
export function resize(
	source: Pixels,
	{
		width,
		height = Math.max( 1, Math.round( ( source.height * width ) / source.width ) ),
	}: { width: number; height?: number }
): Pixels {
	const out = new Uint8ClampedArray( width * height * 4 );
	if (
		width === source.width &&
		height === source.height &&
		width > 0 &&
		height > 0 &&
		Number.isInteger( width ) &&
		Number.isInteger( height ) &&
		source.data.length === out.length
	) {
		out.set( source.data );
		return { data: out, width, height };
	}
	const sx = source.width / width;
	const sy = source.height / height;
	for ( let y = 0; y < height; y++ ) {
		for ( let x = 0; x < width; x++ ) {
			const at = ( y * width + x ) * 4;
			if ( sx > 1 || sy > 1 ) {
				const x0 = Math.floor( x * sx );
				const y0 = Math.floor( y * sy );
				const x1 = Math.max( x0 + 1, Math.min( source.width, Math.floor( ( x + 1 ) * sx ) ) );
				const y1 = Math.max( y0 + 1, Math.min( source.height, Math.floor( ( y + 1 ) * sy ) ) );
				const sum = [ 0, 0, 0, 0 ];
				for ( let yy = y0; yy < y1; yy++ ) {
					for ( let xx = x0; xx < x1; xx++ ) {
						const from = ( yy * source.width + xx ) * 4;
						for ( let c = 0; c < 4; c++ ) {
							sum[ c ] += source.data[ from + c ];
						}
					}
				}
				const count = ( x1 - x0 ) * ( y1 - y0 );
				for ( let c = 0; c < 4; c++ ) {
					out[ at + c ] = sum[ c ] / count;
				}
				continue;
			}
			const fx = Math.max( 0, ( x + 0.5 ) * sx - 0.5 );
			const fy = Math.max( 0, ( y + 0.5 ) * sy - 0.5 );
			const x0 = Math.min( source.width - 1, Math.floor( fx ) );
			const y0 = Math.min( source.height - 1, Math.floor( fy ) );
			const x1 = Math.min( source.width - 1, x0 + 1 );
			const y1 = Math.min( source.height - 1, y0 + 1 );
			const dx = fx - x0;
			const dy = fy - y0;
			for ( let c = 0; c < 4; c++ ) {
				const p = ( xx: number, yy: number ) => source.data[ ( yy * source.width + xx ) * 4 + c ];
				out[ at + c ] =
					p( x0, y0 ) * ( 1 - dx ) * ( 1 - dy ) +
					p( x1, y0 ) * dx * ( 1 - dy ) +
					p( x0, y1 ) * ( 1 - dx ) * dy +
					p( x1, y1 ) * dx * dy;
			}
		}
	}
	return { data: out, width, height };
}

/**
 * Images laid on a canvas in order, at their own size, each from its top left corner. What falls
 * outside the canvas is cut off. `background` is a `#rrggbb` color, and none leaves it transparent.
 */
export function compose(
	{ width, height, background }: { width: number; height: number; background?: string },
	layers: { image: Pixels; x: number; y: number }[] = []
): Pixels {
	const data = new Uint8ClampedArray( width * height * 4 );
	if ( background ) {
		const [ r, g, b ] = [ 1, 3, 5 ].map( ( at ) => parseInt( background.slice( at, at + 2 ), 16 ) );
		for ( let at = 0; at < data.length; at += 4 ) {
			data[ at ] = r;
			data[ at + 1 ] = g;
			data[ at + 2 ] = b;
			data[ at + 3 ] = 255;
		}
	}
	for ( const { image, x: left, y: top } of layers ) {
		for ( let y = Math.max( 0, top ); y < Math.min( height, top + image.height ); y++ ) {
			for ( let x = Math.max( 0, left ); x < Math.min( width, left + image.width ); x++ ) {
				const from = ( ( y - top ) * image.width + x - left ) * 4;
				const to = ( y * width + x ) * 4;
				const over = image.data[ from + 3 ] / 255;
				if ( over === 1 ) {
					data[ to ] = image.data[ from ];
					data[ to + 1 ] = image.data[ from + 1 ];
					data[ to + 2 ] = image.data[ from + 2 ];
					data[ to + 3 ] = 255;
					continue;
				}
				const under = ( data[ to + 3 ] / 255 ) * ( 1 - over );
				const alpha = over + under;
				for ( let c = 0; c < 3 && alpha; c++ ) {
					data[ to + c ] = ( image.data[ from + c ] * over + data[ to + c ] * under ) / alpha;
				}
				data[ to + 3 ] = alpha * 255;
			}
		}
	}
	return { data, width, height };
}

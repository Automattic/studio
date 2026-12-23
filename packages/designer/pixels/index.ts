/** Pixels as RGBA, four bytes each. */
export interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

// In Node the codecs take modules compiled from their package folders; a browser fetches them.
async function compileWasm( specifier: string ): Promise< WebAssembly.Module | undefined > {
	const node = globalThis.process;
	if ( ! node?.getBuiltinModule ) {
		return undefined;
	}
	const { readFile } = node.getBuiltinModule( 'node:fs/promises' );
	const { createRequire } = node.getBuiltinModule( 'node:module' );
	return WebAssembly.compile(
		await readFile( createRequire( import.meta.url ).resolve( specifier ) )
	);
}

let codecs: ReturnType< typeof loadCodecs > | undefined;

async function loadCodecs() {
	const [ pngDecode, pngEncode, jpegDecode, jpegEncode, webpDecode ] = await Promise.all( [
		import( '@jsquash/png/decode.js' ),
		import( '@jsquash/png/encode.js' ),
		import( '@jsquash/jpeg/decode.js' ),
		import( '@jsquash/jpeg/encode.js' ),
		import( '@jsquash/webp/decode.js' ),
	] );
	const pngWasm = await compileWasm( '@jsquash/png/codec/pkg/squoosh_png_bg.wasm' );
	await Promise.all( [
		pngDecode.init( pngWasm ),
		pngEncode.init( pngWasm ),
		jpegDecode.init( await compileWasm( '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm' ) ),
		jpegEncode.init( await compileWasm( '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm' ) ),
		webpDecode.init( await compileWasm( '@jsquash/webp/codec/dec/webp_dec.wasm' ) ),
	] );
	return {
		png: pngDecode.decode,
		jpeg: jpegDecode.default,
		webp: webpDecode.default,
		encodePng: pngEncode.default,
		encodeJpeg: jpegEncode.default,
	};
}

const loaded = () => ( codecs ??= loadCodecs() );

const buffer = ( bytes: Uint8Array ) =>
	bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength ) as ArrayBuffer;

export function mediaTypeOf( bytes: Uint8Array ): string {
	if ( bytes[ 0 ] === 0x89 && bytes[ 1 ] === 0x50 ) {
		return 'image/png';
	}
	if ( bytes[ 0 ] === 0xff && bytes[ 1 ] === 0xd8 ) {
		return 'image/jpeg';
	}
	return 'image/webp';
}

export async function decode( bytes: Uint8Array ): Promise< Pixels > {
	const codec = await loaded();
	const type = mediaTypeOf( bytes );
	const image =
		type === 'image/png'
			? await codec.png( buffer( bytes ) )
			: type === 'image/jpeg'
			? await codec.jpeg( buffer( bytes ) )
			: await codec.webp( buffer( bytes ) );
	if ( ! image ) {
		throw new Error( 'The picture could not be decoded.' );
	}
	return { data: image.data, width: image.width, height: image.height };
}

/** The picture laid on a ground of `hex`: what it leaves transparent shows the ground. */
export function flatten( source: Pixels, hex: string ): Pixels {
	const ground = blank( 1, 1, hex ).data;
	const data = new Uint8ClampedArray( source.data );
	for ( let at = 0; at < data.length; at += 4 ) {
		const alpha = data[ at + 3 ] / 255;
		for ( let channel = 0; channel < 3; channel++ ) {
			data[ at + channel ] = data[ at + channel ] * alpha + ground[ channel ] * ( 1 - alpha );
		}
		data[ at + 3 ] = 255;
	}
	return { ...source, data };
}

const imageData = ( { data, width, height }: Pixels ) =>
	( { data, width, height, colorSpace: 'srgb' } ) as ImageData;

export async function png( pixels: Pixels ): Promise< Uint8Array > {
	return new Uint8Array( await ( await loaded() ).encodePng( imageData( pixels ) ) );
}

export async function jpeg( pixels: Pixels, quality = 86 ): Promise< Uint8Array > {
	return new Uint8Array( await ( await loaded() ).encodeJpeg( imageData( pixels ), { quality } ) );
}

export function blank( width: number, height: number, hex: string ): Pixels {
	const data = new Uint8ClampedArray( width * height * 4 );
	const [ r, g, b ] = [ 1, 3, 5 ].map( ( at ) => parseInt( hex.slice( at, at + 2 ), 16 ) );
	for ( let at = 0; at < data.length; at += 4 ) {
		data[ at ] = r;
		data[ at + 1 ] = g;
		data[ at + 2 ] = b;
		data[ at + 3 ] = 255;
	}
	return { data, width, height };
}

/** Area-averaged when shrinking, bilinear when growing. */
export function resize( source: Pixels, width: number, height: number ): Pixels {
	const out = new Uint8ClampedArray( width * height * 4 );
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

export function resizeToWidth( source: Pixels, width: number ): Pixels {
	return resize(
		source,
		width,
		Math.max( 1, Math.round( ( source.height * width ) / source.width ) )
	);
}

export function crop(
	source: Pixels,
	x: number,
	y: number,
	width: number,
	height: number
): Pixels {
	const out = new Uint8ClampedArray( width * height * 4 );
	for ( let row = 0; row < height; row++ ) {
		const from = ( ( y + row ) * source.width + x ) * 4;
		out.set( source.data.subarray( from, from + width * 4 ), row * width * 4 );
	}
	return { data: out, width, height };
}

const MARGIN_SHARE = 0.08;

/** A picture with the flat border its painter left around it cut away; a deep one is part of the picture. */
export function withoutMargin( source: Pixels ): Pixels {
	const { data, width, height } = source;
	const flat = ( at: number ) =>
		[ 0, 1, 2 ].every( ( channel ) => Math.abs( data[ at + channel ] - data[ channel ] ) <= 12 );
	const across = ( y: number ) => {
		for ( let x = 0; x < width; x++ ) {
			if ( ! flat( ( y * width + x ) * 4 ) ) {
				return false;
			}
		}
		return true;
	};
	const down = ( x: number ) => {
		for ( let y = 0; y < height; y++ ) {
			if ( ! flat( ( y * width + x ) * 4 ) ) {
				return false;
			}
		}
		return true;
	};
	const border = ( length: number, isFlat: ( index: number ) => boolean ) => {
		let start = 0;
		let end = 0;
		while ( start < length && isFlat( start ) ) {
			start++;
		}
		while ( end < length - start && isFlat( length - 1 - end ) ) {
			end++;
		}
		return start + end > length * MARGIN_SHARE ? { start: 0, end: 0 } : { start, end };
	};
	const x = border( width, down );
	const y = border( height, across );
	return crop( source, x.start, y.start, width - x.start - x.end, height - y.start - y.end );
}

/** Taller by `rows`, its last row carried down. */
export function extendDown( source: Pixels, rows: number ): Pixels {
	const height = source.height + rows;
	const out = new Uint8ClampedArray( source.width * height * 4 );
	out.set( source.data );
	const last = source.data.subarray( ( source.height - 1 ) * source.width * 4 );
	for ( let row = source.height; row < height; row++ ) {
		out.set( last, row * source.width * 4 );
	}
	return { data: out, width: source.width, height };
}

export function paste( target: Pixels, source: Pixels, left: number, top: number ): void {
	for ( let row = 0; row < source.height; row++ ) {
		const y = top + row;
		if ( y < 0 || y >= target.height ) {
			continue;
		}
		const from = Math.max( 0, -left );
		const to = Math.min( source.width, target.width - left );
		if ( to > from ) {
			target.data.set(
				source.data.subarray( ( row * source.width + from ) * 4, ( row * source.width + to ) * 4 ),
				( y * target.width + left + from ) * 4
			);
		}
	}
}

/** RGB, three bytes a pixel, as the band reader reads them. */
export function rgb( { data, width, height }: Pixels ): Uint8Array {
	const out = new Uint8Array( width * height * 3 );
	for ( let at = 0, to = 0; at < data.length; at += 4, to += 3 ) {
		out[ to ] = data[ at ];
		out[ to + 1 ] = data[ at + 1 ];
		out[ to + 2 ] = data[ at + 2 ];
	}
	return out;
}

/** The mean colour of a picture's outer four pixels. */
export function edgeColour( { data, width, height }: Pixels ): string {
	const sum = [ 0, 0, 0 ];
	let count = 0;
	for ( let y = 0; y < height; y++ ) {
		for ( let x = 0; x < width; x++ ) {
			if ( x > 3 && y > 3 && x < width - 4 && y < height - 4 ) {
				continue;
			}
			const at = ( y * width + x ) * 4;
			sum[ 0 ] += data[ at ];
			sum[ 1 ] += data[ at + 1 ];
			sum[ 2 ] += data[ at + 2 ];
			count++;
		}
	}
	return `#${ sum
		.map( ( total ) =>
			Math.round( total / Math.max( 1, count ) )
				.toString( 16 )
				.padStart( 2, '0' )
		)
		.join( '' ) }`;
}

/** How far two pictures differ, each shrunk to a 64 by 64 grid: 0 the same, 1 opposite. */
export function drift( left: Pixels, right: Pixels, grid = 64 ): number {
	const a = resize( left, grid, grid ).data;
	const b = resize( right, grid, grid ).data;
	let total = 0;
	let count = 0;
	for ( let at = 0; at < a.length; at++ ) {
		if ( at % 4 === 3 ) {
			continue;
		}
		total += Math.abs( a[ at ] - b[ at ] );
		count++;
	}
	return total / count / 255;
}

export function toBase64( bytes: Uint8Array ): string {
	let binary = '';
	for ( let start = 0; start < bytes.length; start += 0x8000 ) {
		binary += String.fromCharCode( ...bytes.subarray( start, start + 0x8000 ) );
	}
	return btoa( binary );
}

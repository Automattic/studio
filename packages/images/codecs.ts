import type { Pixels } from './pixels';

// The codecs fetch their wasm by URL, which a browser does and Node can't for a file: there they
// get modules compiled from their package folders, which the CLI keeps external for that. Node
// always has wasm SIMD, which is the WebP encoder build `init` picks. The Node modules are read at
// run time, so that a browser bundle has nothing of Node's to resolve.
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

function once< Codec >( load: () => Promise< Codec > ): () => Promise< Codec > {
	let loaded: Promise< Codec > | undefined;
	return () => ( loaded ??= load() );
}

const PNG_WASM = '@jsquash/png/codec/pkg/squoosh_png_bg.wasm';

const decoders = {
	'image/png': once( async () => {
		const { decode, init } = await import( '@jsquash/png/decode.js' );
		await init( await compileWasm( PNG_WASM ) );
		return ( bytes: ArrayBuffer ) => decode( bytes );
	} ),
	'image/jpeg': once( async () => {
		const { default: decode, init } = await import( '@jsquash/jpeg/decode.js' );
		await init( await compileWasm( '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm' ) );
		return ( bytes: ArrayBuffer ) => decode( bytes );
	} ),
	'image/webp': once( async () => {
		const { default: decode, init } = await import( '@jsquash/webp/decode.js' );
		await init( await compileWasm( '@jsquash/webp/codec/dec/webp_dec.wasm' ) );
		return ( bytes: ArrayBuffer ) => decode( bytes );
	} ),
};

const encoders = {
	'image/png': once( async () => {
		const { default: encode, init } = await import( '@jsquash/png/encode.js' );
		await init( await compileWasm( PNG_WASM ) );
		return ( image: ImageData ) => encode( image );
	} ),
	'image/jpeg': once( async () => {
		const { default: encode, init } = await import( '@jsquash/jpeg/encode.js' );
		await init( await compileWasm( '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm' ) );
		return encode;
	} ),
	'image/webp': once( async () => {
		const { default: encode, init } = await import( '@jsquash/webp/encode.js' );
		await init( await compileWasm( '@jsquash/webp/codec/enc/webp_enc_simd.wasm' ) );
		return encode;
	} ),
};

export type ImageType = keyof typeof decoders;

const startsWith = ( bytes: Uint8Array, signature: number[], offset = 0 ) =>
	signature.every( ( byte, index ) => bytes[ offset + index ] === byte );

const RIFF = [ 0x52, 0x49, 0x46, 0x46 ];
const WEBP = [ 0x57, 0x45, 0x42, 0x50 ];
const PNG = [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ];
const JPEG = [ 0xff, 0xd8, 0xff ];

/** The type of an image file, from its first bytes. */
export function imageType( bytes: Uint8Array ): ImageType | undefined {
	if ( startsWith( bytes, RIFF ) && startsWith( bytes, WEBP, 8 ) ) {
		return 'image/webp';
	}
	if ( startsWith( bytes, PNG ) ) {
		return 'image/png';
	}
	if ( startsWith( bytes, JPEG ) ) {
		return 'image/jpeg';
	}
	return undefined;
}

export async function decode( bytes: Uint8Array ): Promise< Pixels > {
	const type = imageType( bytes );
	if ( ! type ) {
		throw new Error( 'The image is neither a WebP, a PNG nor a JPEG' );
	}
	const read = await decoders[ type ]();
	const { data, width, height } = await read( bytes.slice().buffer );
	return { data, width, height };
}

/** `quality` is for JPEG and WebP, from 0 to 100. */
export async function encode(
	{ data, width, height }: Pixels,
	type: ImageType,
	quality = 86
): Promise< Uint8Array > {
	const write = await encoders[ type ]();
	const image = { data, width, height, colorSpace: 'srgb' } as ImageData;
	return new Uint8Array( await write( image, { quality } ) );
}

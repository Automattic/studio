import { decodeImage, encodeImage, imageFormat } from './image-codecs';

export const WEBP_QUALITY = 82;

/**
 * Returns `bytes` as a lossy WebP, encoding PNG or JPEG input; WebP input is
 * kept as is.
 */
export async function toWebp( bytes: Uint8Array ): Promise< Uint8Array > {
	return imageFormat( bytes ) === 'webp'
		? bytes
		: encodeImage( await decodeImage( bytes ), 'webp', WEBP_QUALITY );
}

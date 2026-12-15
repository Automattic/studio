import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import type { IncomingMessage } from 'node:http';

export type ImageDownload = { mimeType: string; data: ArrayBuffer } | 'too-large' | null;

const SOCKET_IDLE_TIMEOUT_MS = 30_000;

function requestImage( url: URL ): Promise< IncomingMessage > {
	if ( ( url.protocol !== 'https:' && url.protocol !== 'http:' ) || url.username || url.password ) {
		throw new Error( 'Invalid image URL.' );
	}

	const get = url.protocol === 'https:' ? httpsGet : httpGet;
	return new Promise( ( resolve, reject ) => {
		const request = get( url, { agent: false, timeout: SOCKET_IDLE_TIMEOUT_MS }, resolve );
		request.on( 'error', reject );
		request.once( 'timeout', () => request.destroy( new Error( 'Image connection timed out.' ) ) );
	} );
}

export async function downloadImage(
	source: unknown,
	{ mimeTypes, maxBytes }: { mimeTypes: readonly string[]; maxBytes: number }
): Promise< ImageDownload > {
	if ( typeof source !== 'string' || source.length > 16_384 ) {
		return null;
	}

	try {
		let url = new URL( source );
		for ( let redirects = 0; redirects <= 5; redirects++ ) {
			const response = await requestImage( url );
			try {
				const status = response.statusCode ?? 0;
				if ( status >= 300 && status < 400 && response.headers.location ) {
					url = new URL( response.headers.location, url );
					continue;
				}
				const mimeType = response.headers[ 'content-type' ]?.split( ';' )[ 0 ].trim().toLowerCase();
				if ( status !== 200 || ! mimeType || ! mimeTypes.includes( mimeType ) ) {
					return null;
				}
				if ( Number( response.headers[ 'content-length' ] ) > maxBytes ) {
					return 'too-large';
				}

				const chunks: Buffer[] = [];
				let size = 0;
				for await ( const chunk of response ) {
					size += chunk.length;
					if ( size > maxBytes ) return 'too-large';
					chunks.push( chunk );
				}
				return size
					? { mimeType, data: Uint8Array.from( Buffer.concat( chunks, size ) ).buffer }
					: null;
			} finally {
				response.destroy();
			}
		}
	} catch {
		return null;
	}
	return null;
}

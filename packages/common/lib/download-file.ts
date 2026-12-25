import fs from 'fs';
import path from 'path';
import { Writable } from 'stream';
import { fetchWithRetry } from './fetch-with-retry.ts';
import { isErrnoException } from './is-errno-exception.ts';
import type { ReadableStream } from 'node:stream/web';

export async function downloadFile(
	url: string,
	destinationPath: string,
	onProgress?: ( downloaded: number, total: number ) => void,
	signal?: AbortSignal,
	options?: { allowedOrigin?: string }
): Promise< void > {
	try {
		await fs.promises.mkdir( path.dirname( destinationPath ), { recursive: true } );
	} catch ( error ) {
		if ( isErrnoException( error ) && error.code !== 'EEXIST' ) {
			throw error;
		}
	}

	// Node 24's own fetch (undici 7) kills the process with `assert(!this.paused)` when a server
	// closes the connection while the file is still being written, as wordpress.org does
	// (nodejs/undici#5360). undici 8 has the fix, and its own Agent keeps the download off Node's
	// client. Imported here so that only downloads load it.
	// HTTP/2 is off because undici receives large files about twice as slowly over it: the
	// 33 MB Jetpack zip from wordpress.org took 30 to 38 s with it and 15 to 20 s without.
	const { Agent, fetch } = await import( 'undici' );

	const dispatcher = new Agent( { allowH2: false } );
	try {
		const response = await fetchWithRetry(
			`GET ${ url }`,
			async ( attemptSignal ) => {
				const init = { signal: attemptSignal, dispatcher };
				if ( ! options?.allowedOrigin ) {
					return fetch( url, init );
				}
				let requestUrl = new URL( url );
				for ( let redirects = 0; ; redirects++ ) {
					if ( requestUrl.origin !== options.allowedOrigin ) {
						throw new Error( 'Download URL is outside the allowed origin.' );
					}
					const result = await fetch( requestUrl, { ...init, redirect: 'manual' } );
					if ( ! [ 301, 302, 303, 307, 308 ].includes( result.status ) ) {
						return result;
					}
					const location = result.headers.get( 'location' );
					await result.body?.cancel();
					if ( ! location || redirects >= 19 ) {
						throw new Error( 'Invalid or excessive download redirects.' );
					}
					requestUrl = new URL( location, requestUrl );
				}
			},
			signal
		);
		if ( ! response.ok ) {
			throw new Error( `Request failed with status code: ${ response.status }` );
		}
		if ( ! response.body ) {
			throw new Error( 'Download response did not include a readable body.' );
		}

		// Don't replay a failed stream: the destination and progress may already be partial.
		await writeBody(
			response.body,
			destinationPath,
			Number( response.headers.get( 'content-length' ) ) || 0,
			onProgress
		);
	} finally {
		await dispatcher.destroy();
	}
}

async function writeBody(
	body: ReadableStream< Uint8Array >,
	destinationPath: string,
	total: number,
	onProgress?: ( downloaded: number, total: number ) => void
): Promise< void > {
	if ( ! onProgress ) {
		await body.pipeTo( Writable.toWeb( fs.createWriteStream( destinationPath ) ) );
		return;
	}

	let downloaded = 0;
	const PROGRESS_CHUNK = 512 * 1024; // report every 512 KB
	let nextReport = PROGRESS_CHUNK;

	const writer = fs.createWriteStream( destinationPath );
	const reader = body.getReader();
	try {
		while ( true ) {
			const { done, value } = await reader.read();
			if ( done ) break;
			writer.write( value );
			downloaded += value.byteLength;
			if ( downloaded >= nextReport ) {
				onProgress( downloaded, total );
				nextReport = downloaded + PROGRESS_CHUNK;
			}
		}
	} finally {
		reader.releaseLock();
		await new Promise< void >( ( resolve, reject ) => {
			writer.end( ( err: Error | null | undefined ) => ( err ? reject( err ) : resolve() ) );
		} );
	}
	onProgress( downloaded, total );
}

// Loaded into Studio's eval runner with NODE_OPTIONS=--import. Studio draws its
// images in the background and keeps the API's usage to itself, so this wraps
// fetch and logs each image request to $BENCH_IMAGE_LOG: when it ran, how long
// it took, whether it gave an image, and the tokens the API reported. The CLIs'
// image tool (bin/image-mcp.mjs) logs to the same file shape.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

// The OpenAI images route (OpenAI and the WordPress.com proxy), and Gemini's
// image models, so a run that fell back to another provider still shows up.
const IMAGES_ROUTE = /\/v1\/images\/generations\b|\/models\/[^/:]*image[^/:]*:generateContent/i;

export function isImageRequest( url ) {
	return IMAGES_ROUTE.test( String( url ) );
}

const logFile = process.env.BENCH_IMAGE_LOG;
// Studio's OpenAI provider asks for gpt-image-2; the bench's image model
// (BENCH_IMAGE_MODEL) goes in its place, so every side draws with one model.
const model = process.env.BENCH_IMAGE_MODEL;

export function rewriteModel( url, init, to ) {
	if ( ! to || ! /^https:\/\/api\.openai\.com\/v1\/images\/generations\b/.test( url ) ) return init;
	try {
		const body = JSON.parse( init?.body ?? '' );
		if ( ! body.model || body.model === to ) return init;
		return { ...init, body: JSON.stringify( { ...body, model: to } ) };
	} catch {
		return init;
	}
}
const original = globalThis.fetch;

if ( logFile && original && ! original.benchImageLog ) {
	const wrapped = async ( input, init ) => {
		const url = typeof input === 'string' ? input : input?.url ?? String( input );
		if ( ! isImageRequest( url ) ) return original( input, init );
		init = rewriteModel( url, init, model );
		const startedAt = Date.now();
		const line = {
			at: new Date( startedAt ).toISOString(),
			source: 'fetch',
			host: '',
			count: 1,
			ok: 0,
		};
		try {
			line.host = new URL( url ).host;
			const body = JSON.parse( init?.body ?? '{}' );
			line.model = body.model ?? null;
		} catch {
			// Best effort: go on without it.
		}
		try {
			const response = await original( input, init );
			try {
				const data = await response.clone().json();
				line.ok = response.ok && ( data?.data?.[ 0 ]?.b64_json || data?.candidates ) ? 1 : 0;
				line.usage = data?.usage ?? data?.usageMetadata ?? null;
				if ( ! line.ok )
					line.errors = [
						`HTTP ${ response.status }: ${ JSON.stringify( data?.error ?? '' ).slice( 0, 300 ) }`,
					];
			} catch {
				line.errors = [ `HTTP ${ response.status }: not JSON` ];
			}
			return response;
		} catch ( error ) {
			line.errors = [ error instanceof Error ? error.message : String( error ) ];
			throw error;
		} finally {
			line.ms = Date.now() - startedAt;
			try {
				mkdirSync( path.dirname( logFile ), { recursive: true } );
				appendFileSync( logFile, `${ JSON.stringify( line ) }\n` );
			} catch {
				// Best effort: go on without it.
			}
		}
	};
	wrapped.benchImageLog = true;
	globalThis.fetch = wrapped;
}

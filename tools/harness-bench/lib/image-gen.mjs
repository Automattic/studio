// The bench's image tool for the CLIs: the same model and request as Studio's
// OpenAI image provider (packages/providers/openai/images.ts, which runs
// generateImagesOn in packages/providers/wpcom/ai/images.ts), so every harness
// draws with gpt-image-2 at the same quality, sizes and retries.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const IMAGE_URL = 'https://api.openai.com/v1/images/generations';
// The model every side draws with: bench.config.json "imageModel", passed in
// BENCH_IMAGE_MODEL. gpt-image-2 is what Studio's OpenAI provider asks for.
const DEFAULT_IMAGE_MODEL = 'gpt-image-2';
const imageModel = () => process.env.BENCH_IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
const IMAGE_QUALITY = 'medium';
// WEBP_QUALITY in packages/providers/webp.ts.
const WEBP_QUALITY = 82;
const MAX_CONCURRENT_REQUESTS = 5;
const RETRY_DELAYS_SECONDS = [ 2, 5, 12 ];
const SIZES = { square: '1024x1024', landscape: '1536x1024', portrait: '1024x1536' };
const FILTERED_ERROR_CODES = new Set( [ 'moderation_blocked', 'content_policy_violation' ] );

class Transient extends Error {}

export function requestBody( prompt, aspectRatio, model = imageModel() ) {
	return {
		model,
		prompt,
		quality: IMAGE_QUALITY,
		size: SIZES[ aspectRatio ] ?? SIZES.landscape,
		output_format: 'webp',
		output_compression: WEBP_QUALITY,
	};
}

function read( raw, status ) {
	if ( status === 429 || status >= 500 )
		throw new Transient( `HTTP ${ status }: ${ raw.slice( 0, 300 ) }` );
	let data = null;
	try {
		data = JSON.parse( raw );
	} catch {
		// Best effort: go on without it.
	}
	const code = data?.error?.code;
	// The filter is not deterministic, so Studio retries a filtered prompt too.
	if ( code && FILTERED_ERROR_CODES.has( code ) ) {
		throw new Transient(
			`Image safety filter rejected the prompt: ${ data.error.message ?? code }`
		);
	}
	if ( status < 200 || status >= 300 )
		throw new Error( `HTTP ${ status }: ${ raw.slice( 0, 500 ) }` );
	const base64 = data?.data?.[ 0 ]?.b64_json;
	if ( ! base64 ) throw new Error( `No image data: ${ raw.slice( 0, 300 ) }` );
	return { bytes: Buffer.from( base64, 'base64' ), usage: data.usage ?? null };
}

async function generateOne( image, { apiKey, fetchImpl, sleep } ) {
	const body = JSON.stringify( requestBody( image.prompt, image.aspectRatio ) );
	for ( let attempt = 0; ; attempt++ ) {
		try {
			const response = await fetchImpl( IMAGE_URL, {
				method: 'POST',
				headers: { authorization: `Bearer ${ apiKey }`, 'content-type': 'application/json' },
				body,
			} );
			return { ok: true, ...read( await response.text(), response.status ), attempts: attempt + 1 };
		} catch ( error ) {
			// fetch's network failures (DNS, reset) are TypeErrors.
			const transient = error instanceof Transient || error instanceof TypeError;
			if ( transient && attempt < RETRY_DELAYS_SECONDS.length ) {
				await sleep( RETRY_DELAYS_SECONDS[ attempt ] );
				continue;
			}
			return { ok: false, error: error.message, attempts: attempt + 1 };
		}
	}
}

const addUsage = ( total, usage ) => {
	for ( const key of [ 'input_tokens', 'output_tokens', 'total_tokens' ] ) {
		total[ key ] += usage?.[ key ] ?? 0;
	}
	return total;
};

// Draws each image and writes it to its path (relative paths from `cwd`), a
// few at a time. Appends one line for the call to `logFile`.
export async function generateImages(
	images,
	{
		apiKey = process.env.BENCH_OPENAI_API_KEY || process.env.OPENAI_API_KEY,
		cwd = process.cwd(),
		logFile = process.env.BENCH_IMAGE_LOG,
		fetchImpl = fetch,
		sleep = ( s ) => new Promise( ( resolve ) => setTimeout( resolve, s * 1000 ) ),
	} = {}
) {
	const startedAt = Date.now();
	const results = new Array( images.length );
	if ( ! apiKey ) {
		results.fill( { ok: false, error: 'OPENAI_API_KEY is not set' } );
	} else {
		let next = 0;
		const worker = async () => {
			while ( next < images.length ) {
				const index = next++;
				const image = images[ index ];
				const file = path.resolve( cwd, image.path );
				const result = await generateOne( image, { apiKey, fetchImpl, sleep } );
				if ( result.ok ) {
					mkdirSync( path.dirname( file ), { recursive: true } );
					writeFileSync( file, result.bytes );
				}
				results[ index ] = { ...result, path: file, bytes: undefined };
			}
		};
		await Promise.all(
			Array.from( { length: Math.min( MAX_CONCURRENT_REQUESTS, images.length ) }, worker )
		);
	}
	const line = {
		at: new Date( startedAt ).toISOString(),
		model: imageModel(),
		count: images.length,
		ok: results.filter( ( r ) => r.ok ).length,
		ms: Date.now() - startedAt,
		attempts: results.reduce( ( n, r ) => n + ( r.attempts ?? 0 ), 0 ),
		usage: results.reduce( ( total, r ) => addUsage( total, r.usage ), {
			input_tokens: 0,
			output_tokens: 0,
			total_tokens: 0,
		} ),
		errors: results.filter( ( r ) => ! r.ok ).map( ( r ) => r.error ),
	};
	if ( logFile ) {
		mkdirSync( path.dirname( logFile ), { recursive: true } );
		appendFileSync( logFile, `${ JSON.stringify( line ) }\n` );
	}
	return { results, log: line };
}

// The numbers a run's image log adds up to, for either writer of it: this
// tool (one line per tool call) or lib/fetch-image-log.mjs (one line per
// request Studio sends). `ms` is the wall time images were being drawn: the
// union of the lines' time spans, so parallel requests count once.
export function imageLogStats( lines ) {
	const spans = lines
		.map( ( l ) => [ Date.parse( l.at ), Date.parse( l.at ) + ( l.ms ?? 0 ) ] )
		.filter( ( [ start ] ) => Number.isFinite( start ) )
		.sort( ( a, b ) => a[ 0 ] - b[ 0 ] );
	let ms = 0;
	let end = -Infinity;
	for ( const [ start, stop ] of spans ) {
		if ( stop > end ) {
			ms += stop - Math.max( start, end );
			end = stop;
		}
	}
	const tokens = ( u ) => u?.total_tokens ?? u?.totalTokenCount ?? 0;
	return {
		images: lines.reduce( ( n, l ) => n + ( l.ok ?? 0 ), 0 ),
		failed: lines.reduce( ( n, l ) => n + ( l.count ?? 0 ) - ( l.ok ?? 0 ), 0 ),
		ms,
		tokens: lines.reduce( ( n, l ) => n + tokens( l.usage ), 0 ),
		models: [ ...new Set( lines.map( ( l ) => l.model ).filter( Boolean ) ) ],
	};
}

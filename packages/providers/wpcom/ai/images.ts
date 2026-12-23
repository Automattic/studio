import { toBase64 } from '../../base64';
import { imageFormat, toWebp, WEBP_QUALITY } from '../../webp';
import { getAiGatewayBaseUrl } from './gateway';
import type { GenerateImageRequest, GenerateImageResult, ProviderServices } from '../../types';
import type { WpcomConfig } from '../config';

// Image generation through the proxy's OpenAI-compatible images route.

// The proxy picks the actual model behind the `image` alias; a real model id
// is rejected.
const IMAGE_MODEL_ALIAS = 'image';
// The proxy accepts only `low` or `medium`: `high` is painted at `medium`.
const IMAGE_QUALITY = 'medium';
// Studio's image slug on the proxy; it accepts regular user OAuth tokens.
const IMAGE_FEATURE_SLUG = 'studio-image';
const MAX_CONCURRENT_REQUESTS = 5;
const RETRY_DELAYS_SECONDS = [ 2, 5, 12 ];

// The route renders only these three canvases, so each slot shape maps to the
// nearest one and CSS crops to the slot.
const IMAGE_SIZE_BY_ASPECT_RATIO: Record< string, string > = {
	square: '1024x1024',
	landscape: '1536x1024',
	ultrawide: '1536x1024',
	portrait: '1024x1536',
	'card-landscape': '1536x1024',
	'card-portrait': '1024x1536',
};
// Error codes the proxy passes through when the moderation system rejected the
// prompt; any other failure must not be reported as repairable-by-rewriting.
const FILTERED_ERROR_CODES = new Set( [ 'moderation_blocked', 'content_policy_violation' ] );

const ROUTE_SIZES = [ '1024x1024', '1536x1024', '1024x1536' ];

export function resolveImageSize( aspectRatio: string | undefined, size?: string ): string {
	const [ width, height ] = size?.split( 'x' ).map( Number ) ?? [];
	if ( width && height ) {
		const off = ( candidate: string ) => {
			const [ w, h ] = candidate.split( 'x' ).map( Number );
			return Math.abs( Math.log( w / h / ( width / height ) ) );
		};
		return ROUTE_SIZES.reduce( ( best, candidate ) =>
			off( candidate ) < off( best ) ? candidate : best
		);
	}
	return IMAGE_SIZE_BY_ASPECT_RATIO[ aspectRatio ?? 'landscape' ] ?? '1536x1024';
}

// For a route that takes no pictures: a request's references are painted from their descriptions.
function promptWithReferences( request: GenerateImageRequest ): string {
	if ( ! request.references?.length ) {
		return request.prompt;
	}
	return `${
		request.prompt
	}\n\nThe attached images are not attached; each is described instead:\n${ request.references
		.map( ( reference ) => `- ${ reference.name }: ${ reference.description }` )
		.join( '\n' ) }`;
}

export function buildImageRequestBody(
	request: GenerateImageRequest,
	model = IMAGE_MODEL_ALIAS
): Record< string, unknown > {
	// No `stream` and no `n` above 1: the proxy rejects both.
	return {
		model,
		prompt: promptWithReferences( request ),
		quality: request.quality === 'low' ? 'low' : IMAGE_QUALITY,
		size: resolveImageSize( request.aspectRatio, request.size ),
		output_format: 'webp',
		output_compression: WEBP_QUALITY,
	};
}

// The same request on the edits route, which paints from the pictures themselves.
function buildEditRequestBody( request: GenerateImageRequest, model: string ) {
	return {
		...buildImageRequestBody( { ...request, references: undefined }, model ),
		images: request.references?.map( ( { bytes, mediaType } ) => ( {
			image_url: `data:${ mediaType };base64,${ toBase64( bytes ) }`,
		} ) ),
	};
}

export class TransientImageError extends Error {}
export class ImageFilteredError extends Error {}
class RouteRefusedError extends Error {}

interface ImagesResponse {
	data?: Array< { b64_json?: string } >;
	error?: { code?: string; message?: string };
	code?: string;
}

function parseJson( raw: string ): ImagesResponse | null {
	try {
		return JSON.parse( raw ) as ImagesResponse;
	} catch {
		return null;
	}
}

/**
 * Interpret a completed transfer: HTTP-status classification plus images
 * response parsing. Returns decoded image bytes or throws TransientImageError
 * (429/5xx — retryable), ImageFilteredError (moderation — retryable, and
 * repairable by rewriting the subject), or Error (permanent).
 */
export function interpretImageResponse( raw: string, status: number ): Uint8Array {
	if ( status === 429 || status >= 500 ) {
		throw new TransientImageError( `HTTP ${ status }: ${ raw.slice( 0, 300 ) }` );
	}
	const data = parseJson( raw );
	const errorCode = data?.error?.code;
	if ( errorCode && FILTERED_ERROR_CODES.has( errorCode ) ) {
		throw new ImageFilteredError(
			`Image safety filter rejected the prompt: ${ data?.error?.message ?? errorCode }`
		);
	}
	if ( ( data?.code ?? errorCode ) === 'ai_feature_not_permitted' ) {
		throw new RouteRefusedError( `Image proxy HTTP ${ status }: ${ raw.slice( 0, 500 ) }` );
	}
	if ( status < 200 || status >= 300 ) {
		throw new Error( `Image proxy HTTP ${ status }: ${ raw.slice( 0, 500 ) }` );
	}
	if ( ! data ) {
		throw new Error( `Image proxy returned non-JSON response: ${ raw.slice( 0, 300 ) }` );
	}

	const base64 = data.data?.[ 0 ]?.b64_json;
	if ( ! base64 ) {
		throw new Error( `Image proxy response had no image data: ${ raw.slice( 0, 300 ) }` );
	}

	return decodeImage( base64, 'Image proxy' );
}

/**
 * Decodes base64 image data, refusing anything but a WebP, or a PNG or JPEG
 * that is converted to WebP: byte magic is the source of truth.
 */
export function decodeImage( base64: string, source: string ): Uint8Array {
	const bytes = Uint8Array.from( atob( base64 ), ( char ) => char.charCodeAt( 0 ) );
	if ( ! imageFormat( bytes ) ) {
		throw new Error( `${ source } returned bytes that are neither a WebP, a PNG nor a JPEG` );
	}
	return bytes;
}

const sleep = ( seconds: number ) =>
	new Promise< void >( ( resolve ) => setTimeout( resolve, seconds * 1000 ) );

// How a route is asked for an image and read back; the default speaks the
// OpenAI images API, which the proxy and OpenAI both serve.
export interface ImageDialect {
	body( request: GenerateImageRequest, model: string ): unknown;
	read( raw: string, status: number ): Uint8Array;
}

const openaiImages: ImageDialect = {
	body: ( request, model ) => buildImageRequestBody( request, model ),
	read: interpretImageResponse,
};

// An images route: where it is, how to authenticate, the model to ask for, and
// the dialect it speaks when that is not the OpenAI one.
export interface ImageRoute {
	url: string;
	// Where a request with references goes, for a route that paints from pictures.
	editsUrl?: string;
	headers: Record< string, string >;
	model: string;
	dialect?: ImageDialect;
}

async function generateOne(
	route: ImageRoute,
	request: GenerateImageRequest
): Promise< GenerateImageResult > {
	const dialect = route.dialect ?? openaiImages;
	let editing = Boolean( route.editsUrl && request.references?.length );
	if ( request.mustSeeReferences && ! editing ) {
		return { ok: false, error: 'This image provider paints from words only.' };
	}
	// Transient transport errors AND safety-filtered prompts retry: the
	// non-deterministic filter can pass the same prompt on a later attempt.
	for ( let attempt = 0; ; attempt++ ) {
		try {
			const response = await fetch( editing ? route.editsUrl! : route.url, {
				method: 'POST',
				headers: { ...route.headers, 'content-type': 'application/json' },
				body: JSON.stringify(
					editing
						? buildEditRequestBody( request, route.model )
						: dialect.body( request, route.model )
				),
			} );
			const raw = await response.text();
			return { ok: true, bytes: await toWebp( dialect.read( raw, response.status ) ) };
		} catch ( error ) {
			// The proxy may not allow edits yet: paint from the references' descriptions instead.
			if ( editing && ! request.mustSeeReferences && error instanceof RouteRefusedError ) {
				editing = false;
				continue;
			}
			const transient =
				error instanceof TransientImageError ||
				error instanceof ImageFilteredError ||
				// fetch network failures (DNS, reset, timeout) surface as TypeError.
				error instanceof TypeError;
			if ( transient && attempt < RETRY_DELAYS_SECONDS.length ) {
				await sleep( RETRY_DELAYS_SECONDS[ attempt ] );
				continue;
			}
			return {
				ok: false,
				error: error instanceof Error ? error.message : String( error ),
				...( error instanceof ImageFilteredError ? { filtered: true } : {} ),
			};
		}
	}
}

// Renders the requests a few at a time, in their order.
export async function generateImagesOn(
	route: ImageRoute,
	requests: GenerateImageRequest[],
	onResult?: ( index: number, result: GenerateImageResult ) => void
): Promise< GenerateImageResult[] > {
	const results: GenerateImageResult[] = new Array( requests.length );
	let next = 0;

	const worker = async () => {
		while ( next < requests.length ) {
			const index = next++;
			const result = await generateOne( route, requests[ index ] );
			results[ index ] = result;
			onResult?.( index, result );
		}
	};
	await Promise.all(
		Array.from( { length: Math.min( MAX_CONCURRENT_REQUESTS, requests.length ) }, worker )
	);
	return results;
}

export const generateWpcomImages: NonNullable<
	NonNullable< ProviderServices< WpcomConfig >[ 'ai' ] >[ 'generateImages' ]
> = async ( config, requests, onResult ) => {
	if ( ! config ) {
		throw new Error( 'Image generation requires a WordPress.com login (studio auth login).' );
	}
	const route = {
		url: `${ getAiGatewayBaseUrl() }/v1/images/generations`,
		editsUrl: `${ getAiGatewayBaseUrl() }/v1/images/edits`,
		headers: {
			authorization: `Bearer ${ config.token }`,
			'x-wpcom-ai-feature': IMAGE_FEATURE_SLUG,
		},
		model: IMAGE_MODEL_ALIAS,
	};
	return generateImagesOn( route, requests, onResult );
};

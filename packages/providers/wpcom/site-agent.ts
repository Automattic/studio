import { __, sprintf } from '@wordpress/i18n';

// Client for a WordPress.com site's own agent (the "site agent"), which runs on WordPress.com and
// edits the production site. One call sends one user message and streams the agent's turn back
// as Server-Sent Events carrying A2A JSON-RPC `TaskStatusUpdateEvent`s.

export type SiteAgentEvent =
	// A message from the agent while it keeps working.
	| { type: 'text'; text: string }
	// A step the agent is taking.
	| { type: 'progress'; summary: string }
	// The turn finished; `text` is the final reply in Markdown.
	| { type: 'completed'; text: string }
	// The turn ended any other way, or the server answered with an error.
	| { type: 'failed'; message: string };

// Shaped like Studio's chat images, so those can be passed as they are. The server keeps the bytes
// but not the name.
interface SiteAgentImage {
	name: string;
	mimeType: string;
	// Base64, without the `data:` prefix.
	dataBase64: string;
}

export interface SiteAgentTurnRequest {
	token: string;
	blogId: number;
	// Stable per conversation: the server keeps the history under it.
	sessionId: string;
	// May be empty when images are attached.
	text: string;
	images?: SiteAgentImage[];
	signal?: AbortSignal;
}

const SITE_AGENT_IMAGE_MIME_TYPES = [ 'image/png', 'image/jpeg', 'image/webp', 'image/gif' ];
const SITE_AGENT_MAX_IMAGES = 4;
const SITE_AGENT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function getDecodedBytes( dataBase64: string ): number {
	const normalized = dataBase64.replace( /\s/g, '' );
	const padding = normalized.endsWith( '==' ) ? 2 : normalized.endsWith( '=' ) ? 1 : 0;
	return Math.max( 0, Math.floor( ( normalized.length * 3 ) / 4 ) - padding );
}

// Why the server would not take these images, or null when it would.
export function getSiteAgentImagesError( images: SiteAgentImage[] = [] ): string | null {
	if ( images.length > SITE_AGENT_MAX_IMAGES ) {
		return sprintf(
			/* translators: %d: maximum number of images. */
			__( 'You can attach up to %d images per message.' ),
			SITE_AGENT_MAX_IMAGES
		);
	}
	for ( const image of images ) {
		if ( ! SITE_AGENT_IMAGE_MIME_TYPES.includes( image.mimeType ) ) {
			return __( 'Only PNG, JPEG, WebP and GIF images can be attached.' );
		}
		if ( getDecodedBytes( image.dataBase64 ) > SITE_AGENT_MAX_IMAGE_BYTES ) {
			return __( 'Images must be 5 MB or smaller.' );
		}
	}
	return null;
}

// The image travels as a data URI in `file.uri`: the server drops images sent in `file.bytes`.
function buildMessageParts( text: string, images: SiteAgentImage[] ) {
	return [
		...( text || images.length === 0 ? [ { type: 'text', text } ] : [] ),
		...images.map( ( image ) => ( {
			type: 'file',
			file: {
				name: image.name,
				mimeType: image.mimeType,
				uri: `data:${ image.mimeType };base64,${ image.dataBase64 }`,
			},
		} ) ),
	];
}

function getSiteAgentEndpoint( blogId: number ) {
	return `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/site-agent`;
}

// Whether this user can work on the site live through its agent. The server answers only an
// Automattician who manages the site, and reports `enabled` once the site has an agent runtime.
// Any other answer, including a refusal, means no.
export async function isSiteAgentAvailable(
	{ token, blogId }: { token: string; blogId: number },
	fetchImpl: typeof fetch = fetch
): Promise< boolean > {
	try {
		const response = await fetchImpl(
			`https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/managed-agent-runtime/site-agent`,
			{ headers: { Authorization: `Bearer ${ token }` } }
		);
		if ( ! response.ok ) return false;
		const status: unknown = await response.json();
		return isRecord( status ) && status.enabled === true && status.state === 'ready';
	} catch {
		return false;
	}
}

function isRecord( value: unknown ): value is Record< string, unknown > {
	return typeof value === 'object' && value !== null && ! Array.isArray( value );
}

function partsText( parts: unknown ): string {
	if ( ! Array.isArray( parts ) ) return '';
	return parts
		.map( ( part ) => ( isRecord( part ) && typeof part.text === 'string' ? part.text : '' ) )
		.join( '' );
}

function errorMessage( error: unknown ): string | undefined {
	if ( typeof error === 'string' ) return error;
	if ( isRecord( error ) && typeof error.message === 'string' ) return error.message;
	return undefined;
}

// Turns one decoded `data:` payload into an event. Returns null for payloads that carry nothing
// to show, such as a running status with no message.
export function parseSiteAgentEvent( payload: unknown ): SiteAgentEvent | null {
	if ( ! isRecord( payload ) ) return null;
	if ( payload.error !== undefined ) {
		return { type: 'failed', message: errorMessage( payload.error ) ?? __( 'Unknown error' ) };
	}
	const result = payload.result;
	if ( ! isRecord( result ) || ! isRecord( result.status ) ) return null;
	const { state, message } = result.status;
	const parts = isRecord( message ) && Array.isArray( message.parts ) ? message.parts : [];
	const first: unknown = parts[ 0 ];
	if ( state === 'completed' ) {
		return { type: 'completed', text: partsText( parts ) };
	}
	if ( state === 'running' || state === 'working' || state === 'submitted' ) {
		if ( ! isRecord( first ) ) return null;
		if ( first.type === 'progress' ) {
			const summary = isRecord( first.data ) ? first.data.summary : undefined;
			return typeof summary === 'string' && summary ? { type: 'progress', summary } : null;
		}
		const text = partsText( parts );
		return text ? { type: 'text', text } : null;
	}
	if ( typeof state === 'string' ) {
		return { type: 'failed', message: partsText( parts ) || state };
	}
	return null;
}

// Splits a stream of SSE text chunks into event data payloads. Feed it chunks as they arrive;
// call `flush` at the end of the stream for an event with no trailing blank line.
export function createSseParser() {
	let buffer = '';
	let data: string[] = [];
	const dispatch = ( out: string[] ) => {
		if ( data.length ) out.push( data.join( '\n' ) );
		data = [];
	};
	const readLine = ( line: string, out: string[] ) => {
		if ( line === '' ) {
			dispatch( out );
		} else if ( line.startsWith( 'data:' ) ) {
			data.push( line.slice( 5 ).replace( /^ /, '' ) );
		}
	};
	return {
		push( chunk: string ): string[] {
			buffer += chunk;
			const lines = buffer.split( /\r?\n/ );
			buffer = lines.pop() ?? '';
			const out: string[] = [];
			for ( const line of lines ) readLine( line, out );
			return out;
		},
		flush(): string[] {
			const out: string[] = [];
			if ( buffer ) readLine( buffer, out );
			buffer = '';
			dispatch( out );
			return out;
		},
	};
}

function decodePayload( data: string ): SiteAgentEvent | null {
	try {
		return parseSiteAgentEvent( JSON.parse( data ) );
	} catch {
		return null;
	}
}

async function readErrorResponse( response: Response ): Promise< string > {
	const body = await response.text().catch( () => '' );
	try {
		const json: unknown = JSON.parse( body );
		if ( isRecord( json ) ) {
			const message = errorMessage( json.error ) ?? errorMessage( json );
			if ( message ) return message;
		}
	} catch {
		// Not JSON; fall back to the status line.
	}
	return body.trim() || `${ response.status } ${ response.statusText }`.trim();
}

// Sends one message and yields the turn's events as they arrive. Ends after a `completed` or
// `failed` event. Aborting the signal stops the request; no timeout applies, as a turn can run
// for minutes.
export async function* streamSiteAgentTurn(
	{ token, blogId, sessionId, text, images = [], signal }: SiteAgentTurnRequest,
	fetchImpl: typeof fetch = fetch
): AsyncGenerator< SiteAgentEvent > {
	const imagesError = getSiteAgentImagesError( images );
	if ( imagesError ) {
		yield { type: 'failed', message: imagesError };
		return;
	}
	const response = await fetchImpl( getSiteAgentEndpoint( blogId ), {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${ token }`,
			'Content-Type': 'application/json',
			Accept: 'text/event-stream',
		},
		body: JSON.stringify( {
			jsonrpc: '2.0',
			id: crypto.randomUUID(),
			method: 'message/stream',
			params: { sessionId, message: { role: 'user', parts: buildMessageParts( text, images ) } },
		} ),
		signal,
	} );
	if ( ! response.ok ) {
		yield { type: 'failed', message: await readErrorResponse( response ) };
		return;
	}
	if ( ! response.body ) {
		yield { type: 'failed', message: __( 'The site agent sent an empty response.' ) };
		return;
	}
	const reader = response.body.pipeThrough( new TextDecoderStream() ).getReader();
	const parser = createSseParser();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			const payloads = done ? parser.flush() : parser.push( value );
			for ( const payload of payloads ) {
				const event = decodePayload( payload );
				if ( ! event ) continue;
				yield event;
				if ( event.type === 'completed' || event.type === 'failed' ) return;
			}
			if ( done ) break;
		}
	} finally {
		reader.cancel().catch( () => undefined );
	}
	yield { type: 'failed', message: __( 'The site agent ended the turn without a reply.' ) };
}

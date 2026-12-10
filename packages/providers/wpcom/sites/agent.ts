import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { __ } from '@wordpress/i18n';
import type { AiConnection } from '../../types';
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Model,
	TranscriptContext,
	SimpleStreamOptions,
} from '@earendil-works/pi-ai';

// Experimental: a WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it in place of Studio's model: each turn sends
// the user's message, and the site agent keeps the conversation's history under the chat's id.
// One call streams the turn back as Server-Sent Events carrying A2A JSON-RPC
// `TaskStatusUpdateEvent`s.

const API_ROOT = 'https://public-api.wordpress.com/wpcom/v2';
const PROVIDER = 'wpcom-site-agent';
const IMAGE_MIME_TYPES = [ 'image/png', 'image/jpeg', 'image/webp', 'image/gif' ];
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type SiteAgentEvent =
	// A message from the agent while it keeps working.
	| { type: 'text'; text: string }
	// A step the agent is taking.
	| { type: 'progress'; summary: string }
	// The turn finished; `text` is the final reply in Markdown.
	| { type: 'completed'; text: string }
	// The turn ended any other way, or the server answered with an error.
	| { type: 'failed'; message: string };

interface SiteAgentImage {
	mimeType: string;
	// Base64, without the `data:` prefix.
	data: string;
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

// Turns one decoded `data:` payload into an event, or null for one that carries nothing to show,
// such as a running status with no message.
function parseSiteAgentEvent( payload: unknown ): SiteAgentEvent | null {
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

// Splits SSE text chunks into event data payloads. `flush` ends the stream, for an event with no
// trailing blank line.
function createSseParser() {
	let buffer = '';
	let data: string[] = [];
	const dispatch = ( out: string[] ) => {
		if ( data.length ) out.push( data.join( '\n' ) );
		data = [];
	};
	const readLine = ( line: string, out: string[] ) => {
		if ( line === '' ) dispatch( out );
		else if ( line.startsWith( 'data:' ) ) data.push( line.slice( 5 ).replace( /^ /, '' ) );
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

function getDecodedBytes( data: string ): number {
	const normalized = data.replace( /\s/g, '' );
	const padding = normalized.endsWith( '==' ) ? 2 : normalized.endsWith( '=' ) ? 1 : 0;
	return Math.max( 0, Math.floor( ( normalized.length * 3 ) / 4 ) - padding );
}

// Why the server would refuse these images, or null when it takes them.
function getImagesError( images: SiteAgentImage[] ): string | null {
	if ( images.length > MAX_IMAGES ) {
		return __( 'The site’s agent takes up to 4 images per message.' );
	}
	for ( const image of images ) {
		if ( ! IMAGE_MIME_TYPES.includes( image.mimeType ) ) {
			return __( 'The site’s agent takes PNG, JPEG, WebP and GIF images.' );
		}
		if ( getDecodedBytes( image.data ) > MAX_IMAGE_BYTES ) {
			return __( 'The site’s agent takes images of 5 MB or smaller.' );
		}
	}
	return null;
}

// The newest user message: the site agent holds the rest of the conversation itself.
function getLatestUserMessage( context: TranscriptContext ) {
	const message = [ ...context.messages ].reverse().find( ( item ) => item.role === 'user' );
	const content = message?.role === 'user' ? message.content : '';
	if ( typeof content === 'string' ) return { text: content, images: [] };
	return {
		text: content
			.map( ( part ) => ( part.type === 'text' ? part.text : '' ) )
			.join( '\n' )
			.trim(),
		images: content.flatMap( ( part ) =>
			part.type === 'image' ? [ { mimeType: part.mimeType, data: part.data } ] : []
		),
	};
}

// An image travels as a data URI in `file.uri`: the server drops one sent in `file.bytes`.
function buildMessageParts( text: string, images: SiteAgentImage[] ) {
	return [
		...( text || images.length === 0 ? [ { type: 'text', text } ] : [] ),
		...images.map( ( image, index ) => ( {
			type: 'file',
			file: {
				name: `image-${ index + 1 }`,
				mimeType: image.mimeType,
				uri: `data:${ image.mimeType };base64,${ image.data }`,
			},
		} ) ),
	];
}

async function readErrorResponse( response: Response ): Promise< string > {
	const body = await response.text().catch( () => '' );
	try {
		const json: unknown = JSON.parse( body );
		const message = isRecord( json ) ? errorMessage( json.error ) ?? errorMessage( json ) : null;
		if ( message ) return message;
	} catch {
		// Not JSON; the status line explains it.
	}
	return body.trim() || `${ response.status } ${ response.statusText }`.trim();
}

interface SiteAgentTurnRequest {
	token: string;
	blogId: number;
	sessionId: string;
	text: string;
	images: SiteAgentImage[];
	signal?: AbortSignal;
}

// Sends one message and yields the turn's events as they arrive, ending after `completed` or
// `failed`. No timeout applies: a turn can run for minutes.
async function* streamSiteAgentTurn(
	{ token, blogId, sessionId, text, images, signal }: SiteAgentTurnRequest,
	fetchImpl: typeof fetch = fetch
): AsyncGenerator< SiteAgentEvent > {
	const imagesError = getImagesError( images );
	if ( imagesError ) {
		yield { type: 'failed', message: imagesError };
		return;
	}
	const response = await fetchImpl( `${ API_ROOT }/sites/${ blogId }/ai/agent/site-agent`, {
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
		yield { type: 'failed', message: __( 'The site’s agent sent an empty response.' ) };
		return;
	}
	const reader = response.body.pipeThrough( new TextDecoderStream() ).getReader();
	const parser = createSseParser();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			for ( const payload of done ? parser.flush() : parser.push( value ) ) {
				let event: SiteAgentEvent | null = null;
				try {
					event = parseSiteAgentEvent( JSON.parse( payload ) );
				} catch {
					continue;
				}
				if ( ! event ) continue;
				yield event;
				if ( event.type === 'completed' || event.type === 'failed' ) return;
			}
			if ( done ) break;
		}
	} finally {
		reader.cancel().catch( () => undefined );
	}
	yield { type: 'failed', message: __( 'The site’s agent ended the turn without a reply.' ) };
}

const MODEL: Model< Api > = {
	id: 'site-agent',
	name: 'Site agent',
	api: PROVIDER,
	provider: PROVIDER,
	baseUrl: API_ROOT,
	reasoning: false,
	input: [ 'text', 'image' ],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	// The site agent keeps the history, so Studio never needs to compact it.
	contextWindow: 100_000_000,
	maxTokens: 100_000,
};

/**
 * One turn of the site agent as one pi assistant message: the steps it takes stream as thinking,
 * and what it says as text. Every message it sends while working is kept; the final reply can
 * repeat the last of them.
 */
async function runTurn(
	request: Omit< SiteAgentTurnRequest, 'text' | 'images' | 'signal' >,
	context: TranscriptContext,
	options: SimpleStreamOptions | undefined,
	stream: AssistantMessageEventStream,
	fetchImpl: typeof fetch
) {
	const output: AssistantMessage = {
		role: 'assistant',
		content: [],
		api: MODEL.api,
		provider: MODEL.provider,
		model: MODEL.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: 'stop',
		timestamp: Date.now(),
	};
	const steps: string[] = [];
	const replies: string[] = [];
	const addBlock = ( type: 'text' | 'thinking', value: string ) => {
		const contentIndex = output.content.length;
		output.content.push( type === 'text' ? { type, text: value } : { type, thinking: value } );
		stream.push( { type: `${ type }_start`, contentIndex, partial: output } );
		stream.push( { type: `${ type }_delta`, contentIndex, delta: value, partial: output } );
		stream.push( { type: `${ type }_end`, contentIndex, content: value, partial: output } );
	};
	stream.push( { type: 'start', partial: output } );
	try {
		const { text, images } = getLatestUserMessage( context );
		for await ( const event of streamSiteAgentTurn(
			{ ...request, text, images, signal: options?.signal },
			fetchImpl
		) ) {
			if ( event.type === 'progress' && steps.at( -1 ) !== event.summary ) {
				steps.push( event.summary );
				addBlock( 'thinking', event.summary );
			} else if ( event.type === 'text' ) {
				replies.push( event.text );
				addBlock( 'text', event.text );
			} else if ( event.type === 'completed' ) {
				if ( event.text && replies.at( -1 ) !== event.text ) addBlock( 'text', event.text );
				stream.push( { type: 'done', reason: 'stop', message: output } );
				return;
			} else if ( event.type === 'failed' ) {
				throw new Error( event.message );
			}
		}
	} catch ( error ) {
		const aborted = options?.signal?.aborted ?? false;
		output.stopReason = aborted ? 'aborted' : 'error';
		output.errorMessage = aborted ? undefined : errorMessage( error ) ?? String( error );
		stream.push( { type: 'error', reason: output.stopReason, error: output } );
	}
}

// The chat's connection to the site agent: pi runs the turn through it as through a model.
export function createSiteAgentConnection(
	request: { token: string; blogId: number; sessionId: string },
	fetchImpl: typeof fetch = fetch
): AiConnection {
	return {
		piProvider: PROVIDER,
		apiKey: request.token,
		model: MODEL,
		stream( _model, context, options ) {
			const stream = createAssistantMessageEventStream();
			void runTurn( request, context, options, stream, fetchImpl ).finally( () => stream.end() );
			return stream;
		},
	};
}

// Whether WordPress.com runs an agent on the site, from its runtime status. A failed check counts
// as none, so the chat keeps Studio's model.
export async function hasSiteAgent(
	token: string,
	blogId: number,
	fetchImpl: typeof fetch = fetch
): Promise< boolean > {
	try {
		const response = await fetchImpl(
			`${ API_ROOT }/sites/${ blogId }/managed-agent-runtime/site-agent`,
			{ headers: { Authorization: `Bearer ${ token }` } }
		);
		if ( ! response.ok ) return false;
		const status: unknown = await response.json();
		return isRecord( status ) && status.enabled === true;
	} catch {
		return false;
	}
}

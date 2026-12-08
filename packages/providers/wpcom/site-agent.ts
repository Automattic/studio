import { __ } from '@wordpress/i18n';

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

export interface SiteAgentTurnRequest {
	token: string;
	blogId: number;
	// Stable per conversation: the server keeps the history under it.
	sessionId: string;
	text: string;
	signal?: AbortSignal;
}

function getSiteAgentEndpoint( blogId: number ) {
	return `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/site-agent`;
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
	{ token, blogId, sessionId, text, signal }: SiteAgentTurnRequest,
	fetchImpl: typeof fetch = fetch
): AsyncGenerator< SiteAgentEvent > {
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
			params: { sessionId, message: { role: 'user', parts: [ { type: 'text', text } ] } },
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

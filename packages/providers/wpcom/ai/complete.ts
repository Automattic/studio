import { toBase64 } from '../../base64';
import { getAiGatewayBaseUrl } from './gateway';
import type { CompletionContent, CompletionRequest, CompletionResult } from '../../types';
import type { WpcomConfig } from '../config';

// The proxy's strongest tier on its Anthropic Messages route.
const COMPLETION_MODEL = 'strong-2';
// The proxy ends a call at 240 seconds, streamed or not; this many tokens fit in it.
const MAX_TOKENS = 20_000;
const RETRY_DELAYS_SECONDS = [ 3, 10, 30 ];

class CompletionError extends Error {
	constructor(
		message: string,
		/** How many times the same request is worth sending again. */
		readonly retries: number
	) {
		super( message );
	}
}

const contentOf = ( content: string | CompletionContent[] ) =>
	typeof content === 'string'
		? content
		: content.map( ( part ) =>
				part.type === 'text'
					? part
					: {
							type: 'image',
							source: { type: 'base64', media_type: part.mediaType, data: toBase64( part.bytes ) },
					  }
		  );

interface StreamEvent {
	type?: string;
	message?: { usage?: { input_tokens?: number } };
	delta?: { type?: string; text?: string; stop_reason?: string };
	usage?: { output_tokens?: number };
	error?: { type?: string; message?: string };
}

/** Reads an answer sent as server-sent events; throws when it breaks off before its end. */
async function readAnswer( response: Response ): Promise< CompletionResult > {
	const answer: CompletionResult = { text: '', usage: { inputTokens: 0, outputTokens: 0 } };
	const reader = response.body!.pipeThrough( new TextDecoderStream() ).getReader();
	let pending = '';
	for (;;) {
		const { done, value } = await reader.read();
		if ( done ) {
			throw new Error( 'The model’s answer broke off.' );
		}
		const lines = ( pending + value ).split( '\n' );
		pending = lines.pop()!;
		for ( const line of lines ) {
			if ( ! line.startsWith( 'data:' ) ) {
				continue;
			}
			const event = JSON.parse( line.slice( 'data:'.length ) ) as StreamEvent;
			if ( event.type === 'message_start' ) {
				answer.usage.inputTokens = event.message?.usage?.input_tokens ?? 0;
			} else if ( event.type === 'content_block_delta' && event.delta?.type === 'text_delta' ) {
				answer.text += event.delta.text ?? '';
			} else if ( event.type === 'message_delta' ) {
				answer.usage.outputTokens = event.usage?.output_tokens ?? 0;
				if ( event.delta?.stop_reason === 'max_tokens' ) {
					answer.cutOff = true;
				}
			} else if ( event.type === 'message_stop' ) {
				return answer;
			} else if ( event.type === 'error' ) {
				const message = event.error?.message ?? 'The model’s answer broke off.';
				const ranOutOfTime =
					event.error?.type === 'stream_truncated' && message.includes( 'cURL error 28' );
				throw new CompletionError( message, ranOutOfTime ? 1 : RETRY_DELAYS_SECONDS.length );
			}
		}
	}
}

const wait = ( seconds: number, signal?: AbortSignal ) =>
	new Promise< void >( ( resolve, reject ) => {
		const stop = () => {
			clearTimeout( timer );
			reject( signal!.reason );
		};
		const timer = setTimeout( () => {
			signal?.removeEventListener( 'abort', stop );
			resolve();
		}, seconds * 1000 );
		signal?.addEventListener( 'abort', stop, { once: true } );
	} );

export async function completeWithWpcom(
	config: WpcomConfig | undefined,
	request: CompletionRequest
): Promise< CompletionResult > {
	if ( ! config ) {
		throw new Error( 'Sign in to WordPress.com to use its models.' );
	}
	const body = JSON.stringify( {
		model: COMPLETION_MODEL,
		// A long answer sent in one piece leaves the connection silent until a server closes it.
		stream: true,
		max_tokens: Math.min( request.maxTokens ?? MAX_TOKENS, MAX_TOKENS ),
		system: request.system.map( ( text ) => ( { type: 'text', text } ) ),
		messages: request.messages.map( ( message ) => ( {
			role: message.role,
			content: contentOf( message.content ),
		} ) ),
	} );
	for ( let attempt = 0; ; attempt++ ) {
		let failure: Error;
		let retries = RETRY_DELAYS_SECONDS.length;
		try {
			const response = await fetch( `${ getAiGatewayBaseUrl() }/v1/messages`, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${ config.token }`,
					'x-wpcom-ai-feature': 'studio-agent',
					'anthropic-version': '2023-06-01',
					'content-type': 'application/json',
				},
				body,
				signal: request.signal,
			} );
			if ( response.ok ) {
				return await readAnswer( response );
			}
			const reason = await response.text();
			const transient =
				( [ 417, 429 ].includes( response.status ) || response.status >= 500 ) &&
				! reason.includes( 'cost_cap_exceeded' );
			failure = new CompletionError(
				`WordPress.com AI proxy HTTP ${ response.status } for a ${ Math.round(
					body.length / 1024
				) } KB request: ${ reason.slice( 0, 300 ) }`,
				transient ? retries : 0
			);
		} catch ( error ) {
			failure = error as Error;
		}
		if ( failure instanceof CompletionError ) {
			retries = failure.retries;
		}
		if ( attempt >= retries || request.signal?.aborted ) {
			throw failure;
		}
		await wait( RETRY_DELAYS_SECONDS[ attempt ], request.signal );
	}
}

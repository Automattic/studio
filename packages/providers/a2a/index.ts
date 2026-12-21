import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import type { AgentClient, AiConnection } from '../types';
import type { AssistantMessage, TextContent, TranscriptContext } from '@earendil-works/pi-ai';

export { readAgentIcon } from './icon';

const agentCard = z.object( {
	url: z.url( { protocol: /^https?$/ } ),
	name: z.string(),
	capabilities: z.object( { streaming: z.boolean().optional() } ),
	defaultInputModes: z.array( z.string() ),
} );

interface RequestOptions extends Pick< RequestInit, 'redirect' > {
	headers?: HeadersInit;
	signal?: AbortSignal;
}

export async function readAgentCard( url: string | URL, options: RequestOptions = {} ) {
	const site = new URL( url );
	const explicit = site.pathname.endsWith( '.json' ) || site.search;
	const cardUrl = new URL( site );
	if ( ! explicit ) {
		cardUrl.pathname = `${ site.pathname.replace( /\/$/, '' ) }/.well-known/agent-card.json`;
	}
	const request = {
		headers: requestHeaders( options.headers, 'application/json' ),
		signal: options.signal,
		redirect: options.redirect,
	};
	let response = await fetch( cardUrl, request );
	// A custom Card URL need not end in .json.
	if ( ! explicit && site.pathname !== '/' && response.status === 404 ) {
		await response.body?.cancel();
		response = await fetch( site, request );
	}
	if ( ! response.ok ) {
		await response.body?.cancel();
		throw new Error( `A2A Agent Card: HTTP ${ response.status }` );
	}
	return agentCard.parse( await response.json() );
}

const parts = z.array( z.object( { kind: z.string(), text: z.string().optional() } ) );
const status = z.object( {
	state: z.string(),
	message: z.object( { messageId: z.string().optional(), parts } ).optional(),
} );
const artifact = z.object( { artifactId: z.string(), parts } );
const task = z.object( {
	kind: z.literal( 'task' ),
	id: z.string(),
	status,
	artifacts: z.array( artifact ).optional(),
} );
const streamResult = z.discriminatedUnion( 'kind', [
	task,
	z.object( {
		kind: z.literal( 'artifact-update' ),
		taskId: z.string(),
		artifact,
		append: z.boolean().optional(),
		lastChunk: z.boolean().optional(),
	} ),
	z.object( {
		kind: z.literal( 'status-update' ),
		taskId: z.string(),
		status,
		final: z.boolean(),
	} ),
] );
const rpcResponse = z.object( {
	result: z.unknown().optional(),
	error: z.object( { message: z.string() } ).optional(),
} );

function rpcResult( payload: unknown ) {
	const { result, error } = rpcResponse.parse( payload );
	if ( error ) throw new Error( error.message );
	return result;
}

function requestHeaders( headers: HeadersInit | undefined, accept: string ) {
	const result = new Headers( headers );
	result.set( 'Accept', accept );
	return result;
}

async function* sseData( body: ReadableStream< Uint8Array > ) {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let data: string[] = [];
	try {
		for (;;) {
			const { done, value } = await reader.read();
			buffer += decoder.decode( value, { stream: ! done } );
			const lines = buffer.split( /\r?\n/ );
			if ( ! done ) buffer = lines.pop() ?? '';
			for ( const line of lines ) {
				if ( line.startsWith( 'data:' ) ) {
					data.push( line.slice( 5 ).replace( /^ /, '' ) );
				} else if ( line === '' && data.length ) {
					yield data.join( '\n' );
					data = [];
				}
			}
			if ( done ) {
				if ( data.length ) yield data.join( '\n' );
				return;
			}
		}
	} finally {
		void reader.cancel().catch( () => undefined );
	}
}

function messageParts( context: TranscriptContext ) {
	// The server holds the chat history; only send this turn's user input.
	const { messages } = context;
	let turnStart = messages.length;
	while ( turnStart > 0 && messages[ turnStart - 1 ].role !== 'assistant' ) turnStart--;
	const userMessages = messages.slice( turnStart ).filter( ( message ) => message.role === 'user' );
	if ( ! userMessages.length ) return [ { kind: 'text', text: '' } ];
	const content = userMessages.flatMap( ( { content } ) =>
		typeof content === 'string' ? [ { type: 'text' as const, text: content } ] : content
	);
	if ( content.filter( ( part ) => part.type === 'image' ).length > 4 ) {
		throw new Error( __( 'The site’s agent takes up to 4 images per message.' ) );
	}
	return content.map( ( part ) => {
		if ( part.type === 'text' ) return { kind: 'text', text: part.text };
		// Bound the payload like the site-agent client, but let the server decide which MIME types it accepts.
		const bytes = part.data.replace( /\s/g, '' );
		const padding = bytes.endsWith( '==' ) ? 2 : bytes.endsWith( '=' ) ? 1 : 0;
		const decodedSize = Math.floor( ( ( bytes.length - padding ) * 3 ) / 4 );
		if ( decodedSize > 5 * 1024 * 1024 ) {
			throw new Error( __( 'The site’s agent takes images of 5 MB or smaller.' ) );
		}
		return { kind: 'file', file: { mimeType: part.mimeType, bytes } };
	} );
}

interface EndpointOptions extends Pick< RequestInit, 'redirect' > {
	endpoint: string;
	headers?: HeadersInit;
	// Refresh rejected credentials without restarting an accepted turn (e.g. during polling).
	refreshHeaders?: ( signal?: AbortSignal ) => Promise< HeadersInit >;
}

type ConnectionOptions = { contextId: string; model?: string; client?: AgentClient } & (
	| EndpointOptions
	| { resolve: ( signal?: AbortSignal ) => Promise< EndpointOptions > }
);

const PROVIDER = 'a2a';

// Agents API's A2A client context extension: tells the site's agent which app the user is
// writing from (the connection's `client`), so it can say where it's replying.
const CLIENT_CONTEXT_EXTENSION =
	'https://github.com/Automattic/agents-api/blob/main/docs/external-clients.md#a2a-client-context-v1';

export function createA2AConnection( connection: ConnectionOptions ): AiConnection {
	return {
		piProvider: PROVIDER,
		apiKey: 'a2a', // pi requires a placeholder; only the caller's headers go on the wire.
		model: {
			id: connection.model ?? PROVIDER,
			name: connection.model ?? 'A2A',
			api: PROVIDER,
			provider: PROVIDER,
			baseUrl: 'endpoint' in connection ? connection.endpoint : '',
			reasoning: false,
			input: [ 'text', 'image' ],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			// The remote agent manages its own context window.
			contextWindow: 100_000_000,
			maxTokens: 100_000,
		},
		stream( model, context, options ) {
			const stream = createAssistantMessageEventStream();
			const output: AssistantMessage = {
				role: 'assistant',
				content: [],
				api: model.api,
				provider: model.provider,
				model: model.id,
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
			const signal = options?.signal;
			const openBlocks = new Set< number >();
			const endBlock = ( contentIndex: number ) => {
				if ( openBlocks.delete( contentIndex ) ) {
					const { text } = output.content[ contentIndex ] as TextContent;
					stream.push( { type: 'text_end', contentIndex, content: text, partial: output } );
				}
			};
			const write = ( text: string, contentIndex = output.content.length ) => {
				const previous = output.content[ contentIndex ] as TextContent | undefined;
				if ( previous?.text === text ) return;
				output.content[ contentIndex ] = { type: 'text', text };
				if ( ! openBlocks.has( contentIndex ) ) {
					openBlocks.add( contentIndex );
					stream.push( { type: 'text_start', contentIndex, partial: output } );
				}
				const delta =
					previous && text.startsWith( previous.text ) ? text.slice( previous.text.length ) : text;
				stream.push( { type: 'text_delta', contentIndex, delta, partial: output } );
			};
			stream.push( { type: 'start', partial: output } );
			void runTurn( connection, context, signal, write, endBlock )
				.then( () => {
					signal?.throwIfAborted();
					for ( const index of openBlocks ) endBlock( index );
					stream.push( { type: 'done', reason: 'stop', message: output } );
				} )
				.catch( ( error: unknown ) => {
					output.stopReason = signal?.aborted ? 'aborted' : 'error';
					output.errorMessage = signal?.aborted
						? undefined
						: error instanceof Error
						? error.message
						: String( error );
					stream.push( { type: 'error', reason: output.stopReason, error: output } );
				} )
				.finally( () => stream.end() );
			return stream;
		},
	};
}

function partsText( content: z.infer< typeof parts > ) {
	return content.map( ( part ) => ( part.kind === 'text' ? part.text : '' ) ).join( '' );
}

async function runTurn(
	connection: ConnectionOptions,
	context: TranscriptContext,
	signal: AbortSignal | undefined,
	write: ( text: string, index: number ) => void,
	endBlock: ( index: number ) => void
) {
	signal?.throwIfAborted();
	const endpoint = 'resolve' in connection ? await connection.resolve( signal ) : connection;
	let requestAuth = endpoint.headers;
	let refreshHeaders = endpoint.refreshHeaders;
	const call = async ( method: string, params: object, accept: string ) => {
		const body = JSON.stringify( { jsonrpc: '2.0', id: crypto.randomUUID(), method, params } );
		const send = () => {
			const headers = requestHeaders( requestAuth, accept );
			headers.set( 'Content-Type', 'application/json' );
			if ( connection.client ) {
				headers.set( 'A2A-Extensions', CLIENT_CONTEXT_EXTENSION );
			}
			return fetch( endpoint.endpoint, {
				method: 'POST',
				headers,
				body,
				signal,
				redirect: endpoint.redirect,
			} );
		};
		let response = await send();
		if ( refreshHeaders && response.status === 401 ) {
			await response.body?.cancel();
			signal?.throwIfAborted();
			requestAuth = await refreshHeaders( signal );
			refreshHeaders = undefined;
			response = await send();
		}
		if ( ! response.ok ) {
			const payload: unknown = await response.json().catch( () => undefined );
			const parsed = rpcResponse.safeParse( payload );
			throw new Error(
				( parsed.success && parsed.data.error?.message ) ||
					`A2A ${ method }: HTTP ${ response.status }`
			);
		}
		return response;
	};
	const replies: string[] = [];
	const artifacts = new Map< string, number >();
	const updateArtifact = (
		value: z.infer< typeof artifact >,
		append = false,
		lastChunk = false
	) => {
		const index = artifacts.get( value.artifactId ) ?? replies.length;
		const text = ( append ? replies[ index ] ?? '' : '' ) + partsText( value.parts );
		if ( text || artifacts.has( value.artifactId ) ) {
			artifacts.set( value.artifactId, index );
			replies[ index ] = text;
			write( text, index );
			if ( lastChunk ) endBlock( index );
		}
	};
	// An agent that edits a message, such as while it streams, sends it again under its ID.
	const messages = new Map< string, number >();
	const showMessage = ( message: z.infer< typeof status >[ 'message' ] ) => {
		const text = partsText( message?.parts ?? [] );
		const id = message?.messageId;
		const index = id === undefined ? undefined : messages.get( id );
		if ( index !== undefined ) {
			replies[ index ] = text;
			write( text, index );
		} else if ( text && ! replies.includes( text ) && text !== replies.join( '' ) ) {
			if ( id !== undefined ) messages.set( id, replies.length );
			replies.push( text );
			write( text, replies.length - 1 );
		}
	};
	const finish = ( current: z.infer< typeof status > ) => {
		const text = partsText( current.message?.parts ?? [] );
		if ( current.state !== 'completed' && current.state !== 'input-required' ) {
			throw new Error( text || `A2A task: ${ current.state }` );
		}
		// A final status can carry the full reply after only part of its artifact was streamed.
		if (
			current.state === 'completed' &&
			replies.length === 1 &&
			artifacts.size === 1 &&
			text.startsWith( replies[ 0 ] )
		) {
			write( text, 0 );
		} else {
			showMessage( current.message );
		}
	};

	const response = await call(
		'message/stream',
		{
			message: {
				kind: 'message',
				role: 'user',
				messageId: crypto.randomUUID(),
				contextId: connection.contextId,
				parts: messageParts( context ),
				...( connection.client && {
					extensions: [ CLIENT_CONTEXT_EXTENSION ],
					metadata: { [ CLIENT_CONTEXT_EXTENSION ]: { client: connection.client } },
				} ),
			},
			...( connection.model && { metadata: { model: connection.model } } ),
		},
		'text/event-stream'
	);
	let taskId: string | undefined;
	if ( response.body ) {
		for await ( const data of sseData( response.body ) ) {
			const result = streamResult.parse( rpcResult( JSON.parse( data ) ) );
			taskId = result.kind === 'task' ? result.id : result.taskId;
			if ( result.kind === 'artifact-update' ) {
				updateArtifact( result.artifact, result.append, result.lastChunk );
			} else if (
				( result.kind === 'status-update' && result.final ) ||
				result.status.state === 'input-required'
			) {
				return finish( result.status );
			} else if ( result.status.state === 'submitted' || result.status.state === 'working' ) {
				showMessage( result.status.message );
			}
		}
	}
	if ( ! taskId ) throw new Error( __( 'The site’s agent ended the turn without a task ID.' ) );

	for ( let backoff = 250; ; backoff = Math.min( backoff * 2, 4_000 ) ) {
		await new Promise< void >( ( resolve, reject ) => {
			signal?.throwIfAborted();
			const timer = setTimeout( resolve, backoff );
			signal?.addEventListener(
				'abort',
				() => {
					clearTimeout( timer );
					reject( signal.reason );
				},
				{ once: true }
			);
		} );
		const poll = await call( 'tasks/get', { id: taskId }, 'application/json' );
		const snapshot = task.parse( rpcResult( await poll.json() ) );
		if (
			[ 'completed', 'failed', 'canceled', 'rejected', 'input-required' ].includes(
				snapshot.status.state
			)
		) {
			for ( const item of snapshot.artifacts ?? [] ) updateArtifact( item );
			return finish( snapshot.status );
		}
	}
}

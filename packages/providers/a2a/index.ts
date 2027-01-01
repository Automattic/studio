import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { createRpcRequest, requestHeaders, type AgentFetch, type EndpointOptions } from './request';
import type {
	AgentClient,
	AiConnection,
	Mention,
	SiteConversationFile,
	SiteQuestionAnswer,
} from '../types';
import type { AssistantMessage, TextContent, TranscriptContext } from '@earendil-works/pi-ai';

export { getConversation, listConversations } from './conversations';
export { readAgentIcon } from './icon';

// The A2A version this client chats in, sent as a header with every turn's requests.
const PROTOCOL_VERSION = '1.0';

const agentCard = z.object( {
	name: z.string(),
	capabilities: z.object( { streaming: z.boolean().optional() } ),
	defaultInputModes: z.array( z.string() ),
	// Cards from before A2A 1.0 have none.
	supportedInterfaces: z
		.array(
			z.object( { url: z.string(), protocolBinding: z.string(), protocolVersion: z.string() } )
		)
		.default( [] ),
} );
const endpointUrl = z.url( { protocol: /^https?$/ } );

// The agent has no endpoint this client can talk to.
export class UnsupportedAgentError extends Error {
	constructor() {
		super( __( 'This agent doesn’t support A2A 1.0 over JSON-RPC.' ) );
		this.name = 'UnsupportedAgentError';
	}
}

interface RequestOptions extends Pick< RequestInit, 'redirect' > {
	fetch?: AgentFetch;
	headers?: HeadersInit;
	signal?: AbortSignal;
}

// Reads an agent's card, with the `url` of its first JSON-RPC interface for A2A 1.0.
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
	const send = options.fetch ?? fetch;
	let response = await send( cardUrl, request );
	// A custom Card URL need not end in .json.
	if ( ! explicit && site.pathname !== '/' && response.status === 404 ) {
		await response.body?.cancel();
		response = await send( site, request );
	}
	if ( ! response.ok ) {
		await response.body?.cancel();
		throw new Error( `A2A Agent Card: HTTP ${ response.status }` );
	}
	const { supportedInterfaces, ...card } = agentCard.parse( await response.json() );
	const supported = supportedInterfaces.find(
		( { protocolBinding, protocolVersion } ) =>
			protocolBinding === 'JSONRPC' && protocolVersion === PROTOCOL_VERSION
	);
	if ( ! supported ) throw new UnsupportedAgentError();
	return { ...card, url: endpointUrl.parse( supported.url ) };
}

const parts = z.array( z.object( { text: z.string().optional() } ) ).default( [] );
const messageSchema = z.object( {
	messageId: z.string().optional(),
	contextId: z.string().optional(),
	taskId: z.string().optional(),
	parts,
} );
// Agents API's account of who answered, when the site routed the message among its agents.
const metadataSchema = z
	.object( {
		responders: z
			.array( z.object( { agent_slug: z.string(), reply: z.string().optional() } ) )
			.optional()
			.catch( undefined ),
	} )
	.nullish();
const statusSchema = z.object( { state: z.string(), message: messageSchema.optional() } );
const artifactSchema = z.object( { artifactId: z.string(), parts } );
const taskSchema = z.object( {
	id: z.string(),
	contextId: z.string().optional(),
	status: statusSchema,
	history: z
		.array(
			messageSchema.extend( { messageId: z.string(), role: z.string() } ).nullable().catch( null )
		)
		.nullish()
		.catch( undefined ),
	artifacts: z.array( artifactSchema ).optional(),
	metadata: metadataSchema,
} );
// Each event holds one of these.
const streamResponse = z.object( {
	task: taskSchema.optional(),
	message: messageSchema.optional(),
	statusUpdate: z
		.object( {
			taskId: z.string(),
			contextId: z.string().optional(),
			status: statusSchema,
			metadata: metadataSchema,
		} )
		.optional(),
	artifactUpdate: z
		.object( {
			taskId: z.string(),
			contextId: z.string().optional(),
			artifact: artifactSchema,
			append: z.boolean().optional(),
			lastChunk: z.boolean().optional(),
		} )
		.optional(),
} );
type Message = z.infer< typeof messageSchema >;
type Status = z.infer< typeof statusSchema >;
type Artifact = z.infer< typeof artifactSchema >;

const PAUSED_STATES = [ 'TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED' ];
const END_STATES = [
	'TASK_STATE_COMPLETED',
	'TASK_STATE_FAILED',
	'TASK_STATE_CANCELED',
	'TASK_STATE_REJECTED',
	...PAUSED_STATES,
];

const TASK_NOT_FOUND = -32001;
// Failed status checks in a row that end a reply: close to half a minute at the longest delay, so a
// restarting site or an agent's per-minute rate limit has time to recover.
const MAX_POLL_FAILURES = 10;
const rpcResponse = z.object( {
	result: z.unknown().optional(),
	error: z.object( { code: z.unknown(), message: z.string() } ).optional(),
} );

class RpcError extends Error {
	readonly code: unknown;

	constructor( { code, message }: { code?: unknown; message: string } ) {
		super( message );
		this.code = code;
	}
}

class ConnectionLostError extends Error {
	constructor() {
		super( __( 'The connection to the agent was lost before it finished replying.' ) );
	}
}

function rpcResult( payload: unknown ) {
	const { result, error } = rpcResponse.parse( payload );
	if ( error ) throw new RpcError( error );
	return result;
}

// The JSON-RPC responses in a stream. A server may answer an error with plain JSON instead.
async function* rpcPayloads( response: Response ): AsyncGenerator< unknown > {
	if ( response.headers.get( 'Content-Type' )?.startsWith( 'application/json' ) ) {
		yield await response.json();
		return;
	}
	if ( ! response.body ) return;
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let data: string[] = [];
	try {
		for (;;) {
			const { done, value } = await reader.read().catch( () => {
				throw new ConnectionLostError();
			} );
			buffer += decoder.decode( value, { stream: ! done } );
			const lines = buffer.split( /\r?\n/ );
			if ( ! done ) buffer = lines.pop() ?? '';
			for ( const line of lines ) {
				if ( line.startsWith( 'data:' ) ) {
					data.push( line.slice( 5 ).replace( /^ /, '' ) );
				} else if ( line === '' && data.length ) {
					yield JSON.parse( data.join( '\n' ) );
					data = [];
				}
			}
			if ( done ) {
				if ( ! data.length ) return;
				let last: unknown;
				try {
					last = JSON.parse( data.join( '\n' ) );
				} catch {
					throw new ConnectionLostError(); // The stream was cut off inside an event.
				}
				yield last;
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
	if ( ! userMessages.length ) return [ { text: '' } ];
	const content = userMessages.flatMap( ( { content } ) =>
		typeof content === 'string' ? [ { type: 'text' as const, text: content } ] : content
	);
	if ( content.filter( ( part ) => part.type === 'image' ).length > 4 ) {
		throw new Error( __( 'The site’s agent takes up to 4 images per message.' ) );
	}
	return content.map( ( part ) => {
		if ( part.type === 'text' ) return { text: part.text };
		// Bound the payload like the site-agent client, but let the server decide which MIME types it accepts.
		const raw = part.data.replace( /\s/g, '' );
		const padding = raw.endsWith( '==' ) ? 2 : raw.endsWith( '=' ) ? 1 : 0;
		const decodedSize = Math.floor( ( ( raw.length - padding ) * 3 ) / 4 );
		if ( decodedSize > 5 * 1024 * 1024 ) {
			throw new Error( __( 'The site’s agent takes images of 5 MB or smaller.' ) );
		}
		return { raw, mediaType: part.mimeType };
	} );
}

// Where a chat with an agent stands. Pass it back as options to continue it with the next message.
export interface A2AConversation {
	contextId: string;
	// The task waiting for the user's next message.
	taskId?: string;
}

type ConnectionOptions = Partial< A2AConversation > & {
	agentId?: string;
	model?: string;
	client?: AgentClient;
	// Who the message mentions, for a site that routes it among its agents. Without
	// this, even empty, the chat has one agent and shows only the task's own reply.
	mentions?: Mention[];
	files?: SiteConversationFile[];
	answer?: SiteQuestionAnswer;
	// What was said in the chat out of the agent's sight, sent ahead of the message.
	missed?: string;
	// Called as each turn settles, including one that fails after the server named its context.
	onConversation?: ( conversation: A2AConversation ) => void;
} & ( EndpointOptions | { resolve: ( signal?: AbortSignal ) => Promise< EndpointOptions > } );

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
			// The agent that answered, so the chat can say who wrote each reply.
			const output: AssistantMessage & { agent?: string } = {
				role: 'assistant',
				...( connection.agentId && { agent: connection.agentId } ),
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
			const credit = ( contentIndex: number, agent: string ) => {
				Object.assign( output.content[ contentIndex ], { agent } );
			};
			stream.push( { type: 'start', partial: output } );
			void runTurn( connection, context, signal, write, endBlock, credit )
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
	return content.map( ( part ) => part.text ?? '' ).join( '' );
}

function wait( ms: number, signal: AbortSignal | undefined ) {
	return new Promise< void >( ( resolve, reject ) => {
		signal?.throwIfAborted();
		const timer = setTimeout( resolve, ms );
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout( timer );
				reject( signal.reason );
			},
			{ once: true }
		);
	} );
}

async function runTurn(
	connection: ConnectionOptions,
	context: TranscriptContext,
	signal: AbortSignal | undefined,
	write: ( text: string, index: number ) => void,
	endBlock: ( index: number ) => void,
	credit: ( index: number, agent: string ) => void
) {
	signal?.throwIfAborted();
	const endpoint = 'resolve' in connection ? await connection.resolve( signal ) : connection;
	const streaming = ! connection.answer && ( endpoint.streaming ?? true );
	const { request, credentialsRejected } = createRpcRequest( endpoint, {
		'A2A-Version': PROTOCOL_VERSION,
		...( connection.client && { 'A2A-Extensions': CLIENT_CONTEXT_EXTENSION } ),
	} );
	const call = async ( method: string, params: object, accept: string, callSignal = signal ) => {
		const response = await request( method, params, accept, callSignal );
		if ( ! response.ok ) {
			const payload: unknown = await response.json().catch( () => undefined );
			const parsed = rpcResponse.safeParse( payload );
			if ( parsed.success && parsed.data.error?.message ) throw new RpcError( parsed.data.error );
			if ( connection.answer ) throw new Error( __( 'The site didn’t accept the answer.' ) );
			throw new Error( `A2A ${ method }: HTTP ${ response.status }` );
		}
		return response;
	};
	const replies: string[] = [];
	const artifacts = new Map< string, number >();
	const updateArtifact = ( value: Artifact, append = false, lastChunk = false ) => {
		const known = artifacts.get( value.artifactId );
		const text =
			( append && known !== undefined ? replies[ known ] : '' ) + partsText( value.parts );
		if ( ! text && known === undefined ) return;
		// The artifact can repeat or complete a reply a status message already showed.
		const shown = replies
			.map(
				( reply, index ) =>
					reply && text.startsWith( reply ) && ! [ ...artifacts.values() ].includes( index )
			)
			.lastIndexOf( true );
		const index = known ?? ( shown === -1 ? replies.length : shown );
		artifacts.set( value.artifactId, index );
		replies[ index ] = text;
		write( text, index );
		if ( lastChunk ) endBlock( index );
	};
	// An agent that edits a message, such as while it streams, sends it again under its ID.
	const messages = new Map< string, number >();
	const showMessage = ( message: Message | undefined, historyArtifacts?: Artifact[] ) => {
		const text = partsText( message?.parts ?? [] );
		const id = message?.messageId;
		const matching = historyArtifacts?.find( ( item ) => partsText( item.parts ) === text );
		let index = id === undefined ? undefined : messages.get( id );
		if ( index === undefined ) {
			if ( ! text ) return;
			if ( historyArtifacts ) {
				// An artifact already shown in part can now carry the same reply as this message.
				const artifactIndex = matching && artifacts.get( matching.artifactId );
				const claimed = new Set( messages.values() );
				const shown = replies.findIndex(
					( reply, i ) => ! claimed.has( i ) && ( reply === text || i === artifactIndex )
				);
				index = shown === -1 ? replies.length : shown;
			} else {
				if ( replies.includes( text ) || text === replies.join( '' ) ) return;
				index = replies.length;
			}
			if ( id !== undefined ) messages.set( id, index );
		}
		if ( matching && ! artifacts.has( matching.artifactId ) ) {
			artifacts.set( matching.artifactId, index );
		}
		replies[ index ] = text;
		write( text, index );
	};
	const finish = ( current: Status ) => {
		const text = partsText( current.message?.parts ?? [] );
		if ( current.state !== 'TASK_STATE_COMPLETED' && ! PAUSED_STATES.includes( current.state ) ) {
			throw new Error( text || `A2A task: ${ current.state }` );
		}
		// A final status can carry the full reply after only part of its artifact was streamed.
		if (
			current.state === 'TASK_STATE_COMPLETED' &&
			replies.length === 1 &&
			artifacts.size === 1 &&
			text.startsWith( replies[ 0 ] )
		) {
			replies[ 0 ] = text;
			write( text, 0 );
		} else {
			showMessage( current.message );
		}
	};

	const turn: {
		taskId?: string;
		contextId?: string;
		state?: string;
		showedHistory?: boolean;
		paused?: boolean;
		events: number;
		responders?: { agent_slug: string; reply?: string }[];
	} = { events: 0 };
	// Shows an event. Returns the task's status once it ends the turn.
	const receive = ( {
		task,
		message,
		statusUpdate,
		artifactUpdate,
	}: z.infer< typeof streamResponse > ): Status | undefined => {
		const update = message ?? statusUpdate ?? artifactUpdate;
		turn.events++;
		turn.taskId = task?.id ?? update?.taskId ?? turn.taskId;
		turn.contextId = ( task ?? update )?.contextId ?? turn.contextId;
		const current = ( task ?? statusUpdate )?.status;
		turn.responders = ( task ?? statusUpdate )?.metadata?.responders ?? turn.responders;
		if (
			task &&
			turn.events === 1 &&
			task.id === connection.taskId &&
			PAUSED_STATES.includes( task.status.state )
		) {
			return; // The task as it was before this message answered it.
		}
		if ( message ) {
			// A message in place of a task is the complete reply.
			return { state: 'TASK_STATE_COMPLETED', message };
		}
		if ( artifactUpdate ) {
			updateArtifact( artifactUpdate.artifact, artifactUpdate.append, artifactUpdate.lastChunk );
		}
		for ( const item of task?.artifacts ?? [] ) updateArtifact( item );
		if ( ! current ) return;
		turn.state = current.state;
		if ( END_STATES.includes( current.state ) ) {
			turn.paused = PAUSED_STATES.includes( current.state );
			return current;
		}
		showMessage( current.message );
	};
	// Returns the status that ended the turn, or undefined when the stream stopped before that.
	const follow = async ( response: Response ) => {
		try {
			for await ( const payload of rpcPayloads( response ) ) {
				const ended = receive( streamResponse.parse( rpcResult( payload ) ) );
				if ( ended ) return ended;
			}
		} catch ( error ) {
			signal?.throwIfAborted();
			if ( ! ( error instanceof ConnectionLostError ) || ! turn.taskId ) throw error;
		}
	};
	const resubscribe = async ( id: string ) => {
		for (;;) {
			const before = turn.events;
			const ended = await follow( await call( 'SubscribeToTask', { id }, 'text/event-stream' ) );
			// Subscribe again only while that brings more than the task's snapshot.
			if ( ended || turn.events - before < 2 ) return ended;
			await wait( 250, signal );
		}
	};
	const poll = async ( id: string ) => {
		const seenHistory = new Map< string, string >();
		let failures = 0;
		let delay = 250;
		for (;;) {
			await wait( delay, signal );
			delay = Math.min( delay * 2, failures ? 4_000 : 2_000 );
			try {
				const response = await call( 'GetTask', { id }, 'application/json' );
				const task = taskSchema.parse( rpcResult( await response.json() ) );
				if ( task.id !== id ) throw new ConnectionLostError();
				const { state } = turn;
				const before = [ ...replies ];
				for ( const message of task.history ?? [] ) {
					if ( message?.role !== 'ROLE_AGENT' || ( message.taskId && message.taskId !== id ) ) {
						continue;
					}
					const text = partsText( message.parts );
					// An unchanged history entry can lag behind the status or artifact already shown.
					if ( seenHistory.get( message.messageId ) === text ) continue;
					seenHistory.set( message.messageId, text );
					delay = 250;
					showMessage( message, task.artifacts ?? [] );
					turn.showedHistory ||= Boolean( text );
				}
				const ended = receive( { task } );
				if ( ended ) return ended;
				if ( turn.state !== state || replies.some( ( reply, i ) => reply !== before[ i ] ) ) {
					delay = 250;
				}
				failures = 0;
			} catch ( error ) {
				signal?.throwIfAborted();
				// The server keeps no record of the task, so its reply can't be recovered.
				if ( error instanceof RpcError && error.code === TASK_NOT_FOUND ) {
					throw new ConnectionLostError();
				}
				if ( credentialsRejected() || ++failures === MAX_POLL_FAILURES ) throw error;
			}
		}
	};

	const closed = () => new Error( __( 'This question is no longer open.' ) );
	try {
		const answer = connection.answer;
		let taskId = answer?.taskId ?? connection.taskId;
		if ( answer && ! taskId ) {
			let pageToken = '';
			const seen = new Set< string >();
			while ( ! seen.has( pageToken ) ) {
				seen.add( pageToken );
				const page = await call(
					'ListTasks',
					{
						contextId: connection.contextId,
						status: 'TASK_STATE_INPUT_REQUIRED',
						pageToken: pageToken || undefined,
					},
					'application/json',
					signal ?? AbortSignal.timeout( 30_000 )
				);
				const { tasks, nextPageToken } = z
					.object( {
						tasks: z.array( taskSchema.nullable().catch( null ) ),
						nextPageToken: z.string().optional(),
					} )
					.parse( rpcResult( await page.json() ) );
				const task = tasks.find(
					( task ) =>
						task &&
						task.contextId === connection.contextId &&
						task.status.state === 'TASK_STATE_INPUT_REQUIRED' &&
						task.status.message?.messageId === answer.messageId
				);
				if ( task ) {
					taskId = task.status.message?.taskId ?? task.id;
					break;
				}
				if ( ! nextPageToken ) break;
				pageToken = nextPageToken;
			}
			if ( ! taskId ) throw closed();
		}
		const response = await call(
			streaming ? 'SendStreamingMessage' : 'SendMessage',
			{
				message: {
					role: 'ROLE_USER',
					messageId: crypto.randomUUID(),
					contextId: connection.contextId,
					taskId,
					parts: [
						...( connection.missed ? [ { text: connection.missed } ] : [] ),
						...messageParts( context ).filter(
							( part ) => ! connection.files?.length || part.text !== ''
						),
						...( connection.files ?? [] ).map( ( { url, mediaType, filename } ) => ( {
							url,
							mediaType,
							filename,
						} ) ),
					],
					...( connection.client && { extensions: [ CLIENT_CONTEXT_EXTENSION ] } ),
					...( ( connection.client || connection.mentions?.length || answer ) && {
						metadata: {
							...( answer && { answer_to: answer.messageId } ),
							...( connection.client && {
								[ CLIENT_CONTEXT_EXTENSION ]: { client: connection.client },
							} ),
							...( connection.mentions?.length && { mentions: connection.mentions } ),
						},
					} ),
				},
				...( ! streaming && { configuration: { returnImmediately: true } } ),
				...( connection.model && { metadata: { model: connection.model } } ),
			},
			streaming ? 'text/event-stream' : 'application/json'
		);
		if ( answer ) {
			// An accepted answer queues input on the same task. The chat refreshes independently.
			const result = z
				.object( { task: z.object( { id: z.string() } ) } )
				.safeParse( rpcResult( await response.json() ) );
			if ( result.data?.task.id !== taskId ) throw new Error( __( 'Couldn’t send the message.' ) );
			return;
		}
		let ended = streaming
			? await follow( response )
			: receive( streamResponse.parse( rpcResult( await response.json() ) ) );
		if ( ! ended ) {
			const { taskId } = turn;
			if ( ! taskId ) {
				throw new Error( __( 'The site’s agent ended the turn without a task ID.' ) );
			}
			if ( streaming ) {
				ended = await resubscribe( taskId ).catch( () => {
					signal?.throwIfAborted();
					return undefined;
				} );
			}
			ended ??= await poll( taskId );
		}
		finish( ended );
		// Without history, only the first responder's reply is in the task itself.
		( ( connection.mentions && turn.responders ) || [] )
			.filter( ( { reply } ) => reply )
			.forEach( ( { agent_slug, reply = '' }, index ) => {
				if ( turn.showedHistory ) {
					const shown = replies.lastIndexOf( reply );
					index = shown === -1 ? replies.length : shown;
					if ( shown === -1 ) {
						replies.push( reply );
						write( reply, index );
					}
				} else if ( index > 0 || ! replies.length ) {
					write( reply, index );
				}
				credit( index, agent_slug );
			} );
	} catch ( error ) {
		if ( connection.answer && error instanceof RpcError ) {
			if ( error.code === -32004 || error.code === TASK_NOT_FOUND ) throw closed();
			throw new Error( __( 'The site didn’t accept the answer.' ) );
		}
		throw error;
	} finally {
		if ( signal?.aborted && turn.taskId ) {
			// The agent keeps working when the connection closes, so tell it to stop. Not every server can.
			const timeout = AbortSignal.timeout( 30_000 );
			call( 'CancelTask', { id: turn.taskId }, 'application/json', timeout )
				.then( ( response ) => response.body?.cancel() )
				.catch( () => undefined );
		}
		if ( turn.contextId ) {
			connection.onConversation?.( {
				contextId: turn.contextId,
				...( turn.paused && { taskId: turn.taskId } ),
			} );
		}
	}
}

import { randomUUID } from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { z } from 'zod';
import { sseData } from './sse';

const parts = z.array( z.object( { kind: z.string(), text: z.string().optional() } ) );
const artifact = z.object( { artifactId: z.string(), parts } );
const status = z.object( { state: z.string(), message: z.object( { parts } ).optional() } );
const task = z.object( {
	kind: z.literal( 'task' ),
	id: z.string(),
	contextId: z.string().optional(),
	status,
	artifacts: z.array( artifact ).optional(),
} );
const event = z.discriminatedUnion( 'kind', [
	task,
	z.object( {
		kind: z.literal( 'artifact-update' ),
		taskId: z.string(),
		contextId: z.string().optional(),
		artifact,
		append: z.boolean().optional(),
	} ),
	z.object( {
		kind: z.literal( 'status-update' ),
		taskId: z.string(),
		contextId: z.string().optional(),
		status,
		final: z.boolean(),
	} ),
] );
const rpc = z.object( {
	result: z.unknown().optional(),
	error: z.object( { code: z.number() } ).optional(),
} );
const terminal = new Set( [ 'completed', 'failed', 'canceled', 'rejected', 'input-required' ] );
const textOf = ( value: z.infer< typeof parts > = [] ) =>
	value.map( ( part ) => ( part.kind === 'text' ? part.text ?? '' : '' ) ).join( '' );

function resultOf< T >( schema: z.ZodType< T >, value: unknown ): T {
	const envelope = rpc.safeParse( value );
	if ( envelope.success && envelope.data.error ) {
		throw new Error( `The agent returned a JSON-RPC error (${ envelope.data.error.code }).` );
	}
	const result = schema.safeParse( envelope.success ? envelope.data.result : undefined );
	if ( ! result.success ) throw new Error( 'The agent returned an unexpected A2A response.' );
	return result.data;
}

function delay( ms: number, signal?: AbortSignal ) {
	return new Promise< void >( ( resolve, reject ) => {
		signal?.throwIfAborted();
		const timer = setTimeout( () => {
			signal?.removeEventListener( 'abort', abort );
			resolve();
		}, ms );
		function abort() {
			clearTimeout( timer );
			reject( new Error( 'The request was canceled.' ) );
		}
		signal?.addEventListener( 'abort', abort, { once: true } );
	} );
}

type Turn = {
	endpoint: string;
	getAuthorization: () => string | Promise< string >;
	onHttpError?: ( status: number, body: unknown ) => void;
	text: string;
	contextId?: string;
	signal?: AbortSignal;
	onContext: ( contextId: string ) => void;
	onReply: ( text: string ) => void;
};

export async function sendTurn( turn: Turn ) {
	const { endpoint, getAuthorization, text, contextId, signal, onContext, onReply } = turn;
	async function post( method: string, params: object, accept: string ) {
		const response = await fetch( endpoint, {
			method: 'POST',
			redirect: 'error',
			signal,
			headers: {
				Authorization: await getAuthorization(),
				'Content-Type': 'application/json',
				Accept: accept,
			},
			body: JSON.stringify( { jsonrpc: '2.0', id: randomUUID(), method, params } ),
		} );
		if ( ! response.ok ) {
			const body = await response.json().catch( () => null );
			turn.onHttpError?.( response.status, body );
			const data = rpc.safeParse( body );
			const code = data.success ? data.data.error?.code : undefined;
			throw new Error(
				code === undefined
					? `Agent request failed (HTTP ${ response.status }).`
					: `The agent returned a JSON-RPC error (${ code }).`
			);
		}
		return response;
	}

	let taskId: string | undefined;
	let state: string | undefined;
	let statusText = '';
	const artifacts = new Map< string, string >();
	const publish = () =>
		onReply( [ ...artifacts.values() ].filter( Boolean ).join( '\n\n' ) || statusText );
	function applyStatus( value: z.infer< typeof status > ) {
		state = value.state;
		statusText = textOf( value.message?.parts ) || statusText;
		publish();
	}
	function applyTask( value: z.infer< typeof task > ) {
		taskId = value.id;
		if ( value.contextId ) onContext( value.contextId );
		if ( value.artifacts ) {
			artifacts.clear();
			for ( const item of value.artifacts ) artifacts.set( item.artifactId, textOf( item.parts ) );
		}
		applyStatus( value.status );
	}

	const response = await post(
		'message/stream',
		{
			message: {
				kind: 'message',
				role: 'user',
				messageId: randomUUID(),
				contextId,
				parts: [ { kind: 'text', text } ],
			},
		},
		'text/event-stream'
	);
	if ( response.headers.get( 'Content-Type' )?.includes( 'application/json' ) ) {
		resultOf( event, await response.json().catch( () => null ) ); // Surface a JSON-RPC error sent instead of SSE.
		throw new Error( 'The agent did not return an event stream.' );
	}
	let finished = false;
	for await ( const data of sseData( response.body ) ) {
		let envelope: unknown;
		try {
			envelope = JSON.parse( data );
		} catch {
			throw new Error( 'The agent returned an invalid JSON event.' );
		}
		const update = resultOf( event, envelope );
		const id = update.kind === 'task' ? update.id : update.taskId;
		taskId ??= id;
		if ( taskId !== id ) throw new Error( 'The stream switched to a different task.' );
		if ( update.kind !== 'task' && update.contextId ) onContext( update.contextId );
		if ( update.kind === 'task' ) applyTask( update );
		else if ( update.kind === 'status-update' ) applyStatus( update.status );
		else {
			const { artifact: item, append } = update;
			artifacts.set(
				item.artifactId,
				( append ? artifacts.get( item.artifactId ) ?? '' : '' ) + textOf( item.parts )
			);
			publish();
		}
		finished =
			( update.kind === 'status-update' && update.final ) ||
			( state !== undefined && terminal.has( state ) );
		if ( finished ) break;
	}

	if ( ! finished ) {
		if ( ! taskId ) throw new Error( 'The stream ended before the agent returned a task ID.' );
		for ( let wait = 250; ; wait = Math.min( wait * 2, 4000 ) ) {
			await delay( wait, signal );
			const response = await post( 'tasks/get', { id: taskId }, 'application/json' );
			const snapshot = resultOf( task, await response.json().catch( () => null ) );
			if ( snapshot.id !== taskId ) throw new Error( 'The agent returned a different task.' );
			if ( ! terminal.has( snapshot.status.state ) ) continue;
			applyTask( snapshot );
			break;
		}
	}
	if ( state === 'failed' || state === 'canceled' || state === 'rejected' ) {
		throw new Error( `The agent task ${ state }.` );
	}
}

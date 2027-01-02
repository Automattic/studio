import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../errors';
import { readSiteFiles } from '../site-conversation-files';
import { agentActivity, agentIds, waitingAgents } from '../site-conversation-status';
import { siteQuestionMetadata } from '../site-questions';
import { readToolStep } from '../site-tool-steps';
import { createRpcRequest, type EndpointOptions } from './request';
import type { SiteConversation, SiteConversationSummary } from '../types';

const text = z.string().nullish().catch( undefined );
const message = z.object( {
	messageId: z.string(),
	taskId: z.string().min( 1 ).optional().catch( undefined ),
	role: z.enum( [ 'user', 'agent' ] ),
	parts: z.array( z.looseObject( { kind: text, text } ) ),
	metadata: z
		.object( {
			author: text,
			agent: text,
			author_id: text,
			createdAt: text,
			_agents_chat_run_id: text,
			...siteQuestionMetadata,
		} )
		.nullish()
		.catch( undefined ),
} );
const listResult = z.object( {
	tasks: z.array(
		z.object( {
			contextId: z.string().min( 1 ),
			id: text,
			status: z.object( {
				state: text,
				timestamp: text,
				message: z.object( { messageId: text } ).nullish().catch( undefined ),
			} ),
			metadata: z
				.object( {
					title: text,
					activeAgents: agentIds,
					nextAgents: agentIds,
					waitingAgents,
					offlineAgents: agentIds,
					needsYouAgents: agentIds,
					activity: agentActivity,
					// The shared channel the conversation belongs to.
					channel: z.object( { id: text, name: text } ).nullish().catch( undefined ),
				} )
				.nullish(),
			history: z.array( message.nullable().catch( null ) ).nullish(),
		} )
	),
} );
const rpcResponse = z.object( {
	result: z.unknown().optional(),
	error: z.object( { code: z.unknown() } ).optional(),
} );

// Method not found, unsupported operation and unsupported version.
const UNSUPPORTED_CODES: unknown[] = [ -32601, -32004, -32009 ];
const TIMEOUT_MS = 30_000;
type ConversationEndpoint = EndpointOptions & { agentId?: string };

// Sent without an `A2A-Version` header: A2A 0.3 lists whole conversations, and 1.0 single turns.
async function listTasks( endpoint: EndpointOptions, params: object ) {
	const response = await createRpcRequest( endpoint ).request(
		'ListTasks',
		params,
		'application/json',
		AbortSignal.timeout( TIMEOUT_MS )
	);
	// The site doesn't let the user chat with this bot.
	if ( response.status === 403 ) {
		return [];
	}
	const rpc = rpcResponse.safeParse( await response.json().catch( () => undefined ) );
	if ( rpc.success && UNSUPPORTED_CODES.includes( rpc.data.error?.code ) ) {
		return [];
	}
	const list = listResult.safeParse( rpc.data?.result );
	if ( ! response.ok || ! list.success ) {
		throw new RemoteSiteError( __( 'The site’s conversations could not load.' ), 'a2a_list_tasks' );
	}
	return list.data.tasks;
}

// The conversations the user can read, newest first. None when the site can't list them or keeps them from the user.
export async function listConversations(
	endpoint: ConversationEndpoint
): Promise< SiteConversationSummary[] > {
	const tasks = await listTasks( endpoint, { pageSize: 50, historyLength: 1 } );
	return tasks.map( ( { id, contextId, status, metadata, history } ) => {
		const channelId = metadata?.channel?.id;
		const last = history?.at( -1 );
		const timestamp = Date.parse( status.timestamp ?? '' );
		// ListTasks has no separate final-reply field. Only use a text message in completed history.
		const preview =
			! channelId &&
			( status.state === 'completed' || status.state === 'TASK_STATE_COMPLETED' ) &&
			! metadata?.activeAgents?.length &&
			! metadata?.nextAgents?.length &&
			last?.role === 'agent' &&
			last.parts.every( ( part ) => ! part.kind || part.kind === 'text' ) &&
			last.parts
				.map( ( part ) => part.text ?? '' )
				.join( '' )
				.replace( /\s+/g, ' ' )
				.trim();
		return {
			...botStatus( metadata ),
			...( endpoint.agentId &&
				isOfflineTask( id, status ) && { offlineAgents: [ endpoint.agentId ] } ),
			...( last?.metadata?.input_required?.state === 'open' && {
				needsYouAgents: [ last.metadata.agent || endpoint.agentId || '' ],
			} ),
			id: contextId,
			title: metadata?.channel?.name?.trim() || metadata?.title?.trim() || undefined,
			updatedAt: status.timestamp ?? undefined,
			...( channelId && { channelId } ),
			...( preview &&
				last?.messageId &&
				Number.isFinite( timestamp ) && {
					finishedReply: {
						messageId: last.messageId,
						createdAt: new Date( timestamp ).toISOString(),
						preview: preview.length > 160 ? `${ preview.slice( 0, 159 ).trimEnd() }…` : preview,
						author: last.metadata?.author || undefined,
						agentId: last.metadata?.agent || undefined,
					},
				} ),
		};
	} );
}

function botStatus( metadata: z.infer< typeof listResult >[ 'tasks' ][ number ][ 'metadata' ] ) {
	const { activeAgents, nextAgents, waitingAgents, activity, offlineAgents, needsYouAgents } =
		metadata ?? {};
	return {
		...( activeAgents !== undefined && { activeAgents } ),
		...( nextAgents !== undefined && { nextAgents } ),
		...( waitingAgents !== undefined && { waitingAgents } ),
		...( activity !== undefined && { activity } ),
		...( offlineAgents !== undefined && { offlineAgents } ),
		...( needsYouAgents !== undefined && { needsYouAgents } ),
	};
}

function isOfflineTask(
	id: string | null | undefined,
	status: { state?: string | null; message?: { messageId?: string | null } | null }
) {
	// Queued runs are also submitted. Only offline runs carry this synthetic status notice.
	return (
		!! id &&
		( status.state === 'TASK_STATE_SUBMITTED' || status.state === 'submitted' ) &&
		status.message?.messageId === `${ id }-status`
	);
}

async function readOfflineAgent( endpoint: ConversationEndpoint, contextId: string ) {
	const response = await createRpcRequest( endpoint, { 'A2A-Version': '1.0' } ).request(
		'ListTasks',
		{ contextId, status: 'TASK_STATE_SUBMITTED', pageSize: 50, historyLength: 0 },
		'application/json',
		AbortSignal.timeout( TIMEOUT_MS )
	);
	if ( ! response.ok ) return;
	const { result } = rpcResponse.parse( await response.json() );
	const { tasks } = z
		.object( {
			tasks: z.array(
				z.object( {
					id: z.string(),
					contextId: z.string(),
					status: z.object( {
						state: z.string(),
						message: z.object( { messageId: z.string() } ).optional(),
					} ),
				} )
			),
		} )
		.parse( result );
	return tasks.some(
		( { id, contextId: context, status } ) => context === contextId && isOfflineTask( id, status )
	);
}

// A conversation with its latest messages, as many as the site returns at once.
export async function getConversation(
	endpoint: ConversationEndpoint,
	contextId: string
): Promise< SiteConversation > {
	const tasks = await listTasks( endpoint, { contextId, pageSize: 1, historyLength: 100 } );
	const task = tasks.find( ( candidate ) => candidate.contextId === contextId );
	if ( ! task ) {
		throw new RemoteSiteError(
			__( 'This conversation could not load.' ),
			'a2a_conversation_missing'
		);
	}
	const offline =
		endpoint.agentId &&
		task.metadata?.offlineAgents === undefined &&
		( isOfflineTask( task.id, task.status ) ||
			( task.metadata?.waitingAgents !== undefined &&
				( await readOfflineAgent( endpoint, contextId ).catch( () => false ) ) ) );
	return {
		id: contextId,
		updatedAt: task.status.timestamp ?? undefined,
		...( task.metadata?.channel?.id && { channelId: task.metadata.channel.id } ),
		...botStatus( task.metadata ),
		...( offline && endpoint.agentId && { offlineAgents: [ endpoint.agentId ] } ),
		messages: ( task.history ?? [] )
			.filter( ( entry ) => entry !== null )
			.flatMap( ( { messageId, taskId, role, parts, metadata } ) => {
				const runId =
					metadata?._agents_chat_run_id || ( taskId !== contextId ? taskId : undefined );
				const agent = metadata?.agent || endpoint.agentId;
				const steps = parts.flatMap( ( part ) => {
					const step =
						part.kind === 'data' &&
						readToolStep( part.data, {
							id: messageId,
							runId,
							agent,
							createdAt: metadata?.createdAt ?? undefined,
						} );
					return step ? [ step ] : [];
				} );
				if ( steps.length ) return steps;
				const text = parts.map( ( part ) => part.text ?? '' ).join( '' );
				const files = readSiteFiles( parts );
				const question = role === 'agent' ? metadata?.input_required : undefined;
				const answerTo = role === 'user' ? metadata?.answer_to : undefined;
				return text.trim() || files || question || answerTo
					? [
							{
								id: messageId,
								role: role === 'agent' ? ( 'assistant' as const ) : role,
								text,
								...( files && { files } ),
								// Legacy history uses the conversation ID where a turn ID would go.
								...( question && {
									question: { ...question, ...( taskId && taskId !== contextId && { taskId } ) },
								} ),
								...( answerTo && { answerTo } ),
								...( metadata?.author_id && { authorId: metadata.author_id } ),
								author: metadata?.author || undefined,
								agent: metadata?.agent || undefined,
								...( runId && { runId } ),
								...( metadata?.createdAt && { createdAt: metadata.createdAt } ),
							},
					  ]
					: [];
			} ),
	};
}

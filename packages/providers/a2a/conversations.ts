import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../errors';
import { createRpcRequest, type EndpointOptions } from './request';
import type { SiteConversation, SiteConversationSummary } from '../types';

const message = z.object( {
	kind: z.literal( 'message' ),
	messageId: z.string(),
	role: z.enum( [ 'user', 'agent' ] ),
	parts: z.array( z.object( { kind: z.literal( 'text' ), text: z.string() } ) ),
	metadata: z
		.object( {
			author: z.string().nullish(),
			createdAt: z.string().nullish(),
			agent: z.string().trim().min( 1 ).optional().catch( undefined ),
			agent_slug: z.string().trim().min( 1 ).optional().catch( undefined ),
		} )
		.optional(),
} );
const task = z.object( {
	kind: z.literal( 'task' ),
	id: z.string(),
	contextId: z.string().min( 1 ),
	status: z.object( { state: z.string(), timestamp: z.string().optional() } ),
	metadata: z
		.object( {
			title: z.string().nullish(),
			source: z.string().nullish(),
			messageCount: z.number().int().nonnegative().nullish(),
		} )
		.optional(),
	history: z.array( message ).optional(),
} );
const listResult = z.object( {
	tasks: z.array( task ),
	nextPageToken: z.string(),
	pageSize: z.number().int(),
	totalSize: z.number().int(),
} );
const rpcResponse = z.object( {
	result: z.unknown().optional(),
	error: z.object( { code: z.number().int() } ).optional(),
} );

async function listTasks( endpoint: EndpointOptions, params: object, signal?: AbortSignal ) {
	const request = createRpcRequest( endpoint, signal );
	const response = await request( 'ListTasks', params, 'application/json' ).catch(
		() => undefined
	);
	const payload: unknown = await response?.json().catch( () => undefined );
	signal?.throwIfAborted();
	const rpc = rpcResponse.safeParse( payload );
	if ( rpc.success ) {
		const code = rpc.data.error?.code;
		if ( code === -32601 || code === -32004 ) return null;
		if ( code === -32602 ) {
			throw new RemoteSiteError(
				__( 'WordPress Studio sent an invalid request for the site’s conversations.' ),
				'a2a_list_tasks_invalid_params'
			);
		}
		if ( response?.ok && ! rpc.data.error ) {
			const result = listResult.safeParse( rpc.data.result );
			if ( result.success ) return result.data.tasks;
		}
	}
	throw new RemoteSiteError( __( 'The site’s conversations could not load.' ), 'a2a_list_tasks' );
}

function toIsoDate( value: string | null | undefined ): string | undefined {
	if ( ! value ) return undefined;
	const date = new Date(
		/^\d{4}-\d{2}-\d{2} \d/.test( value ) ? `${ value.replace( ' ', 'T' ) }Z` : value
	);
	return Number.isNaN( date.getTime() ) ? undefined : date.toISOString();
}

function withoutStudioContext( text: string ): string {
	const trimmed = text.trim();
	if ( ! trimmed.startsWith( '<studio-context>' ) ) return trimmed;
	const end = '</studio-context>';
	const index = trimmed.indexOf( end );
	// A generated title may have truncated the block before its closing tag.
	return index === -1 ? '' : trimmed.slice( index + end.length ).trim();
}

function conversationMetadata( { metadata, contextId }: z.infer< typeof task > ) {
	const title = metadata?.title?.trim();
	const source = metadata?.source;
	return {
		id: contextId,
		title: title?.startsWith( '<studio-context>' )
			? withoutStudioContext( title ) || __( 'Untitled conversation' )
			: title || undefined,
		source: source ? source.charAt( 0 ).toUpperCase() + source.slice( 1 ) : undefined,
	};
}

export async function listA2AConversations(
	endpoint: EndpointOptions,
	signal?: AbortSignal
): Promise< SiteConversationSummary[] > {
	const tasks = ( await listTasks( endpoint, { pageSize: 50 }, signal ) ) ?? [];
	return tasks.map( ( item ) => {
		const timestamp = toIsoDate( item.status.timestamp ) ?? new Date( 0 ).toISOString();
		return {
			...conversationMetadata( item ),
			messageCount: item.metadata?.messageCount ?? undefined,
			createdAt: timestamp,
			updatedAt: timestamp,
		};
	} );
}

export async function getA2AConversation(
	endpoint: EndpointOptions,
	contextId: string,
	signal?: AbortSignal
): Promise< SiteConversation | null > {
	const tasks = await listTasks( endpoint, { contextId, historyLength: 100 }, signal );
	if ( ! tasks ) return null;
	const item = tasks.find( ( task ) => task.contextId === contextId );
	if ( ! item ) {
		throw new RemoteSiteError(
			__( 'This conversation could not load.' ),
			'a2a_conversation_missing'
		);
	}
	const messages = ( item.history ?? [] ).map(
		( entry ): SiteConversation[ 'messages' ][ number ] => {
			const text = entry.parts.map( ( part ) => part.text ).join( '' );
			return {
				id: entry.messageId,
				role: entry.role === 'agent' ? 'assistant' : 'user',
				content:
					entry.role === 'user' && text.trimStart().startsWith( '<studio-context>' )
						? withoutStudioContext( text )
						: text,
				author: entry.metadata?.author || undefined,
				...( entry.role === 'agent' && {
					agent: entry.metadata?.agent_slug ?? entry.metadata?.agent,
				} ),
				createdAt: toIsoDate( entry.metadata?.createdAt ),
			};
		}
	);
	const metadata = conversationMetadata( item );
	return {
		...metadata,
		title:
			metadata.title ??
			messages
				.find( ( entry ) => entry.content.trim() )
				?.content.trim()
				.split( '\n' )[ 0 ],
		messages,
	};
}

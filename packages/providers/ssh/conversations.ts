import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../errors';
import { resolveSiteAgentAuth } from './agent';
import type { SiteConversation, SiteConversationSummary } from '../types';

type Message = SiteConversation[ 'messages' ][ number ];

// The site's agent records conversations from elsewhere, such as Discord threads, and shares
// them through WordPress's Abilities REST API.
const LIST_LIMIT = 50;

const metadataSchema = z
	.object( {
		platform: z.string().optional().catch( undefined ),
		title: z.string().optional().catch( undefined ),
	} )
	.optional()
	.catch( undefined );

const listSchema = z.object( {
	sessions: z.array(
		z.object( {
			session_id: z.string().min( 1 ),
			title: z.string().nullish(),
			message_count: z.coerce.number().optional().catch( undefined ),
			last_activity_at: z.string().nullish(),
			created_at: z.string().nullish(),
			metadata: metadataSchema,
		} )
	),
} );

const sessionSchema = z.object( {
	session: z.object( {
		title: z.string().nullish(),
		metadata: metadataSchema,
		messages: z.array(
			z.object( {
				id: z.string().optional(),
				role: z.string(),
				content: z.string().catch( '' ),
				metadata: z
					.object( {
						author_display_name: z.string().optional().catch( undefined ),
						created_at: z.string().optional().catch( undefined ),
					} )
					.optional()
					.catch( undefined ),
			} )
		),
	} ),
} );

// The site writes UTC as `Y-m-d H:i:s`.
function toIsoDate( value: string | null | undefined ): string | undefined {
	if ( ! value ) return undefined;
	const date = new Date(
		/^\d{4}-\d{2}-\d{2} \d/.test( value ) ? `${ value.replace( ' ', 'T' ) }Z` : value
	);
	return Number.isNaN( date.getTime() ) ? undefined : date.toISOString();
}

function sourceLabel( platform: string | undefined ): string | undefined {
	if ( ! platform ) return undefined;
	return platform.charAt( 0 ).toUpperCase() + platform.slice( 1 );
}

async function runAbility( id: string, ability: string, input: object, signal?: AbortSignal ) {
	const auth = await resolveSiteAgentAuth( id, { signal } );
	const url = `${ auth.origin }/wp-json/wp-abilities/v1/abilities/${ ability }/run`;
	const request = ( headers: Record< string, string > ) =>
		fetch( url, {
			method: 'POST',
			headers: { ...headers, 'Content-Type': 'application/json' },
			body: JSON.stringify( { input } ),
			redirect: 'error',
			signal,
		} );
	let response = await request( auth.headers );
	if ( response.status === 401 ) {
		response = await request( await auth.refreshHeaders( signal ) );
	}
	if ( response.status === 401 || response.status === 403 ) {
		throw new RemoteSiteError(
			__( 'The site didn’t accept WordPress Studio’s credentials for its conversations.' ),
			'ssh_conversations_auth'
		);
	}
	if ( response.status === 404 ) {
		throw new RemoteSiteError(
			__( 'This site doesn’t share its agent’s conversations. Update the site’s Agents API.' ),
			'ssh_conversations_unsupported'
		);
	}
	if ( ! response.ok ) {
		throw new RemoteSiteError(
			__( 'The site’s conversations could not load.' ),
			'ssh_conversations'
		);
	}
	return response.json() as Promise< unknown >;
}

function parse< T >( schema: z.ZodType< T >, value: unknown ): T {
	const result = schema.safeParse( value );
	if ( ! result.success ) {
		throw new RemoteSiteError(
			__( 'The site answered with conversations WordPress Studio doesn’t understand.' ),
			'ssh_conversations_response'
		);
	}
	return result.data;
}

export async function listSiteConversations(
	id: string,
	signal?: AbortSignal
): Promise< SiteConversationSummary[] > {
	const { sessions } = parse(
		listSchema,
		await runAbility( id, 'agents/list-conversation-sessions', { limit: LIST_LIMIT }, signal )
	);
	return sessions.map( ( session ) => {
		const createdAt = toIsoDate( session.created_at ) ?? new Date( 0 ).toISOString();
		return {
			id: session.session_id,
			title: session.title?.trim() || session.metadata?.title?.trim() || undefined,
			source: sourceLabel( session.metadata?.platform ),
			messageCount: session.message_count,
			createdAt,
			updatedAt: toIsoDate( session.last_activity_at ) ?? createdAt,
		};
	} );
}

export async function getSiteConversation(
	id: string,
	sessionId: string,
	signal?: AbortSignal
): Promise< SiteConversation > {
	const { session } = parse(
		sessionSchema,
		await runAbility( id, 'agents/get-conversation-session', { session_id: sessionId }, signal )
	);
	const messages = session.messages.flatMap( ( message, index ): Message[] =>
		message.role === 'user' || message.role === 'assistant'
			? [
					{
						id: message.id || String( index ),
						role: message.role === 'user' ? 'user' : 'assistant',
						content: message.content,
						author: message.metadata?.author_display_name || undefined,
						createdAt: toIsoDate( message.metadata?.created_at ),
					},
			  ]
			: []
	);
	return {
		id: sessionId,
		title:
			session.title?.trim() ||
			session.metadata?.title?.trim() ||
			messages
				.find( ( message ) => message.content.trim() )
				?.content.trim()
				.split( '\n' )[ 0 ] ||
			undefined,
		source: sourceLabel( session.metadata?.platform ),
		messages,
	};
}

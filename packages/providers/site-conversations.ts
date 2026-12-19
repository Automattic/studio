import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from './errors';
import type { SiteConversation, SiteConversationSummary } from './types';

type Message = SiteConversation[ 'messages' ][ number ];

const metadataSchema = z
	.object( {
		platform: z.string().optional().catch( undefined ),
		runtime_conversation: z.string().min( 1 ).optional().catch( undefined ),
		wp_coding_agents_runtime: z
			.object( { conversation: z.string().min( 1 ) } )
			.optional()
			.catch( undefined ),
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

function withoutStudioContext( text: string ): string {
	const trimmed = text.trim();
	if ( ! trimmed.startsWith( '<studio-context>' ) ) return trimmed;
	const end = '</studio-context>';
	const index = trimmed.indexOf( end );
	// A generated title may have truncated the block before its closing tag.
	return index === -1 ? '' : trimmed.slice( index + end.length ).trim();
}

function conversationTitle( text: string | undefined ): string | undefined {
	const title = text?.trim();
	return title?.startsWith( '<studio-context>' )
		? withoutStudioContext( title ) || __( 'Untitled conversation' )
		: title || undefined;
}

function conversationMetadata( metadata: z.infer< typeof metadataSchema > ) {
	const runtimeConversationId =
		metadata?.wp_coding_agents_runtime?.conversation ?? metadata?.runtime_conversation;
	return {
		source: sourceLabel( metadata?.platform ),
		...( runtimeConversationId && { runtimeConversationId } ),
	};
}

function sourceLabel( platform: string | undefined ): string | undefined {
	if ( ! platform ) return undefined;
	return platform.charAt( 0 ).toUpperCase() + platform.slice( 1 );
}

function parse< T >( schema: z.ZodType< T >, value: unknown, errorCode: string ): T {
	const result = schema.safeParse( value );
	if ( ! result.success ) {
		throw new RemoteSiteError(
			__( 'The site answered with conversations WordPress Studio doesn’t understand.' ),
			errorCode
		);
	}
	return result.data;
}

export function parseSiteConversationList(
	value: unknown,
	errorCode: string
): SiteConversationSummary[] {
	const { sessions } = parse( listSchema, value, errorCode );
	return sessions.map( ( session ) => {
		const createdAt = toIsoDate( session.created_at ) ?? new Date( 0 ).toISOString();
		return {
			id: session.session_id,
			title: conversationTitle( session.title?.trim() || session.metadata?.title ),
			...conversationMetadata( session.metadata ),
			messageCount: session.message_count,
			createdAt,
			updatedAt: toIsoDate( session.last_activity_at ) ?? createdAt,
		};
	} );
}

export function parseSiteConversation(
	sessionId: string,
	value: unknown,
	errorCode: string
): SiteConversation {
	const { session } = parse( sessionSchema, value, errorCode );
	const messages = session.messages.flatMap( ( message, index ): Message[] =>
		message.role === 'user' || message.role === 'assistant'
			? [
					{
						id: message.id || String( index ),
						role: message.role === 'user' ? 'user' : 'assistant',
						content:
							message.role === 'user' &&
							message.content.trimStart().startsWith( '<studio-context>' )
								? withoutStudioContext( message.content )
								: message.content,
						author: message.metadata?.author_display_name || undefined,
						createdAt: toIsoDate( message.metadata?.created_at ),
					},
			  ]
			: []
	);
	return {
		id: sessionId,
		title:
			conversationTitle( session.title?.trim() || session.metadata?.title ) ??
			messages
				.find( ( message ) => message.content.trim() )
				?.content.trim()
				.split( '\n' )[ 0 ],
		...conversationMetadata( session.metadata ),
		messages,
	};
}

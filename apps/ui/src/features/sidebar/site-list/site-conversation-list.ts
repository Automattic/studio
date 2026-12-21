import type { AiSessionSummary, SiteConversationSummary } from '@/data/core';

// Include pinned chats in this check: they already have a row elsewhere in the sidebar.
export function withoutListedChats(
	conversations: SiteConversationSummary[],
	chats: Pick< AiSessionSummary, 'id' | 'siteAgentContextId' >[]
): SiteConversationSummary[] {
	const chatIds = new Set< string >();
	for ( const { id, siteAgentContextId } of chats ) {
		chatIds.add( id );
		if ( siteAgentContextId ) chatIds.add( siteAgentContextId );
	}
	return conversations.filter( ( { id } ) => ! chatIds.has( id ) );
}

type ConversationItem = { kind: 'site'; id: string; conversation: SiteConversationSummary };
type SiteChatItem = { kind: 'chat'; id: string; session: AiSessionSummary } | ConversationItem;

// Place each site conversation by its last activity, keeping the chats in their own order.
export function mergeByActivity(
	chats: AiSessionSummary[],
	conversations: SiteConversationSummary[]
): SiteChatItem[] {
	const sorted = [ ...conversations ]
		.sort( ( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt ) )
		.map(
			( conversation ): ConversationItem => ( {
				kind: 'site',
				id: `site:${ conversation.id }`,
				conversation,
			} )
		);
	const merged: SiteChatItem[] = [];
	let next = 0;
	for ( const session of chats ) {
		while (
			next < sorted.length &&
			Date.parse( sorted[ next ].conversation.updatedAt ) > Date.parse( session.updatedAt )
		) {
			merged.push( sorted[ next++ ] );
		}
		merged.push( { kind: 'chat', id: session.id, session } );
	}
	return merged.concat( sorted.slice( next ) );
}

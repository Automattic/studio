import { createA2AConnection, getConversation, listConversations } from '../../a2a';
import type { AiConnection, SiteAgentOptions } from '../../types';

// A WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it over A2A in place of Studio's model, and the
// site agent keeps the conversation's history under the chat's id.

interface SiteAuth {
	token: string;
	blogId: number;
}

function agentEndpoint( { token, blogId }: SiteAuth, agentId: string ) {
	if ( ! /^[a-z0-9_-]+$/i.test( agentId ) ) {
		throw new Error( `Invalid WordPress.com site agent slug: ${ agentId }` );
	}
	return {
		endpoint: `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/${ encodeURIComponent(
			agentId
		) }`,
		headers: { Authorization: `Bearer ${ token }` },
		redirect: 'error' as const,
	};
}

export function createSiteAgentConnection(
	auth: SiteAuth,
	{ agentId, sessionId, model, client, mentions }: SiteAgentOptions
): AiConnection {
	return createA2AConnection( {
		...agentEndpoint( auth, agentId ),
		contextId: sessionId,
		agentId,
		model,
		client,
		mentions,
	} );
}

export async function listSiteConversations( auth: SiteAuth, agentId: string ) {
	return listConversations( agentEndpoint( auth, agentId ) );
}

export async function getSiteConversation(
	auth: SiteAuth,
	agentId: string,
	conversationId: string
) {
	return getConversation( agentEndpoint( auth, agentId ), conversationId );
}

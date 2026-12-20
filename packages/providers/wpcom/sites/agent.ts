import { createA2AConnection } from '../../a2a';
import type { AiConnection, SiteAgentConnectionOptions } from '../../types';

// A WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it over A2A in place of Studio's model, and the
// site agent keeps the chat history under its A2A context ID.

export function siteAgentEndpoint(
	{ token, blogId }: { token: string; blogId: number },
	agentId = 'site-agent'
) {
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
	auth: Parameters< typeof siteAgentEndpoint >[ 0 ],
	{ agentId, sessionId, model, onContextId }: SiteAgentConnectionOptions
): AiConnection {
	return createA2AConnection( {
		...siteAgentEndpoint( auth, agentId ),
		agentId,
		contextId: sessionId,
		model,
		onContextId,
	} );
}

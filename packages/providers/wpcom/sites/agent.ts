import { createA2AConnection } from '../../a2a';
import type { AiConnection, SiteAgentConnectionOptions } from '../../types';

// A WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it over A2A in place of Studio's model, and the
// site agent keeps the chat history under its A2A context ID.

export function siteAgentEndpoint( { token, blogId }: { token: string; blogId: number } ) {
	return {
		endpoint: `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/site-agent`,
		headers: { Authorization: `Bearer ${ token }` },
		redirect: 'error' as const,
	};
}

export function createSiteAgentConnection(
	auth: Parameters< typeof siteAgentEndpoint >[ 0 ],
	{ agentId, sessionId, model, onContextId }: SiteAgentConnectionOptions
): AiConnection {
	if ( agentId !== 'site-agent' ) {
		throw new Error( `Unknown WordPress.com site agent: ${ agentId }` );
	}
	return createA2AConnection( {
		...siteAgentEndpoint( auth ),
		contextId: sessionId,
		model,
		onContextId,
	} );
}

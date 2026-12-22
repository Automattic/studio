import { createA2AConnection } from '../../a2a';
import type { AiConnection, SiteAgentOptions } from '../../types';

// A WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it over A2A in place of Studio's model, and the
// site agent keeps the conversation's history under the chat's id.

export function createSiteAgentConnection(
	{ token, blogId }: { token: string; blogId: number },
	{ agentId, sessionId, model, client, mentions }: SiteAgentOptions
): AiConnection {
	if ( ! /^[a-z0-9_-]+$/i.test( agentId ) ) {
		throw new Error( `Invalid WordPress.com site agent slug: ${ agentId }` );
	}
	return createA2AConnection( {
		endpoint: `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/${ encodeURIComponent(
			agentId
		) }`,
		headers: { Authorization: `Bearer ${ token }` },
		redirect: 'error',
		contextId: sessionId,
		agentId,
		model,
		client,
		mentions,
	} );
}

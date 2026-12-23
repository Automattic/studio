import { z } from 'zod';
import { createA2AConnection, getConversation, listConversations } from '../../a2a';
import { jetpackBridgeInnerBody, postJetpackBridge } from './jetpack-bridge';
import type { AiConnection, SiteAgent, SiteAgentOptions } from '../../types';

const accessibleAgents = z.object( {
	data: z.object( { agents: z.array( z.object( { slug: z.string(), label: z.string() } ) ) } ),
} );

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

// The agents on the site that the user can chat with, under the ids its conversations use. The site
// itself says so; WordPress.com lists only the site's main agent.
export async function listConversationAgents( {
	token,
	blogId,
}: SiteAuth ): Promise< SiteAgent[] > {
	const answer = accessibleAgents.safeParse(
		jetpackBridgeInnerBody(
			await postJetpackBridge(
				blogId,
				token,
				'/wp-abilities/v1/abilities/agents/list-accessible-agents/run/',
				{ input: {} }
			)
		)
	);
	// A site without this has only its main agent.
	return answer.success
		? answer.data.data.agents.map( ( { slug, label } ) => ( { id: slug, name: label } ) )
		: [];
}

export async function getSiteConversation(
	auth: SiteAuth,
	agentId: string,
	conversationId: string
) {
	return getConversation( agentEndpoint( auth, agentId ), conversationId );
}

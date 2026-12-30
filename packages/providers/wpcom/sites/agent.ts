import { z } from 'zod';
import { createA2AConnection, getConversation, listConversations } from '../../a2a';
import { readAgentIcon } from '../../a2a/icon';
import {
	runSiteConversationAction,
	type SiteConversationAction,
} from '../../site-conversation-actions';
import { getJetpackBridge, jetpackBridgeInnerBody, postJetpackBridge } from './jetpack-bridge';
import type { AiConnection, SiteAgent, SiteAgentOptions } from '../../types';

const accessibleAgents = z.object( {
	data: z.object( {
		agents: z.array(
			z.object( { slug: z.string(), label: z.string(), avatar_url: z.string().optional() } )
		),
	} ),
} );

// A WordPress.com site's own agent, the "site agent", which runs on WordPress.com and
// changes the live site. A live site's chat talks to it over A2A in place of Studio's model, and the
// site agent keeps the conversation's history under the chat's id.

export interface SiteAuth {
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
	{ agentId, sessionId, model, client, mentions, files, answer }: SiteAgentOptions
): AiConnection {
	return createA2AConnection( {
		...agentEndpoint( auth, agentId ),
		contextId: sessionId,
		agentId,
		model,
		client,
		mentions,
		files,
		answer,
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
	if ( ! answer.success ) return [];
	return Promise.all(
		answer.data.data.agents.map( async ( { slug, label, avatar_url: avatar } ) => ( {
			id: slug,
			name: label,
			icon: avatar ? await readAgentIcon( avatar ) : undefined,
		} ) )
	);
}

export async function getSiteConversation(
	auth: SiteAuth,
	agentId: string,
	conversationId: string
) {
	return getConversation( agentEndpoint( auth, agentId ), conversationId );
}

// WordPress refuses any other method for an ability annotated readonly, and refuses GET for the rest.
// The channel and session reads aren't annotated in Agents API 0.82.
const GET_ABILITIES = [
	'agents/get-organization',
	'agents/list-members',
	'agents/list-agent-users',
	'agents/list-mentions',
	'datamachine/get-agent',
	'intelligence/wiki-tree',
	'intelligence/wiki-read',
];

// Who is in one of the site's conversations and when each bot answers, or what a bot asks to do there.
export function runConversationAction(
	{ token, blogId }: SiteAuth,
	action: SiteConversationAction,
	values: Record< string, string >
) {
	return runSiteConversationAction(
		action,
		values,
		async ( name, input ) => {
			const path = `/wp-abilities/v1/abilities/${ name }/run/`;
			// PHP omits empty objects from query strings. WordPress accepts '' as an empty object.
			const query =
				name === 'agents/get-organization'
					? {}
					: {
							input: name === 'intelligence/wiki-tree' ? '' : input,
					  };
			const body = GET_ABILITIES.includes( name )
				? await getJetpackBridge( blogId, token, path, query )
				: jetpackBridgeInnerBody( await postJetpackBridge( blogId, token, path, { input } ) );
			const result = z.object( { data: z.unknown(), error: z.undefined().optional() } );
			const error = z.object( { code: z.string() } ).safeParse( body );
			return error.success
				? { error: error.data.code }
				: result.safeParse( body ).data?.data ?? body;
		},
		async ( id ) => {
			const post = await getJetpackBridge( blogId, token, `/wp/v2/wiki/${ id }`, {
				_fields: 'modified_gmt',
			} );
			return z.object( { modified_gmt: z.string() } ).safeParse( post ).data?.modified_gmt ?? null;
		}
	);
}

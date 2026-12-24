import { z } from 'zod';
import { createA2AConnection, getConversation, listConversations } from '../../a2a';
import { isSiteInviteAction, runSiteInviteAction } from '../../site-invites';
import { isSiteMemberAction, runSiteMemberAction } from '../../site-members';
import { getJetpackBridge, jetpackBridgeInnerBody, postJetpackBridge } from './jetpack-bridge';
import type {
	AiConnection,
	SiteAgent,
	SiteAgentOptions,
	SiteInviteAction,
	SiteMemberAction,
} from '../../types';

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

// The abilities Studio runs that only read. WordPress runs those on GET, and the others on POST.
const READ_ABILITIES = [ 'agents/list-members', 'agents/list-invites' ];

async function runAbility( { token, blogId }: SiteAuth, name: string, input: object ) {
	const path = `/wp-abilities/v1/abilities/${ name }/run/`;
	const body = READ_ABILITIES.includes( name )
		? await getJetpackBridge( blogId, token, path, { input } )
		: jetpackBridgeInnerBody( await postJetpackBridge( blogId, token, path, { input } ) );
	const result = z.object( { data: z.unknown(), error: z.undefined().optional() } );
	return result.safeParse( body ).data?.data ?? body;
}

const channelPage = z.object( {
	channels: z.array(
		z.object( { id: z.number(), name: z.string(), connector: z.string(), kind: z.string() } )
	),
	next_cursor: z.number().nullable(),
} );
const channelInvites = z.object( { invites: z.array( z.unknown() ) } );
const siteUser = z.object( {
	data: z.object( { capabilities: z.object( { manage_options: z.literal( true ) } ) } ),
} );

// What the user can invite people to. WordPress.com sends the invites, each to one address.
async function listInvites( auth: SiteAuth ): Promise< unknown > {
	const [ agents, user, channels ] = await Promise.all( [
		listConversationAgents( auth ),
		getJetpackBridge( auth.blogId, auth.token, '/wp/v2/users/me', { context: 'edit' } ),
		listChannels( auth ),
	] );
	if ( ! Array.isArray( channels ) ) {
		return channels;
	}
	// Listing a channel's invites is allowed only for someone who can invite people to it.
	const open = await Promise.all(
		channels.map( async ( { id, name } ) => {
			const listed = channelInvites.safeParse(
				await runAbility( auth, 'agents/list-invites', { channel_id: id } )
			);
			return listed.success ? [ { channel: { id, name }, invites: listed.data.invites } ] : [];
		} )
	);
	return {
		agents,
		canInviteToAll: siteUser.safeParse( user ).success,
		emailOnly: true,
		channels: open.flat().map( ( { channel } ) => channel ),
		invites: open.flat().flatMap( ( { invites } ) => invites ),
	};
}

// The site's own channels, or what the site answered instead.
async function listChannels( auth: SiteAuth ) {
	const channels: z.infer< typeof channelPage >[ 'channels' ] = [];
	let cursor: number | null = 0;
	do {
		const output = await runAbility( auth, 'agents/list-channels', { cursor, limit: 100 } );
		const page = channelPage.safeParse( output );
		if ( ! page.success ) {
			return output;
		}
		channels.push( ...page.data.channels );
		cursor = page.data.next_cursor;
	} while ( cursor );
	return channels.filter( ( { connector, kind } ) => connector === '' && kind === 'channel' );
}

export type SiteAgentsAction = SiteMemberAction | SiteInviteAction;

export function isSiteAgentsAction( name: string ): name is SiteAgentsAction {
	return isSiteMemberAction( name ) || isSiteInviteAction( name );
}

// Who is in one of the site's conversations and when a bot answers there, or the invites to its
// channels and bots.
export function runSiteAgentsAction(
	auth: SiteAuth,
	action: SiteAgentsAction,
	values: Record< string, string >
) {
	const run = ( name: string, input: object ) => runAbility( auth, name, input );
	return isSiteInviteAction( action )
		? runSiteInviteAction( action, values, { list: () => listInvites( auth ), runAbility: run } )
		: runSiteMemberAction( action, values, run );
}

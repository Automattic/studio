import { getA2AConversation, listA2AConversations } from '../../a2a';
import {
	listMembers,
	memberAbilityPath,
	updateMember,
	type MemberRequest,
} from '../../a2a/members';
import { sendA2AConversationMessage } from '../../a2a/routed-chat';
import {
	ackRuntimeTurn,
	claimRuntimeTurn,
	registerRuntimeAgent,
	writeRuntimeReply,
	type AbilityRequest,
	type RuntimeTurn,
} from '../../a2a/runtime';
import type { SiteConversationSend, SiteResponsePolicy } from '../../types';
import { siteAgentEndpoint } from './agent';

type SiteAuth = Parameters< typeof siteAgentEndpoint >[ 0 ];

// The Abilities REST API through the WordPress.com proxy, as the signed-in user.
function abilityRequest( { token, blogId }: SiteAuth, signal?: AbortSignal ): AbilityRequest {
	return async ( ability, input ) => {
		const read = ability === 'agents/list-members';
		const response = await fetch(
			`https://public-api.wordpress.com/wp/v2/sites/${ blogId }${ memberAbilityPath(
				ability,
				input
			) }`,
			{
				method: read ? 'GET' : 'POST',
				headers: { Authorization: `Bearer ${ token }`, 'Content-Type': 'application/json' },
				body: read ? undefined : JSON.stringify( { input } ),
				redirect: 'error',
				signal,
			}
		);
		return { status: response.status, body: await response.json().catch( () => undefined ) };
	};
}

const memberRequest = ( auth: SiteAuth ): MemberRequest => abilityRequest( auth );

export const registerSiteRuntimeAgent = (
	auth: SiteAuth,
	agent: Parameters< typeof registerRuntimeAgent >[ 1 ]
) => registerRuntimeAgent( abilityRequest( auth ), agent );
export const claimSiteRuntimeTurn = (
	auth: SiteAuth,
	runtimeId: string,
	waitSeconds?: number,
	signal?: AbortSignal
) => claimRuntimeTurn( abilityRequest( auth, signal ), runtimeId, waitSeconds );
export const writeSiteRuntimeReply = (
	auth: SiteAuth,
	turn: RuntimeTurn,
	reply: Parameters< typeof writeRuntimeReply >[ 2 ]
) => writeRuntimeReply( abilityRequest( auth ), turn, reply );
export const ackSiteRuntimeTurn = ( auth: SiteAuth, turn: RuntimeTurn ) =>
	ackRuntimeTurn( abilityRequest( auth ), turn );

// The account's username names its Studio agent on a site (`studio-<username>`).
export async function getWpcomUsername( token: string ): Promise< string > {
	const response = await fetch( 'https://public-api.wordpress.com/rest/v1.1/me?fields=username', {
		headers: { Authorization: `Bearer ${ token }` },
	} );
	const body = ( await response.json().catch( () => undefined ) ) as { username?: unknown };
	if ( ! response.ok || typeof body?.username !== 'string' ) {
		throw new Error( `Could not read the WordPress.com account (HTTP ${ response.status }).` );
	}
	return body.username;
}

export const listSiteConversationMembers = ( auth: SiteAuth, id: string ) =>
	listMembers( memberRequest( auth ), id );
export const updateSiteConversationMember = (
	auth: SiteAuth,
	id: string,
	member: string,
	policy: SiteResponsePolicy
) => updateMember( memberRequest( auth ), id, member, policy );
export const sendSiteConversationMessage = (
	auth: SiteAuth,
	id: string,
	input: SiteConversationSend
) => sendA2AConversationMessage( siteAgentEndpoint( auth ), id, input );

export function listSiteConversations( auth: SiteAuth, signal?: AbortSignal ) {
	return listA2AConversations( siteAgentEndpoint( auth ), signal );
}

export function getSiteConversation( auth: SiteAuth, contextId: string, signal?: AbortSignal ) {
	return getA2AConversation( siteAgentEndpoint( auth ), contextId, signal );
}

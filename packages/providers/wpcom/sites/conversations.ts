import { getA2AConversation, listA2AConversations } from '../../a2a';
import {
	listMembers,
	memberAbilityPath,
	updateMember,
	type MemberRequest,
} from '../../a2a/members';
import { sendA2AConversationMessage } from '../../a2a/routed-chat';
import type { SiteConversationSend, SiteResponsePolicy } from '../../types';
import { siteAgentEndpoint } from './agent';

type SiteAuth = Parameters< typeof siteAgentEndpoint >[ 0 ];

function memberRequest( { token, blogId }: SiteAuth ): MemberRequest {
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
			}
		);
		return { status: response.status, body: await response.json().catch( () => undefined ) };
	};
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

import { listMembers, restMemberRequest, updateMember } from '../a2a/members';
import { sendA2AConversationMessage } from '../a2a/routed-chat';
import type { SiteConversationSend, SiteResponsePolicy } from '../types';
import { getA2AConversation, listA2AConversations } from '../a2a';
import { resolveSiteAgentAuth } from './agent';

export async function listSiteConversations( id: string, signal?: AbortSignal ) {
	return listA2AConversations( await resolveSiteAgentAuth( id, { signal } ), signal );
}

export async function getSiteConversation( id: string, contextId: string, signal?: AbortSignal ) {
	return getA2AConversation( await resolveSiteAgentAuth( id, { signal } ), contextId, signal );
}

export async function listSiteConversationMembers( id: string, contextId: string ) {
	return listMembers( restMemberRequest( await resolveSiteAgentAuth( id ) ), contextId );
}
export async function updateSiteConversationMember(
	id: string,
	contextId: string,
	member: string,
	policy: SiteResponsePolicy
) {
	return updateMember(
		restMemberRequest( await resolveSiteAgentAuth( id ) ),
		contextId,
		member,
		policy
	);
}
export async function sendSiteConversationMessage(
	id: string,
	contextId: string,
	input: SiteConversationSend
) {
	return sendA2AConversationMessage( await resolveSiteAgentAuth( id ), contextId, input );
}

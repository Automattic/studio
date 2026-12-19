import { getA2AConversation, listA2AConversations } from '../a2a';
import { resolveSiteAgentAuth } from './agent';

export async function listSiteConversations( id: string, signal?: AbortSignal ) {
	return listA2AConversations( await resolveSiteAgentAuth( id, { signal } ), signal );
}

export async function getSiteConversation( id: string, contextId: string, signal?: AbortSignal ) {
	return getA2AConversation( await resolveSiteAgentAuth( id, { signal } ), contextId, signal );
}

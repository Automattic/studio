import { getA2AConversation, listA2AConversations } from '../../a2a';
import { siteAgentEndpoint } from './agent';

type SiteAuth = Parameters< typeof siteAgentEndpoint >[ 0 ];

export function listSiteConversations( auth: SiteAuth, signal?: AbortSignal ) {
	return listA2AConversations( siteAgentEndpoint( auth ), signal );
}

export function getSiteConversation( auth: SiteAuth, contextId: string, signal?: AbortSignal ) {
	return getA2AConversation( siteAgentEndpoint( auth ), contextId, signal );
}

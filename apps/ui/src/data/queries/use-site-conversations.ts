import { useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';

// Read on demand, not polled: the list when the site's chats show, a conversation when it opens.
const STALE_TIME = 30_000;

// Whether Studio lists the conversations the site's agent recorded on the site.
function useHasSiteConversations( site: SiteDetails | undefined ): boolean {
	const connector = useConnector();
	const provider = site?.liveRemote?.provider;
	return (
		!! connector.capabilities.siteConversations &&
		!! connector.listSiteConversations &&
		( provider === 'wpcom' || ( provider === 'ssh' && !! site?.agents?.length ) )
	);
}

export function useSiteConversations( site: SiteDetails | undefined, enabled = true ) {
	const connector = useConnector();
	const supported = useHasSiteConversations( site );
	return useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id ],
		queryFn: () => connector.listSiteConversations!( site!.id ),
		enabled: supported && enabled,
		staleTime: STALE_TIME,
		retry: false,
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
}

export function useSiteConversation( siteId: string, conversationId: string ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, siteId, conversationId ],
		queryFn: () => connector.getSiteConversation!( siteId, conversationId ),
		enabled: !! connector.capabilities.siteConversations && !! connector.getSiteConversation,
		staleTime: STALE_TIME,
		retry: false,
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
}

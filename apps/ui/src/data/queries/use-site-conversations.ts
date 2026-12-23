import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { useConnector } from '@/data/core';
import { useSessions } from '@/data/queries/use-sessions';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { createStoredMap } from '@/lib/stored-map';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversationSummary, SiteDetails } from '@/data/core';

const LIST_LIMIT = 20;
const LIST_REFRESH_MS = 30_000;
// A site that can't be read is asked less often: over SSH, each try can sign in again.
const LIST_REFRESH_AFTER_ERROR_MS = 5 * 60_000;
const CONVERSATION_REFRESH_MS = 5_000;

// When the latest message seen in each conversation was written.
const seen = createStoredMap< string >( 'studio-ui-site-conversation-seen:' );
// Per site, when the newest conversation was updated the first time they were listed. A conversation
// never opened is unread only if it is newer.
const baseline = createStoredMap< string >( 'studio-ui-site-conversations-baseline:' );
const seenKey = ( siteId: string, conversationId: string ) => `${ siteId }/${ conversationId }`;
const time = ( date: string | undefined ) => ( date && Date.parse( date ) ) || 0;

export function isSiteConversationUnread(
	siteId: string,
	{ id, updatedAt }: SiteConversationSummary
): boolean {
	const seenAt = seen.get( seenKey( siteId, id ) ) ?? baseline.get( siteId );
	return seenAt !== undefined && time( updatedAt ) > time( seenAt );
}

function useAgents( site: SiteDetails | undefined ) {
	const { data: preferences } = useUserPreferences();
	const remote = site?.liveRemote;
	const agentIds = site?.agents?.map( ( agent ) => agent.id ) ?? [];
	return preferences?.multiplayer && remote && agentIds.length
		? { provider: remote.provider, id: remote.site.id, agentIds }
		: undefined;
}

// The conversations the site's agents keep on the site, newest first, without the ones that are
// also Studio chats.
export function useSiteConversations( site: SiteDetails, showing: boolean ) {
	const connector = useConnector();
	const { data: sessions } = useSessions();
	const agents = useAgents( site );
	const { data } = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'list', agents?.agentIds ],
		queryFn: async () => {
			const { provider, id, agentIds } = agents!;
			// The user may be allowed to chat with only some of the agents.
			const results = await Promise.allSettled(
				agentIds.map( ( agentId ) => connector.listSiteConversations( provider, id, agentId ) )
			);
			const lists = results.filter( ( result ) => result.status === 'fulfilled' );
			if ( ! lists.length ) {
				throw results.find( ( result ) => result.status === 'rejected' )?.reason;
			}
			const conversations = lists
				.flatMap( ( { value } ) => value )
				.sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) );
			if ( baseline.get( site.id ) === undefined ) {
				baseline.set( site.id, conversations[ 0 ]?.updatedAt ?? '' );
			}
			return conversations;
		},
		enabled: showing && !! agents && !! sessions,
		refetchInterval: ( { state } ) =>
			state.status === 'error' ? LIST_REFRESH_AFTER_ERROR_MS : LIST_REFRESH_MS,
		retry: false,
		meta: { persist: false },
	} );
	const enabled = !! agents;
	return useMemo( () => {
		if ( ! enabled || ! data ) return [];
		// Several agents can list the same conversation.
		const listed = new Set( sessions?.map( ( session ) => session.id ) );
		return data
			.filter( ( { id } ) => ! listed.has( id ) && listed.add( id ) )
			.slice( 0, LIST_LIMIT );
	}, [ enabled, data, sessions ] );
}

// The agents that can take part in the site's conversations. A site that doesn't list them has the
// ones Studio already knows.
export function useConversationAgents( site: SiteDetails | undefined ) {
	const connector = useConnector();
	const agents = useAgents( site );
	const { data } = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id, 'agents' ],
		queryFn: () => connector.listConversationAgents( agents!.provider, agents!.id ),
		enabled: !! agents,
		staleTime: LIST_REFRESH_AFTER_ERROR_MS,
		retry: false,
		meta: { persist: false },
	} );
	return data?.length ? data : site?.agents;
}

// An open conversation, followed as messages arrive.
export function useSiteConversation( site: SiteDetails | undefined, conversationId: string ) {
	const connector = useConnector();
	const agents = useAgents( site );
	const query = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id, 'conversation', conversationId ],
		// Any agent the user may chat with can read it.
		queryFn: async () => {
			const { provider, id, agentIds } = agents!;
			let lastError: unknown;
			for ( const agentId of agentIds ) {
				try {
					return await connector.getSiteConversation( provider, id, agentId, conversationId );
				} catch ( error ) {
					lastError = error;
				}
			}
			throw lastError;
		},
		enabled: !! agents,
		// After an error, only keep trying behind messages that already show.
		refetchInterval: ( { state } ) => {
			if ( state.status !== 'error' ) return CONVERSATION_REFRESH_MS;
			return state.data ? LIST_REFRESH_MS : false;
		},
		retry: false,
		meta: { persist: false },
	} );
	const siteId = site?.id;
	const { data } = query;
	useEffect( () => {
		if ( siteId && data ) {
			seen.set( seenKey( siteId, conversationId ), data.updatedAt ?? '' );
		}
	}, [ siteId, conversationId, data ] );
	return query;
}

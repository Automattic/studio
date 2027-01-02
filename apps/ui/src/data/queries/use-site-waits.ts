import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversation, SiteDetails } from '@/data/core';
import type { SiteBotWait, SiteBotWaitAction, SiteConversationStatus } from '@studio/providers';

type BotChatStatus = SiteConversationStatus & {
	canChatAgents?: string[];
	// How many messages the chat had, for where the next read starts.
	messageCount?: number;
	messages?: SiteConversation[ 'messages' ];
};

export function useBotChatStatus(
	site: SiteDetails | undefined,
	conversation?: string,
	agent?: string,
	active = false,
	steps = false
) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const enabled = !! ( site?.running && conversation && agent );
	const client = useQueryClient();
	const queryKey = [
		...SITE_CONVERSATIONS_QUERY_KEY,
		site?.id,
		'botStatus',
		conversation,
		agent,
		steps,
	];
	const query = useQuery( {
		queryKey,
		queryFn: async (): Promise< BotChatStatus | null > => {
			if ( remote ) {
				return connector.getSiteConversation(
					remote.provider,
					remote.site.id,
					agent!,
					conversation!
				);
			}
			const previous = client.getQueryData< BotChatStatus | null >( queryKey );
			const next = ( await connector.runSitesAction( 'local', 'readBotChatStatus', {
				site: site!.id,
				conversation: conversation!,
				agent: agent!,
				...( steps && { steps: 'true', known: String( previous?.messageCount ?? 0 ) } ),
			} ) ) as BotChatStatus | null;
			// Later reads only have the latest messages, so keep the ones from before them.
			const first = next?.messages?.[ 0 ]?.id;
			const older = previous?.messages?.findIndex( ( { id } ) => id === first ) ?? -1;
			if ( ! next?.messages || older < 1 ) return next;
			return {
				...next,
				messages: [ ...previous!.messages!.slice( 0, older ), ...next.messages ],
			};
		},
		enabled,
		// Each read of a local site starts WP-CLI, so only read often while something can change.
		refetchInterval: ( { state: { data } } ) => {
			if ( active || data?.activeAgents?.length || data?.activity?.length ) return 5_000;
			if ( ! data?.waitingAgents?.length ) return false;
			const next = Math.min( ...data.waitingAgents.map( ( wait ) => Date.parse( wait.wake_at ) ) );
			return Math.min( Math.max( next - Date.now(), 5_000 ), 60_000 );
		},
		staleTime: 5_000,
		retry: false,
		meta: { persist: false },
	} );
	const { refetch } = query;
	useEffect( () => {
		// The site may not have had a chat yet when the composer first opened.
		if ( enabled ) void refetch( { cancelRefetch: false } );
	}, [ enabled, active, refetch ] );
	return query;
}

// Session rosters report this directly. Private chats can lack a roster entry for the bot.
export function useWaitBotAccess( site: SiteDetails | undefined, agents: string[] ) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const ids = [ ...new Set( agents ) ];
	const results = useQueries( {
		queries: remote
			? ids.map( ( agent ) => ( {
					queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'waitBotAccess', agent ],
					queryFn: () =>
						connector.runSitesAction( remote.provider, 'canChatWithBot', {
							site: String( remote.site.id ),
							agent,
						} ),
					staleTime: 30_000,
					retry: false,
					meta: { persist: false },
			  } ) )
			: [],
	} );
	return new Set(
		ids.filter( ( _, i ) => results[ i ]?.data === true && ! results[ i ]?.isError )
	);
}

export function useRequestChatWait(
	site: SiteDetails | undefined,
	conversation: string | undefined,
	refresh: () => Promise< unknown >
) {
	const connector = useConnector();
	const client = useQueryClient();
	return async ( wait: SiteBotWait, action: SiteBotWaitAction, requestId: string ) => {
		if ( ! site || ! conversation ) throw new Error();
		const remote = site.liveRemote;
		const result = await connector.runSitesAction( remote?.provider ?? 'local', 'requestChatWait', {
			site: String( remote?.site.id ?? site.id ),
			session_id: conversation,
			agent: wait.agent,
			wait_id: wait.wait_id,
			action,
			request_id: requestId,
		} );
		if ( result !== 'accepted' && result !== 'gone' ) throw new Error();
		if ( result === 'gone' ) {
			// The ability is authoritative even if the next read fails or is still in flight.
			for ( const kind of [ 'conversation', 'botStatus' ] ) {
				client.setQueriesData< SiteConversationStatus >(
					{
						queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, kind, conversation ],
					},
					( row ) =>
						row && {
							...row,
							waitingAgents: row.waitingAgents?.filter(
								( item ) => item.agent !== wait.agent || item.wait_id !== wait.wait_id
							),
						}
				);
			}
		}
		void refresh();
		if ( result === 'accepted' )
			for ( const delay of [ 3_000, 10_000, 25_000 ] ) setTimeout( () => void refresh(), delay );
		for ( const kind of [ 'channels', 'list' ] ) {
			void client.invalidateQueries( {
				queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, kind ],
			} );
		}
		return result;
	};
}

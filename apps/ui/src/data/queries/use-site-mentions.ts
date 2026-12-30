import { useQueries } from '@tanstack/react-query';
import { useEffect, useReducer, useRef } from 'react';
import { useConnector } from '@/data/core';
import { createStoredMap } from '@/lib/stored-map';
import { useAuthUser } from './use-auth-user';
import {
	LIST_REFRESH_AFTER_ERROR_MS,
	LIST_REFRESH_MS,
	siteConversationSeenAt,
} from './use-site-conversations';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversationSummary, SiteDetails } from '@/data/core';
import type { SiteChannel, SiteMention } from '@studio/providers';

const baseline = createStoredMap< { at: string; ids: string[] } >(
	'studio-ui-site-mentions-baseline:'
);

export function useNotifyThreadReplies( chatHidden: boolean ) {
	const { notifySiteMentions } = useConnector();
	const user = useAuthUser().data?.id ?? null;
	// The latest finished reply of each thread, by site. The first list only sets the baseline.
	const known = useRef(
		new Map< string, { newest: string; replies: Map< string, string | undefined > } >()
	);
	if ( ! notifySiteMentions ) return;
	return ( site: SiteDetails, channels: SiteChannel[] ) => {
		const account = site.liveRemote?.provider === 'ssh' ? null : user;
		const scope = JSON.stringify( [ account, site.id ] );
		const previous = known.current.get( scope );
		const current = {
			newest: previous?.newest ?? '',
			replies: new Map< string, string | undefined >(),
		};
		known.current.set( scope, current );
		const threadReplies = channels.flatMap( ( channel ) =>
			channel.threads.flatMap( ( { id, title, updatedAt = '', finishedReply } ) => {
				const last = previous?.replies.get( id );
				current.replies.set( id, finishedReply?.messageId ?? last );
				if ( updatedAt > current.newest ) current.newest = updatedAt;
				if ( ! previous || ! finishedReply || finishedReply.messageId === last ) return [];
				// Following an older thread isn't news.
				if ( ! previous.replies.has( id ) && updatedAt <= previous.newest ) return [];
				const { messageId, createdAt, preview, author, agentId } = finishedReply;
				return [
					{
						conversationId: id,
						conversationTitle: title ?? '',
						channel: { name: channel.name },
						messageId,
						createdAt,
						preview,
						author: {
							displayName: author || site.agents?.find( ( agent ) => agent.id === agentId )?.name,
							agentSlug: agentId,
						},
						unseen:
							Date.parse( createdAt ) >
							( Date.parse( siteConversationSeenAt( site.id, id ) ?? '' ) || 0 ),
					},
				];
			} )
		);
		if ( threadReplies.length ) {
			void notifySiteMentions( { siteId: site.id, account, chatHidden, threadReplies } ).catch(
				() => {}
			);
		}
	};
}

export function useSiteMentions( sites: SiteDetails[], chatHidden: boolean ) {
	const connector = useConnector();
	const account = useAuthUser().data?.id ?? null;
	const [ , refresh ] = useReducer( ( revision: number ) => revision + 1, 0 );
	useEffect( () => {
		window.addEventListener( 'site-conversation-seen', refresh );
		window.addEventListener( 'storage', refresh );
		return () => {
			window.removeEventListener( 'site-conversation-seen', refresh );
			window.removeEventListener( 'storage', refresh );
		};
	}, [] );
	const siteAccount = ( site: SiteDetails ) =>
		site.liveRemote?.provider === 'ssh' ? null : account;
	const key = ( site: SiteDetails ) => JSON.stringify( [ siteAccount( site ), site.id ] );
	const unseen = ( site: SiteDetails, mention: SiteMention ) => {
		const since = baseline.get( key( site ) );
		const seen = siteConversationSeenAt( site.id, mention.conversationId );
		return (
			!! since &&
			( mention.createdAt > since.at ||
				( mention.createdAt === since.at && ! since.ids.includes( mention.messageId ) ) ) &&
			Date.parse( mention.createdAt ) > ( Date.parse( seen ?? '' ) || 0 )
		);
	};
	const results = useQueries( {
		queries: sites.map( ( site ) => ( {
			queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'mentions', siteAccount( site ) ],
			queryFn: async () => {
				const remote = site.liveRemote!;
				const mentions = ( await connector.runSitesAction( remote.provider, 'listMentions', {
					site: String( remote.site.id ),
					limit: '100',
				} ) ) as SiteMention[] | null;
				if ( ! mentions ) return null;
				const scope = key( site );
				if ( baseline.get( scope ) === undefined ) {
					const at = mentions[ 0 ]?.createdAt ?? '';
					baseline.set( scope, {
						at,
						ids: mentions
							.filter( ( mention ) => mention.createdAt === at )
							.map( ( mention ) => mention.messageId ),
					} );
				}
				void connector
					.notifySiteMentions?.( {
						siteId: site.id,
						account: siteAccount( site ),
						chatHidden,
						mentions: mentions.map( ( mention ) => ( {
							...mention,
							unseen: unseen( site, mention ),
						} ) ),
					} )
					.catch( () => {} );
				return mentions;
			},
			refetchInterval: ( { state }: { state: { status: string; data: unknown } } ) =>
				state.status === 'error' || state.data === null
					? LIST_REFRESH_AFTER_ERROR_MS
					: LIST_REFRESH_MS,
			refetchIntervalInBackground: true,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false,
			staleTime: ( { state }: { state: { data: unknown } } ) =>
				state.data === null ? LIST_REFRESH_AFTER_ERROR_MS : LIST_REFRESH_MS,
			retry: false,
			retryOnMount: false,
			meta: { persist: false },
		} ) ),
	} );
	return {
		mentions: new Map(
			results.map( ( { data }, index ) => {
				const site = sites[ index ];
				return [ site.id, ( data ?? [] ).filter( ( mention ) => unseen( site, mention ) ) ];
			} )
		),
		notifyReplies:
			connector.notifySiteMentions &&
			( (
				site: SiteDetails,
				conversations: ( SiteConversationSummary & { agentId: string } )[]
			) => {
				const replies = conversations.flatMap( ( { id, channelId, finishedReply, agentId } ) => {
					if ( channelId || ! finishedReply ) return [];
					const { messageId, createdAt, preview, author, agentId: sender } = finishedReply;
					const bot = sender ?? agentId;
					return [
						{
							conversationId: id,
							messageId,
							createdAt,
							preview,
							author: {
								displayName: author || site.agents?.find( ( agent ) => agent.id === bot )?.name,
								agentSlug: bot,
							},
							unseen:
								Date.parse( createdAt ) >
								( Date.parse( siteConversationSeenAt( site.id, id ) ?? '' ) || 0 ),
						},
					];
				} );
				void connector
					.notifySiteMentions?.( {
						siteId: site.id,
						account: siteAccount( site ),
						chatHidden,
						replies,
					} )
					.catch( () => {} );
			} ),
	};
}

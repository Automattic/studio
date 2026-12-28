import { useQueries } from '@tanstack/react-query';
import { useEffect, useReducer } from 'react';
import { useConnector } from '@/data/core';
import { createStoredMap } from '@/lib/stored-map';
import { useAuthUser } from './use-auth-user';
import {
	LIST_REFRESH_AFTER_ERROR_MS,
	LIST_REFRESH_MS,
	siteConversationSeenAt,
} from './use-site-conversations';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { SiteMention } from '@studio/providers';

const baseline = createStoredMap< { at: string; ids: string[] } >(
	'studio-ui-site-mentions-baseline:'
);

export function useSiteMentions( sites: SiteDetails[], showing: boolean ) {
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
	const key = ( siteId: string ) => JSON.stringify( [ account, siteId ] );
	const unseen = ( siteId: string, mention: SiteMention ) => {
		const since = baseline.get( key( siteId ) );
		const seen = siteConversationSeenAt( siteId, mention.conversationId );
		return (
			!! since &&
			( mention.createdAt > since.at ||
				( mention.createdAt === since.at && ! since.ids.includes( mention.messageId ) ) ) &&
			Date.parse( mention.createdAt ) > ( Date.parse( seen ?? '' ) || 0 )
		);
	};
	const results = useQueries( {
		queries: sites.map( ( site ) => ( {
			queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'mentions', account ],
			queryFn: async () => {
				const remote = site.liveRemote!;
				const mentions = ( await connector.runSitesAction( remote.provider, 'listMentions', {
					site: String( remote.site.id ),
					limit: '100',
				} ) ) as SiteMention[] | null;
				if ( ! mentions ) return null;
				const scope = key( site.id );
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
						account,
						mentions: mentions.map( ( mention ) => ( {
							...mention,
							unseen: unseen( site.id, mention ),
						} ) ),
					} )
					.catch( () => {} );
				return mentions;
			},
			enabled: showing,
			refetchInterval: ( { state }: { state: { status: string; data: unknown } } ) =>
				! showing
					? false
					: state.status === 'error' || state.data === null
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
	return new Map(
		results.map( ( { data }, index ) => {
			const siteId = sites[ index ].id;
			return [ siteId, ( data ?? [] ).filter( ( mention ) => unseen( siteId, mention ) ) ];
		} )
	);
}

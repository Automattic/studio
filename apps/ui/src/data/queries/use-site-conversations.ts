import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { SITE_CHAT_MAX_FILES, SITE_CHAT_MAX_FILE_BYTES } from '@studio/providers';
import type { ComposerAttachment } from '@/data/use-composer-attachments';
import {
	useInfiniteQuery,
	useIsMutating,
	useMutation,
	queryOptions,
	useQueries,
	useQuery,
	useQueryClient,
	type InfiniteData,
	type QueryClient,
	type QueryFilters,
	type UseQueryResult,
} from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { useConnector } from '@/data/core';
import { useLiveSites } from '@/data/queries/use-live-sites';
import { directViewer, useSiteMemberAction } from '@/data/queries/use-site-members';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { createStoredMap } from '@/lib/stored-map';
import { AUTH_USER_QUERY_KEY } from './use-auth-user';
import { accountSitesQueryKey } from './use-remote-sites';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type {
	AiSessionSummary,
	Connector,
	SiteConversation,
	SiteConversationSummary,
	SiteDetails,
} from '@/data/core';
import type {
	SiteBotChanges,
	SiteBotDetails,
	SiteChannel,
	SiteChannelAccess,
	SiteChannelAction,
	SiteChannelSettings,
	SiteChannels,
	SiteChannelThreadsPage,
	SiteMembers,
	SiteConversationMessage,
	SiteConversationFile,
} from '@studio/providers';

export const LIST_REFRESH_MS = 30_000;
// A site that can't be read is asked less often: over SSH, each try can sign in again.
export const LIST_REFRESH_AFTER_ERROR_MS = 5 * 60_000;
const CONVERSATION_REFRESH_MS = 5_000;
const SENDING_REFRESH_MS = 2_000;
const INTENT_DELAY_MS = 150;
const LIST_PRELOAD_DELAY_MS = 500;
const LIST_PRELOAD_LIMIT = 2;

// When the latest message seen in each conversation was written.
const seen = createStoredMap< string >( 'studio-ui-site-conversation-seen:' );
// A failed batched deletion may already have removed some threads from the site's list.
const deletionIds = createStoredMap< string[] >( 'studio-ui-channel-deletion-ids:' );
// Per site, when the newest conversation was updated the first time they were listed. A conversation
// never opened is unread only if it is newer.
const baseline = createStoredMap< string >( 'studio-ui-site-conversations-baseline:' );
const seenKey = ( siteId: string, conversationId: string ) => `${ siteId }/${ conversationId }`;
const time = ( date: string | undefined ) => ( date && Date.parse( date ) ) || 0;

export function isSiteConversationUnread(
	siteId: string,
	{ id, updatedAt }: SiteConversationSummary,
	thread: boolean | 'main' = false
): boolean {
	const seenAt =
		siteConversationSeenAt( siteId, id ) ??
		baseline.get(
			thread === 'main' ? `${ siteId }/channel-mains` : thread ? `${ siteId }/channels` : siteId
		);
	return seenAt !== undefined && time( updatedAt ) > time( seenAt );
}

export function siteConversationSeenAt( siteId: string, id: string ) {
	return seen.get( seenKey( siteId, id ) );
}

function markSeen( siteId: string, id: string, updatedAt: string ) {
	const key = seenKey( siteId, id );
	if ( seen.get( key ) === undefined || time( updatedAt ) > time( seen.get( key ) ) ) {
		seen.set( key, updatedAt );
		window.dispatchEvent( new Event( 'site-conversation-seen' ) );
	}
}

export function useChannelUnread( siteId: string, channel: SiteChannel, active: boolean ) {
	const { mainConversationId: id, mainActivityAt: updatedAt } = channel;
	useEffect( () => {
		if ( active && id && updatedAt && document.hasFocus() ) markSeen( siteId, id, updatedAt );
	}, [ active, siteId, id, updatedAt ] );
	return ! active && isChannelMainUnread( siteId, channel );
}

export function isChannelMainUnread( siteId: string, channel: SiteChannel ) {
	const { mainConversationId: id, mainActivityAt: updatedAt } = channel;
	return !! id && !! updatedAt && isSiteConversationUnread( siteId, { id, updatedAt }, 'main' );
}

function siteAgents( site: SiteDetails | undefined, multiplayer?: boolean, channels = false ) {
	const remote = site?.liveRemote;
	const agentIds = site?.agents?.map( ( agent ) => agent.id ) ?? [];
	return multiplayer && remote && ( agentIds.length || ( channels && site.hasChannels ) )
		? { provider: remote.provider, id: remote.site.id, agentIds }
		: undefined;
}

function useAgents( site: SiteDetails | undefined, channels = false ) {
	return siteAgents( site, useUserPreferences().data?.multiplayer, channels );
}

const channelsKey = ( siteId?: string ) => [ ...SITE_CONVERSATIONS_QUERY_KEY, siteId, 'channels' ];
const conversationListKey = ( siteId: string | undefined, agentIds?: string[] ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'list',
	agentIds,
];
type ListedConversation = SiteConversationSummary & { agentId: string };

const threadPagesKey = ( siteId: string, channelId: string ) => [
	...channelsKey( siteId ),
	'threads',
	channelId,
];
const membershipKey = ( siteId?: string ) => [ ...channelsKey( siteId ), 'membership' ];
const conversationKey = ( siteId?: string, conversationId?: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'conversation',
	conversationId,
];

export function useCachedSiteConversation( siteId?: string, conversationId?: string ) {
	const client = useQueryClient();
	// Read without replacing the active conversation query’s fetch options.
	const subscribe = useCallback(
		( notify: () => void ) => {
			if ( ! siteId || ! conversationId ) return () => {};
			const cache = client.getQueryCache();
			const key = conversationKey( siteId, conversationId );
			return cache.subscribe( ( { query } ) => {
				if (
					query.queryKey.length === key.length &&
					key.every( ( part, i ) => part === query.queryKey[ i ] )
				) {
					notify();
				}
			} );
		},
		[ client, siteId, conversationId ]
	);
	return useSyncExternalStore( subscribe, () =>
		siteId && conversationId
			? client.getQueryData< SiteConversation >( conversationKey( siteId, conversationId ) )
			: undefined
	);
}

export function useIsSiteConversationCached( siteId: string, conversationId: string ) {
	const client = useQueryClient();
	return () => !! client.getQueryData( conversationKey( siteId, conversationId ) );
}

// What a list already shows stays when it can't refresh, so only a first load needs a retry.
const retryFirstLoad = ( {
	data,
	isError,
	refetch,
}: Pick< UseQueryResult, 'data' | 'isError' | 'refetch' > ) =>
	isError && data === undefined ? () => void refetch() : undefined;

type NotifyThreadReplies = ( site: SiteDetails, channels: SiteChannel[] ) => void;

function useSiteChannelOptions( showing: boolean, watchInBackground = false ) {
	const connector = useConnector();
	const client = useQueryClient();
	const multiplayer = useUserPreferences().data?.multiplayer;
	return ( site?: SiteDetails ) => {
		const agents = siteAgents( site, multiplayer, true );
		const watching = !! agents && ( showing || watchInBackground );
		return queryOptions( {
			queryKey: channelsKey( site?.id ),
			queryFn: async () => {
				const cached = client.getQueryData< SiteChannels | null >( channelsKey( site?.id ) );
				// A poll started during the write must not replace the optimistic membership.
				if ( cached && client.isMutating( { mutationKey: membershipKey( site?.id ) } ) )
					return cached;
				const { provider, id } = agents!;
				const data = ( await connector.runSitesAction( provider, 'listChannels', {
					site: String( id ),
				} ) ) as SiteChannels | null;
				const baselineKey = `${ site!.id }/channels`;
				if (
					( data?.channels.length || data?.addedThreads.length ) &&
					baseline.get( baselineKey ) === undefined
				) {
					const newest = [
						...data.addedThreads,
						...data.channels.flatMap( ( channel ) => channel.threads ),
					].sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) )[ 0 ];
					baseline.set( baselineKey, newest?.updatedAt ?? '' );
				}
				const mainBaseline = `${ site!.id }/channel-mains`;
				if ( baseline.get( mainBaseline ) === undefined ) {
					const activity = data?.channels.flatMap( ( channel ) =>
						channel.mainActivityAt === undefined ? [] : [ channel.mainActivityAt ?? '' ]
					);
					// With no channels yet, the first one the person is added to counts as unread.
					if ( activity?.length || data?.channels.length === 0 ) {
						baseline.set(
							mainBaseline,
							activity?.sort( ( a, b ) => time( b ) - time( a ) )[ 0 ] ?? ''
						);
					}
				}
				return data;
			},
			enabled: watching,
			refetchInterval: listRefresh( watching ),
			refetchIntervalInBackground: watchInBackground,
			staleTime: LIST_REFRESH_MS,
			retry: false,
			meta: { persist: false },
		} );
	};
}

export function useSiteChannels(
	sites: SiteDetails[],
	showing: boolean,
	notifyThreadReplies?: NotifyThreadReplies
) {
	const options = useSiteChannelOptions( showing, !! notifyThreadReplies );
	const multiplayer = useUserPreferences().data?.multiplayer;
	const client = useQueryClient();
	const onRefresh = useEffectEvent( ( siteId: unknown, data: SiteChannels | null ) => {
		const site = sites.find( ( site ) => site.id === siteId );
		if (
			data &&
			site &&
			siteAgents( site, multiplayer, true ) &&
			! client.isMutating( { mutationKey: membershipKey( site.id ) } )
		) {
			notifyThreadReplies?.( site, data.channels );
		}
	} );
	const watching = !! notifyThreadReplies;
	useEffect( () => {
		if ( ! watching ) return;
		// The open chat can also refresh this list. Ignore optimistic membership writes.
		return client.getQueryCache().subscribe( ( event ) => {
			if ( event.type !== 'updated' || event.action.type !== 'success' || event.action.manual )
				return;
			const key = event.query.queryKey;
			if (
				key.length === channelsKey().length &&
				key[ 0 ] === SITE_CONVERSATIONS_QUERY_KEY[ 0 ] &&
				key.at( -1 ) === 'channels'
			) {
				onRefresh( key.at( -2 ), event.action.data as SiteChannels | null );
			}
		} );
	}, [ client, watching ] );
	const results = useQueries( { queries: sites.map( options ) } );
	return new Map(
		results.flatMap( ( result, index ) => {
			const site = sites[ index ];
			if ( ! siteAgents( site, multiplayer, true ) ) return [];
			return [ [ site.id, { data: result.data, retry: retryFirstLoad( result ) } ] as const ];
		} )
	);
}

export function useConversationChannel(
	site: SiteDetails | undefined,
	id: string,
	channelId?: string
) {
	const agents = useAgents( site, true );
	const options = useSiteChannelOptions( true );
	const { data, isPending } = useQuery( options( site ) );
	return {
		isPending,
		channel: agents
			? data?.channels.find(
					( channel ) =>
						channel.id === channelId ||
						channel.mainConversationId === id ||
						channel.threads.some( ( thread ) => thread.id === id )
			  )
			: undefined,
		addedThread: agents ? data?.addedThreads.find( ( thread ) => thread.id === id ) : undefined,
	};
}

export function useChannelThreads( site: SiteDetails, channelId: string ) {
	const connector = useConnector();
	const remote = site.liveRemote!;
	return useInfiniteQuery( {
		queryKey: threadPagesKey( site.id, channelId ),
		queryFn: async ( { pageParam } ) =>
			( await connector.runSitesAction( remote.provider, 'listChannelThreads', {
				site: String( remote.site.id ),
				channel: channelId,
				offset: String( pageParam ),
			} ) ) as SiteChannelThreadsPage,
		initialPageParam: 0,
		getNextPageParam: ( page ) => page.nextOffset ?? undefined,
		refetchOnMount: 'always',
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
		meta: { persist: false },
	} );
}

export function useSetThreadJoined(
	site: SiteDetails,
	channelId: string,
	thread: SiteConversationSummary
) {
	const connector = useConnector();
	const client = useQueryClient();
	const queryKey = channelsKey( site.id );
	const mutationKey = [ ...membershipKey( site.id ), thread.id ];
	const pending = useIsMutating( { mutationKey } ) > 0;
	const setJoined = ( entry?: SiteConversationSummary ) =>
		client.setQueryData< SiteChannels | null >(
			queryKey,
			( data ) =>
				data && {
					...data,
					channels: data.channels.map( ( channel ) => {
						if ( channel.id !== channelId ) return channel;
						const threads = channel.threads.filter( ( row ) => row.id !== thread.id );
						if ( entry ) threads.push( entry );
						return {
							...channel,
							threads: threads.sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) ),
						};
					} ),
				}
		);
	const mutation = useMutation( {
		mutationKey,
		mutationFn: async ( joined: boolean ) => {
			const remote = site.liveRemote!;
			const result = ( await connector.runSitesAction( remote.provider, 'setThreadJoined', {
				site: String( remote.site.id ),
				conversation: thread.id,
				joined: String( joined ),
			} ) ) as { joined: boolean };
			return result.joined;
		},
		onMutate: async ( joined ) => {
			await client.cancelQueries( { queryKey, exact: true } );
			const previous = client
				.getQueryData< SiteChannels | null >( queryKey )
				?.channels.find( ( channel ) => channel.id === channelId )
				?.threads.find( ( row ) => row.id === thread.id );
			setJoined( joined ? thread : undefined );
			return previous;
		},
		onError: ( _error, _joined, previous ) => setJoined( previous ),
		onSuccess: ( joined, requested ) => {
			if ( joined !== requested ) setJoined( joined ? thread : undefined );
		},
	} );
	return {
		pending,
		change: async ( joined: boolean ) => {
			if ( ! client.isMutating( { mutationKey } ) ) await mutation.mutateAsync( joined );
		},
	};
}

export function useOpenChannel() {
	const connector = useConnector();
	const client = useQueryClient();
	return async ( site: SiteDetails, channel: SiteChannel ) => {
		const key = channelsKey( site.id );
		const cached = client
			.getQueryData< SiteChannels | null >( key )
			?.channels.find( ( row ) => row.id === channel.id );
		const main = ( cached ?? channel ).mainConversationId;
		if ( main ) return main;
		const remote = site.liveRemote!;
		const { id } = ( await connector.runSitesAction( remote.provider, 'openChannel', {
			site: String( remote.site.id ),
			channel: channel.id,
		} ) ) as { id: string };
		await client.cancelQueries( { queryKey: key, exact: true } );
		client.setQueryData< SiteChannels | null >(
			key,
			( data ) =>
				data && {
					...data,
					channels: data.channels.map( ( row ) =>
						row.id === channel.id ? { ...row, mainConversationId: id } : row
					),
				}
		);
		return id;
	};
}

function useChannelAction() {
	const connector = useConnector();
	return (
		site: SiteDetails,
		action: SiteChannelAction | 'members',
		input: Record< string, string >
	) => {
		const { provider, site: remoteSite } = site.liveRemote!;
		return connector.runSitesAction( provider, action, {
			site: String( remoteSite.id ),
			...input,
		} );
	};
}

// For sites that don't list what the person may do with each channel.
export function useCheckChannelAccess() {
	const run = useChannelAction();
	const client = useQueryClient();
	return async ( site: SiteDetails, channel: SiteChannel ): Promise< SiteChannelAccess > => {
		const conversation = channel.mainConversationId;
		const cached =
			conversation &&
			client.getQueryData< SiteConversation >( conversationKey( site.id, conversation ) );
		const [ members, chat ] = await Promise.all( [
			run( site, 'members', { channel: channel.id } ) as Promise< SiteMembers >,
			cached ||
				( conversation
					? ( run( site, 'readChannelConversation', { conversation } ).catch(
							() => null
					  ) as Promise< SiteConversation | null > )
					: null ),
		] );
		return {
			canUpdate: members.canUpdate,
			// The same people can delete it.
			canDelete: members.canUpdate,
			// Nobody can leave a direct channel: its two members are fixed.
			viewer: channel.direct ? undefined : directViewer( chat?.viewer, members ),
		};
	};
}

type BeforeCleanup = ( ids: Set< string > ) => Promise< void >;

function forgetConversations( client: QueryClient, siteId: string, ids: Set< string > ) {
	client.removeQueries( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, siteId ],
		predicate: ( { queryKey: [ , , kind, id ] } ) =>
			( kind === 'conversation' || kind === 'members' || kind === 'approvals' ) &&
			typeof id === 'string' &&
			ids.has( id ),
	} );
	ids.forEach( ( id ) => seen.delete( seenKey( siteId, id ) ) );
}

export function useRemoveChannel( site: SiteDetails, channel: SiteChannel ) {
	const client = useQueryClient();
	const run = useChannelAction();
	const memberAction = useSiteMemberAction( site );
	const key = channelsKey( site.id );
	const scope = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ];
	const pages = threadPagesKey( site.id, channel.id );
	const list = [ ...scope, 'list' ];
	const mutationKey = [ ...membershipKey( site.id ), 'remove-channel', channel.id ];
	const pending = useIsMutating( { mutationKey } ) > 0;
	const inventoryKey = `${ site.id }/${ channel.id }`;
	const mutation = useMutation( {
		mutationKey,
		retry: false,
		mutationFn: async ( {
			beforeCleanup,
			viewer,
		}: {
			beforeCleanup: BeforeCleanup;
			viewer?: string;
		} ) => {
			const ids = new Set( deletionIds.get( inventoryKey ) );
			const collectCachedIds = () => {
				const cached = client
					.getQueryData< SiteChannels | null >( key )
					?.channels.find( ( row ) => row.id === channel.id );
				for ( const row of [ channel, cached ] ) {
					if ( row?.mainConversationId ) ids.add( row.mainConversationId );
					row?.threads.forEach( ( thread ) => ids.add( thread.id ) );
				}
				for ( const [ , rows ] of client.getQueriesData< SiteConversationSummary[] >( {
					queryKey: list,
				} ) ) {
					rows?.forEach( ( row ) => {
						if ( row.channelId === channel.id ) ids.add( row.id );
					} );
				}
				for ( const [ , data ] of client.getQueriesData< SiteConversation >( {
					queryKey: [ ...scope, 'conversation' ],
				} ) ) {
					if ( data?.channelId === channel.id || ( data && ids.has( data.id ) ) ) {
						ids.add( data.id );
						data.messages.forEach( ( message ) => {
							if ( message.thread ) ids.add( message.thread.id );
						} );
					}
				}
				client
					.getQueryData< { pages: SiteChannelThreadsPage[] } >( pages )
					?.pages.forEach( ( page ) => page.threads.forEach( ( thread ) => ids.add( thread.id ) ) );
			};
			collectCachedIds();
			// Include threads no longer followed or cached, which can still have a saved draft or unread mark.
			for ( let offset: number | null = 0; offset !== null;  ) {
				const page = ( await run( site, 'listChannelThreads', {
					channel: channel.id,
					offset: String( offset ),
				} ) ) as SiteChannelThreadsPage;
				page.threads.forEach( ( thread ) => ids.add( thread.id ) );
				offset = page.nextOffset;
			}
			if ( viewer ) {
				await memberAction( 'removeMember', { channel: channel.id, member: viewer } );
			} else {
				deletionIds.set( inventoryKey, [ ...ids ] );
				await run( site, 'deleteChannel', { channel: channel.id } );
			}
			collectCachedIds();
			await beforeCleanup( ids );
			await Promise.all( [
				client.cancelQueries( { queryKey: key, exact: true } ),
				client.cancelQueries( { queryKey: list } ),
			] );
			client.setQueryData< SiteChannels | null >(
				key,
				( data ) =>
					data && {
						...data,
						channels: data.channels.filter( ( row ) => row.id !== channel.id ),
						addedThreads: data.addedThreads.filter( ( row ) => ! ids.has( row.id ) ),
					}
			);
			client.setQueriesData< SiteConversationSummary[] >(
				{ queryKey: list },
				( rows ) => rows?.filter( ( row ) => row.channelId !== channel.id && ! ids.has( row.id ) )
			);
			client.removeQueries( { queryKey: pages, exact: true } );
			forgetConversations( client, site.id, ids );
			deletionIds.delete( inventoryKey );
		},
		// The channel may be gone already: deleted by someone else, or by a request that lost its reply.
		onError: () => client.invalidateQueries( { queryKey: key, exact: true } ),
	} );
	return {
		pending,
		remove: async ( beforeCleanup: BeforeCleanup, viewer?: string ) => {
			if ( ! client.isMutating( { mutationKey } ) )
				await mutation.mutateAsync( { beforeCleanup, viewer } );
		},
	};
}

export function useCheckThreadMembership( site: SiteDetails, conversation: string ) {
	const client = useQueryClient();
	const channelAction = useChannelAction();
	const run = useSiteMemberAction( site );
	return async () => {
		const cached = client.getQueryData< SiteConversation >(
			conversationKey( site.id, conversation )
		);
		const chat =
			cached ??
			( ( await channelAction( site, 'readChannelConversation', { conversation } ).catch(
				() => null
			) ) as SiteConversation | null );
		const viewer = chat?.viewer;
		if ( ! viewer?.startsWith( 'user:' ) ) return { legacy: !! chat && viewer === undefined };
		const members = ( await run( 'members', { conversation } ) ) as SiteMembers;
		return { legacy: false, viewer: directViewer( viewer, members ) };
	};
}

export function useLeaveThread( site: SiteDetails, id: string, channelId: string ) {
	const client = useQueryClient();
	const run = useSiteMemberAction( site );
	const channelAction = useChannelAction();
	return useMutation( {
		mutationKey: [ ...membershipKey( site.id ), id ],
		mutationFn: async ( {
			viewer,
			beforeCleanup,
		}: {
			viewer: string;
			beforeCleanup: BeforeCleanup;
		} ) => {
			const key = channelsKey( site.id );
			// The site keeps following separate from membership, and may refuse to change it afterwards.
			const followed = client
				.getQueryData< SiteChannels | null >( key )
				?.channels.some( ( row ) => row.threads.some( ( thread ) => thread.id === id ) );
			const follow = ( joined: boolean ) =>
				channelAction( site, 'setThreadJoined', { conversation: id, joined: String( joined ) } );
			if ( followed ) await follow( false );
			try {
				await run( 'removeMember', { conversation: id, member: viewer } );
			} catch ( error ) {
				if ( followed ) await follow( true ).catch( () => {} );
				throw error;
			}
			const ids = new Set( [ id ] );
			await beforeCleanup( ids );
			const scope = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ];
			const list = [ ...scope, 'list' ];
			await Promise.all( [
				client.cancelQueries( { queryKey: key, exact: true } ),
				client.cancelQueries( { queryKey: list } ),
			] );
			client.setQueryData< SiteChannels | null >(
				key,
				( data ) =>
					data && {
						channels: data.channels.map( ( row ) =>
							row.id === channelId
								? { ...row, threads: row.threads.filter( ( thread ) => thread.id !== id ) }
								: row
						),
						addedThreads: data.addedThreads.filter( ( row ) => row.id !== id ),
					}
			);
			client.setQueriesData< SiteConversationSummary[] >(
				{ queryKey: list },
				( rows ) => rows?.filter( ( row ) => row.id !== id )
			);
			client.removeQueries( { queryKey: threadPagesKey( site.id, channelId ), exact: true } );
			forgetConversations( client, site.id, ids );
		},
	} );
}

export function useRenameThread( site: SiteDetails, id: string, channelId: string ) {
	const client = useQueryClient();
	const run = useChannelAction();
	return async ( title: string ) => {
		const saved = ( await run( site, 'renameThread', {
			conversation: id,
			title,
		} ) ) as SiteConversationSummary;
		const rename = < T extends SiteConversationSummary >( row: T ): T =>
			row.id === id ? { ...row, title: saved.title } : row;
		const key = channelsKey( site.id );
		const pages = threadPagesKey( site.id, channelId );
		const scope = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ];
		const list = { queryKey: [ ...scope, 'list' ] };
		const conversation = conversationKey( site.id, id );
		const parentId =
			client.getQueryData< SiteConversation >( conversation )?.origin?.conversationId ??
			client
				.getQueryData< SiteChannels | null >( key )
				?.channels.find( ( row ) => row.id === channelId )?.mainConversationId;
		const conversations: QueryFilters = {
			queryKey: [ ...scope, 'conversation' ],
			predicate: ( { queryKey, state } ) =>
				queryKey[ 3 ] === id ||
				queryKey[ 3 ] === parentId ||
				!! ( state.data as SiteConversation | undefined )?.messages.some(
					( row ) => row.thread?.id === id
				),
		};
		await Promise.all( [
			client.cancelQueries( { queryKey: key, exact: true } ),
			client.cancelQueries( list ),
			client.cancelQueries( { queryKey: pages, exact: true } ),
			client.cancelQueries( conversations ),
		] );
		client.setQueryData< SiteChannels | null >(
			key,
			( data ) =>
				data && {
					...data,
					channels: data.channels.map( ( row ) => ( {
						...row,
						threads: row.threads.map( rename ),
					} ) ),
					addedThreads: data.addedThreads.map( rename ),
				}
		);
		client.setQueriesData< ListedConversation[] >( list, ( rows ) => rows?.map( rename ) );
		client.setQueryData< InfiniteData< SiteChannelThreadsPage > >(
			pages,
			( data ) =>
				data && {
					...data,
					pages: data.pages.map( ( page ) => ( { ...page, threads: page.threads.map( rename ) } ) ),
				}
		);
		client.setQueriesData< SiteConversation >(
			conversations,
			( data ) =>
				data && {
					...rename( data ),
					messages: data.messages.map( ( row ) =>
						row.thread?.id === id ? { ...row, thread: rename( row.thread ) } : row
					),
				}
		);
	};
}

export function useSaveChannel() {
	const client = useQueryClient();
	const run = useChannelAction();
	return async (
		site: SiteDetails,
		changes: Partial< SiteChannelSettings >,
		channelId?: string
	) => {
		const { botReplies, siteUrl, ...fields } = changes;
		const saved = ( await run( site, channelId ? 'updateChannel' : 'createChannel', {
			...( channelId && { channel: channelId } ),
			...fields,
			...( botReplies !== undefined && { threads: botReplies ?? 'null' } ),
			...( ( siteUrl != null || ( channelId && siteUrl === null ) ) && {
				site_url: siteUrl ?? 'null',
			} ),
		} ) ) as Omit< SiteChannel, 'threads' >;
		const key = channelsKey( site.id );
		await client.cancelQueries( { queryKey: key, exact: true } );
		client.setQueryData< SiteChannels | null >( key, ( data ) => {
			const { channels, addedThreads } = data ?? { channels: [], addedThreads: [] };
			return {
				addedThreads,
				channels: channels.some( ( row ) => row.id === saved.id )
					? channels.map( ( row ) => ( row.id === saved.id ? { ...row, ...saved } : row ) )
					: [ { ...saved, threads: [] }, ...channels ],
			};
		} );
		return { ...saved, threads: [] };
	};
}

export function useSiteBotReplyDefault( site: SiteDetails | undefined, channel?: SiteChannel ) {
	const options = useSiteChannelOptions( false );
	const { data } = useQuery( options( site ) );
	const channels = data?.channels;
	const current = channels?.find( ( row ) => row.id === channel?.id ) ?? channel;
	if ( current?.botReplies === null && current.effectiveBotReplies ) {
		return current.effectiveBotReplies;
	}
	const parent = current?.parentId
		? channels?.find( ( row ) => row.id === current.parentId )
		: undefined;
	// The API exposes the effective setting on channels, not the site's option on its own.
	return (
		parent?.botReplies ??
		channels?.find(
			( row ) => ! row.parentId && row.botReplies === null && row.effectiveBotReplies != null
		)?.effectiveBotReplies
	);
}

export function useStartChannelThread() {
	const client = useQueryClient();
	const run = useChannelAction();
	return async (
		site: SiteDetails,
		channel: SiteChannel,
		conversation: string,
		message: string,
		knownThreadId?: string
	) => {
		const parentKey = conversationKey( site.id, conversation );
		const existing = client
			.getQueryData< SiteConversation >( parentKey )
			?.messages.find( ( row ) => row.id === message )?.thread;
		if ( existing ) return existing.id;
		if ( knownThreadId ) return knownThreadId;
		// The site atomically returns or creates the thread for this source message.
		const thread = ( await run( site, 'startChannelThread', {
			conversation,
			message,
		} ) ) as NonNullable< SiteConversation[ 'messages' ][ number ][ 'thread' ] >;
		const key = channelsKey( site.id );
		const pages = threadPagesKey( site.id, channel.id );
		await Promise.all(
			[ key, parentKey, pages ].map( ( queryKey ) =>
				client.cancelQueries( { queryKey, exact: true } )
			)
		);
		client.setQueryData< SiteChannels | null >(
			key,
			( data ) =>
				data && {
					...data,
					channels: data.channels.map( ( row ) =>
						row.id === channel.id
							? {
									...row,
									threads: [ thread, ...row.threads.filter( ( item ) => item.id !== thread.id ) ],
							  }
							: row
					),
				}
		);
		client.setQueryData< SiteConversation >(
			parentKey,
			( current ) =>
				current && {
					...current,
					messages: current.messages.map( ( row ) =>
						row.id === message ? { ...row, thread } : row
					),
				}
		);
		void client.invalidateQueries( { queryKey: pages, exact: true } );
		return thread.id;
	};
}

const listRefresh =
	( enabled: boolean ) =>
	( { state }: { state: { status: string } } ) =>
		! enabled ? false : state.status === 'error' ? LIST_REFRESH_AFTER_ERROR_MS : LIST_REFRESH_MS;

export function useSiteBotChats(
	sites: SiteDetails[],
	showing: boolean,
	sessions?: AiSessionSummary[],
	notifyReplies?: ( site: SiteDetails, conversations: ListedConversation[] ) => void
): Map< string, { conversations: SiteConversationSummary[]; retry?: () => void } > {
	const connector = useConnector();
	const client = useQueryClient();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const results = useQueries( {
		queries: sites.map( ( site ) => {
			const agents = siteAgents( site, multiplayer );
			const queryKey = conversationListKey( site.id, agents?.agentIds );
			const watching = !! agents && ( showing || !! notifyReplies );
			return queryOptions( {
				queryKey,
				queryFn: async () => {
					const { provider, id, agentIds } = agents!;
					const results = await Promise.allSettled(
						agentIds.map( async ( agentId ) =>
							( await connector.listSiteConversations( provider, id, agentId ) ).map(
								( conversation ): ListedConversation => ( { ...conversation, agentId } )
							)
						)
					);
					if ( ! results.some( ( result ) => result.status === 'fulfilled' ) ) {
						throw results.find( ( result ) => result.status === 'rejected' )?.reason;
					}
					const shown = client.getQueryData< ListedConversation[] >( queryKey ) ?? [];
					const conversations = results
						// A bot whose chats can't load now keeps the ones it had.
						.flatMap( ( result, index ) =>
							result.status === 'fulfilled'
								? result.value
								: shown.filter( ( { agentId } ) => agentId === agentIds[ index ] )
						)
						.sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) );
					if ( baseline.get( site.id ) === undefined ) {
						baseline.set( site.id, conversations[ 0 ]?.updatedAt ?? '' );
					}
					notifyReplies?.(
						site,
						results.flatMap( ( result ) => ( result.status === 'fulfilled' ? result.value : [] ) )
					);
					return conversations;
				},
				enabled: watching && ( !! sessions || !! notifyReplies ),
				refetchInterval: listRefresh( watching ),
				refetchIntervalInBackground: !! notifyReplies,
				retry: false,
				meta: { persist: false },
			} );
		} ),
	} );
	const studioIds = new Set( sessions?.map( ( session ) => session.id ) );
	return new Map(
		results.map( ( result, index ) => {
			// Several agents can list the same conversation.
			const listed = new Set( studioIds );
			const conversations = ( result.data ?? [] ).filter( ( { id } ) => {
				if ( listed.has( id ) ) return false;
				listed.add( id );
				return true;
			} );
			return [ sites[ index ].id, { conversations, retry: retryFirstLoad( result ) } ];
		} )
	);
}

const conversationAgentsKey = ( siteId: string | undefined ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'agents',
];

function refreshSiteBots( client: QueryClient, { id, liveRemote }: SiteDetails ) {
	void client.invalidateQueries( { queryKey: conversationAgentsKey( id ) } );
	void client.invalidateQueries( { queryKey: accountSitesQueryKey( liveRemote!.provider ) } );
	for ( const scope of [ 'members', 'organizationMembers', 'automations' ] ) {
		void client.invalidateQueries( { queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, id, scope ] } );
	}
}

type NewSiteBot = { site: SiteDetails; name: string; job: string };

/** Creates a bot in a live site's own WordPress. */
export function useCreateSiteBot( {
	onSuccess,
	onError,
}: {
	onSuccess?: ( bot: NewSiteBot ) => void;
	onError?: ( error: Error ) => void;
} = {} ) {
	const connector = useConnector();
	const client = useQueryClient();
	return useMutation( {
		mutationFn: async ( { site, name, job }: NewSiteBot ) => {
			const remote = site.liveRemote!;
			await connector.runSitesAction( remote.provider, 'createBot', {
				site: String( remote.site.id ),
				name,
				job,
			} );
		},
		onError,
		onSuccess: ( _, bot ) => {
			refreshSiteBots( client, bot.site );
			onSuccess?.( bot );
		},
	} );
}

export function useEditSiteBot(
	{ id, liveRemote }: SiteDetails,
	agent: string,
	onError: ( error: Error ) => void
) {
	const connector = useConnector();
	const client = useQueryClient();
	const run = ( action: 'readBot' | 'updateBot', input: Record< string, string > = {} ) =>
		connector.runSitesAction( liveRemote!.provider, action, {
			site: String( liveRemote!.site.id ),
			agent,
			...input,
		} );
	const details = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, id, 'bot', agent ],
		queryFn: async () => ( await run( 'readBot' ) ) as SiteBotDetails,
		gcTime: 0,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
		meta: { persist: false },
	} );
	const save = useMutation( {
		mutationFn: ( changes: SiteBotChanges ) =>
			run( 'updateBot', { changes: JSON.stringify( changes ) } ),
		onError,
		onSuccess: () => {
			void client.invalidateQueries( { queryKey: conversationAgentsKey( id ) } );
		},
	} );
	return { details, save };
}

export function useDeleteSiteBot(
	site: SiteDetails,
	agent: string,
	onError: ( error: Error ) => void
) {
	const connector = useConnector();
	const client = useQueryClient();
	const remote = site.liveRemote!;
	return useMutation( {
		mutationFn: async () =>
			( await connector.runSitesAction( remote.provider, 'deleteBot', {
				site: String( remote.site.id ),
				agent,
			} ) ) as { success: true; message?: string },
		onError,
		onSuccess: () => refreshSiteBots( client, site ),
	} );
}

function useConversationAgentsOptions( site: SiteDetails | undefined ) {
	const connector = useConnector();
	const agents = useAgents( site );
	return queryOptions( {
		queryKey: conversationAgentsKey( site?.id ),
		queryFn: () => connector.listConversationAgents( agents!.provider, agents!.id ),
		enabled: !! agents,
		staleTime: LIST_REFRESH_AFTER_ERROR_MS,
		retry: false,
		meta: { persist: false },
	} );
}

// The agents that can take part in the site's conversations. A site that doesn't list them has the
// ones Studio already knows.
export function useConversationAgents( site: SiteDetails | undefined ) {
	const { data } = useQuery( useConversationAgentsOptions( site ) );
	return site?.agents?.length ? data ?? site.agents : site?.agents;
}

// Asks the site which of these agents are gone, as one can be deleted while a chat is open.
export function useFindMissingAgents( site: SiteDetails | undefined ) {
	const client = useQueryClient();
	const options = useConversationAgentsOptions( site );
	return async ( ids: string[] ) => {
		if ( ! ids.length || ! options.enabled ) return [];
		const agents = await client.fetchQuery( { ...options, staleTime: 0 } ).catch( () => null );
		return agents ? ids.filter( ( id ) => ! agents.some( ( agent ) => agent.id === id ) ) : [];
	};
}

// The site doesn't let the person read the conversation.
export class NoAccessError extends Error {}

const signedInAccount = ( client: QueryClient ) =>
	client.getQueryData< { id: number } | null >( AUTH_USER_QUERY_KEY )?.id ?? null;

function siteConversationOptions(
	connector: Connector,
	client: QueryClient,
	site: SiteDetails | undefined,
	conversationId: string,
	multiplayer: boolean | undefined
) {
	const agents = siteAgents( site, multiplayer, true );
	return queryOptions( {
		queryKey: conversationKey( site?.id, conversationId ),
		// Channels can be read directly; other conversations are read through a bot.
		queryFn: async () => {
			const { provider, id, agentIds } = agents!;
			const listing = client.getQueryData< SiteChannels | null >( channelsKey( site?.id ) );
			const channels = listing?.channels;
			const current = client.getQueryData<
				SiteConversation & { agentId?: string; fromChannel?: boolean }
			>( conversationKey( site?.id, conversationId ) );
			const listed = client
				.getQueryData< ListedConversation[] >( conversationListKey( site?.id, agentIds ) )
				?.find( ( row ) => row.id === conversationId );
			const native = channels?.some(
				( channel ) =>
					channel.id === ( current?.channelId ?? listed?.channelId ) ||
					channel.mainConversationId === conversationId ||
					channel.threads.some( ( thread ) => thread.id === conversationId )
			);
			const readChannel = async ( agentId?: string ) => {
				const conversation = ( await connector.runSitesAction(
					provider,
					'readChannelConversation',
					{
						site: String( id ),
						conversation: conversationId,
					}
				) ) as SiteConversation | null;
				if ( ! conversation ) throw new NoAccessError();
				return {
					...withEarlierMessages(
						conversation,
						client.getQueryData( conversationKey( site?.id, conversationId ) )
					),
					agentId,
					fromChannel: true,
				};
			};
			// Messages the person may no longer read don't stay behind the error.
			const fail = ( error: unknown ): never => {
				if ( error instanceof NoAccessError && current ) {
					client
						.getQueryCache()
						.find( { queryKey: conversationKey( site?.id, conversationId ) } )
						?.setState( { data: undefined, dataUpdatedAt: 0 } );
				}
				throw error;
			};
			if ( ! agentIds.length ) return readChannel().catch( fail );
			const hint = listed?.agentId ?? current?.agentId;
			const preferredBot = hint && agentIds.includes( hint ) ? hint : undefined;
			const fromThreadPage = () =>
				channels?.some(
					( channel ) =>
						client
							.getQueryData< { pages: SiteChannelThreadsPage[] } >(
								threadPagesKey( site!.id, channel.id )
							)
							?.pages.some( ( page ) =>
								page.threads.some( ( thread ) => thread.id === conversationId )
							)
				);
			const fromMessage = () =>
				client
					.getQueriesData< SiteConversation >( {
						queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id, 'conversation' ],
					} )
					.some(
						( [ , conversation ] ) =>
							conversation?.messages.some( ( message ) => message.thread?.id === conversationId )
					);
			const direct =
				native ||
				listing?.addedThreads.some( ( thread ) => thread.id === conversationId ) ||
				( listing !== null && current?.channelId ) ||
				current?.fromChannel ||
				( ! preferredBot && ( fromThreadPage() || fromMessage() ) );
			// The site also refuses to read a bot's own chat this way, which says nothing about access.
			const botOnly = current ? ! current.fromChannel : !! listed && ! direct;
			let lastError: unknown;
			let refusal: NoAccessError | undefined;
			if ( direct ) {
				try {
					return await readChannel( preferredBot ?? agentIds[ 0 ] );
				} catch ( error ) {
					lastError = error;
					if ( error instanceof NoAccessError && ! botOnly ) refusal = error;
				}
			}
			const bots = preferredBot
				? [ preferredBot, ...agentIds.filter( ( agentId ) => agentId !== preferredBot ) ]
				: agentIds;
			for ( const agentId of bots ) {
				try {
					const conversation = await connector.getSiteConversation(
						provider,
						id,
						agentId,
						conversationId
					);
					return { ...conversation, agentId };
				} catch ( error ) {
					lastError = error;
				}
			}
			// A direct link can open before channel discovery, or to a thread not followed yet.
			if ( ! direct && listing !== null )
				return readChannel( agentIds[ 0 ] ).catch( ( error ) =>
					fail( error instanceof NoAccessError && ! botOnly ? error : lastError )
				);
			return fail( refusal ?? lastError );
		},
		enabled: !! agents && !! conversationId,
		gcTime: Infinity,
		retry: false,
		meta: { persist: false },
	} );
}

type ConversationOptions = ReturnType< typeof siteConversationOptions >;

function preloadConversation( client: QueryClient, options: ConversationOptions ) {
	// Once a transcript is cached, opening it can refresh it without blocking the view.
	if ( options.enabled && ! client.getQueryState( options.queryKey )?.data ) {
		return client.prefetchQuery( options );
	}
}

const listPreloads = new WeakMap< QueryClient, Promise< void > >();

// Loads the most recent of the conversations that show, of all sites together. `native` ones come
// from the site's channels, the others from its bots.
export function usePreloadRecentConversations(
	listed: { site: SiteDetails; id: string; updatedAt?: string; native: boolean }[]
) {
	const connector = useConnector();
	const client = useQueryClient();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const top = [ ...listed ]
		.sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) )
		.slice( 0, LIST_PRELOAD_LIMIT );
	const key = JSON.stringify( top.map( ( { site, id } ) => [ site.id, id ] ) );
	const preload = useEffectEvent( ( cancelled: () => boolean ) => {
		const batch = top.map( ( { site, id, native } ) => {
			const options = siteConversationOptions( connector, client, site, id, multiplayer );
			// Sign-out removes the lists along with the transcripts; don't restart queued reads.
			const list = client.getQueryCache().find( {
				queryKey: native
					? channelsKey( site.id )
					: conversationListKey( site.id, site.agents?.map( ( bot ) => bot.id ) ),
			} );
			return { options, list };
		} );
		// Several site lists can finish together. Keep their automatic reads serial.
		const work = ( listPreloads.get( client ) ?? Promise.resolve() ).then( async () => {
			for ( const { options, list } of batch ) {
				if ( cancelled() ) break;
				if ( ! list || client.getQueryCache().get( list.queryHash ) !== list ) continue;
				await preloadConversation( client, options );
			}
		} );
		listPreloads.set( client, work );
	} );
	useEffect( () => {
		if ( key === '[]' ) return;
		let cancelled = false;
		const timer = setTimeout( () => preload( () => cancelled ), LIST_PRELOAD_DELAY_MS );
		return () => {
			clearTimeout( timer );
			cancelled = true;
		};
	}, [ key ] );
}

export function useSiteConversationIntent( siteId: string, id: string | null, active: boolean ) {
	const connector = useConnector();
	const client = useQueryClient();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const { data: sites } = useLiveSites();
	const site = sites.find( ( row ) => row.id === siteId );
	const timer = useRef< ReturnType< typeof setTimeout > >( undefined );
	const cancel = () => clearTimeout( timer.current );
	useEffect( () => cancel, [ client, site, id, active, multiplayer ] );
	const start = () => {
		cancel();
		if ( active || ! id || ! multiplayer || ! site ) return;
		const cache = client.getQueryCache();
		const lists = [
			cache.find( { queryKey: channelsKey( siteId ) } ),
			cache.find( {
				queryKey: conversationListKey( siteId, site.agents?.map( ( bot ) => bot.id ) ),
			} ),
		];
		timer.current = setTimeout( () => {
			if ( ! lists.some( ( list ) => list && cache.get( list.queryHash ) === list ) ) return;
			void preloadConversation(
				client,
				siteConversationOptions( connector, client, site, id, multiplayer )
			);
		}, INTENT_DELAY_MS );
	};
	return { onPointerEnter: start, onPointerLeave: cancel, onFocus: start, onBlur: cancel };
}

// A newly preloaded transcript doesn't need an immediate second request on first open.
const openedConversations = new WeakSet< object >();

// An open conversation, followed as messages arrive.
export function useSiteConversation(
	site: SiteDetails | undefined,
	conversationId: string,
	// The preview can cover the chat, so nobody reads it.
	hidden = false
) {
	const connector = useConnector();
	const client = useQueryClient();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const options = siteConversationOptions( connector, client, site, conversationId, multiplayer );
	const query = useQuery( {
		...options,
		staleTime: ( query ) => ( openedConversations.has( query ) ? 0 : CONVERSATION_REFRESH_MS ),
		// After an error, only keep trying behind messages that already show.
		refetchInterval: ( { state } ) => {
			if ( state.status !== 'error' ) return CONVERSATION_REFRESH_MS;
			return state.data ? LIST_REFRESH_MS : false;
		},
	} );
	const siteId = site?.id;
	const { data } = query;
	useEffect( () => {
		if ( ! options.enabled || ! siteId || ! data ) return;
		const cached = client
			.getQueryCache()
			.find( { queryKey: conversationKey( siteId, conversationId ) } );
		if ( cached ) openedConversations.add( cached );
		if ( hidden ) return;
		const read = () => markSeen( siteId, conversationId, data.updatedAt ?? '' );
		if ( document.hasFocus() ) read();
		window.addEventListener( 'focus', read );
		return () => window.removeEventListener( 'focus', read );
	}, [ client, options.enabled, siteId, conversationId, data, hidden ] );
	return query;
}

// Keeps the messages that already show when the site's latest ones start further on.
function withEarlierMessages(
	latest: SiteConversation,
	shown: SiteConversation | undefined
): SiteConversation {
	const start = shown?.messages.findIndex( ( { id } ) => id === latest.messages[ 0 ]?.id ) ?? -1;
	if ( ! shown || start < 0 || shown.viewer !== latest.viewer ) return latest;
	return {
		...latest,
		earlier: shown.earlier,
		messages: [ ...shown.messages.slice( 0, start ), ...latest.messages ],
	};
}

// Adds the messages before the ones that show. Calls `beforeAdding` just before they appear.
export function useLoadEarlierMessages( site: SiteDetails, conversationId: string ) {
	const run = useChannelAction();
	const client = useQueryClient();
	return async ( before: number, beforeAdding: () => void ) => {
		const page = ( await run( site, 'readChannelConversation', {
			conversation: conversationId,
			before: String( before ),
		} ) ) as SiteConversation;
		const key = conversationKey( site.id, conversationId );
		// The latest ones may have been replaced meanwhile.
		if ( client.getQueryData< SiteConversation >( key )?.earlier !== before ) return;
		beforeAdding();
		client.setQueryData< SiteConversation >(
			key,
			( data ) =>
				data && {
					...data,
					earlier: page.earlier,
					messages: [ ...page.messages, ...data.messages ],
				},
			{ updatedAt: client.getQueryState( key )?.dataUpdatedAt }
		);
	};
}

export interface SendingMessage extends SiteConversationMessage {
	id: string;
	// Whether the conversation has it, so only the answers are still to come.
	arrived: boolean;
}

async function postSiteMessage(
	connector: Connector,
	remote: NonNullable< SiteDetails[ 'liveRemote' ] >,
	conversation: string,
	message: SiteConversationMessage,
	agentId?: string
) {
	const { provider, site } = remote;
	if ( agentId ) {
		await connector.sendSiteConversationMessage(
			provider,
			site.id,
			agentId,
			conversation,
			message
		);
	} else {
		const result = await connector.runSitesAction( provider, 'postChannelMessage', {
			site: String( site.id ),
			conversation,
			text: message.text,
			mentions: JSON.stringify( message.mentions ),
			...( message.files?.length && { files: JSON.stringify( message.files ) } ),
		} );
		if (
			result &&
			typeof result === 'object' &&
			'responders' in result &&
			Array.isArray( result.responders )
		) {
			return result.responders as string[];
		}
	}
}

const uploadedFiles = new WeakMap<
	ComposerAttachment,
	{ scope: string; file: SiteConversationFile }
>();

// Sends messages to an open conversation, and tracks the ones the site hasn't finished answering.
export function useSendToSiteConversation(
	site: SiteDetails | undefined,
	{ data, refetch }: ReturnType< typeof useSiteConversation >
) {
	const connector = useConnector();
	const client = useQueryClient();
	const remote = site?.liveRemote;
	const account = signedInAccount( client );
	const [ sending, setSending ] = useState<
		{ id: string; message: SiteConversationMessage; known: Set< string >; onArrived?: () => void }[]
	>( [] );
	const isSending = sending.length > 0;
	useEffect( () => {
		if ( ! isSending ) return;
		const timer = setInterval( () => void refetch(), SENDING_REFRESH_MS );
		return () => clearInterval( timer );
	}, [ isSending, refetch ] );
	useEffect( () => {
		for ( const { message, known, onArrived } of sending ) {
			if ( findSent( data, message, known ) ) onArrived?.();
		}
	}, [ data, sending ] );

	return {
		sending: sending.map(
			( { id, message, known } ): SendingMessage => ( {
				id,
				...message,
				arrived: !! findSent( data, message, known ),
			} )
		),
		async uploadFiles(
			attachments: ComposerAttachment[],
			agentId = data?.agentId
		): Promise< SiteConversationFile[] > {
			if ( ! remote || ! data ) throw new Error( __( 'This chat is no longer available.' ) );
			if ( attachments.length > SITE_CHAT_MAX_FILES )
				throw new Error( __( 'You can attach up to 8 files per message.' ) );
			if ( attachments.some( ( item ) => item.size > SITE_CHAT_MAX_FILE_BYTES ) )
				throw new Error( __( 'Files must be 8 MB or smaller.' ) );
			const files = [];
			const scope = JSON.stringify( [ account, remote.provider, remote.site.id ] );
			for ( const item of attachments ) {
				if ( account !== signedInAccount( client ) )
					throw new Error( __( 'This chat is no longer available.' ) );
				const cached = uploadedFiles.get( item );
				let uploaded = cached?.scope === scope ? cached.file : undefined;
				if ( ! uploaded ) {
					if ( item.kind !== 'file' || ! item.siteDataBase64 )
						throw new Error( __( 'This file could not be read.' ) );
					uploaded = ( await connector.runSitesAction( remote.provider, 'uploadConversationFile', {
						site: String( remote.site.id ),
						...( agentId && { agentId } ),
						filename: item.name,
						data: item.siteDataBase64,
					} ) ) as SiteConversationFile;
					uploadedFiles.set( item, { scope, file: uploaded } );
				}
				files.push( uploaded );
			}
			if ( account !== signedInAccount( client ) )
				throw new Error( __( 'This chat is no longer available.' ) );
			return files;
		},
		// Resolves once the thread has the reply, as a bot can take minutes to answer it.
		// `onUnanswered` is told when the answer fails after that.
		async sendThreadReply(
			threadId: string,
			message: SiteConversationMessage,
			onUnanswered: ( cause: unknown ) => void,
			onRouted?: (
				responders: string[] | undefined,
				history: SiteConversation[ 'messages' ]
			) => void,
			postDirectly = false
		) {
			if ( ! remote || ! data ) throw new Error( 'Missing channel conversation' );
			const { provider } = remote;
			const read = async () => {
				const thread = ( await connector.runSitesAction( provider, 'readChannelConversation', {
					site: String( remote.site.id ),
					conversation: threadId,
				} ) ) as SiteConversation | null;
				if ( ! thread ) throw new Error( __( 'You don’t have access to this conversation.' ) );
				return thread;
			};
			const refresh = () => {
				void refetch();
				void client.invalidateQueries( { queryKey: channelsKey( site.id ), exact: true } );
				void client.invalidateQueries( {
					queryKey: conversationKey( site.id, threadId ),
					exact: true,
				} );
				if ( data.channelId ) {
					void client.invalidateQueries( { queryKey: threadPagesKey( site.id, data.channelId ) } );
				}
			};
			const before = await read();
			const known = new Set( before.messages.map( ( { id } ) => id ) );
			let settled = false;
			const posting = postSiteMessage(
				connector,
				remote,
				threadId,
				message,
				postDirectly ? undefined : data.agentId
			)
				.then( ( responders ) => {
					onRouted?.( responders, [
						...( before.origin ? [ before.origin.message ] : [] ),
						...before.messages,
					] );
				} )
				.finally( () => ( settled = true ) );
			posting.catch( () => undefined );
			const checkArrived = async () => {
				const thread = await read();
				const own = findSent( thread, message, known );
				// What came after the reply is still unread.
				if ( own && own === thread.messages.filter( ( row ) => ! row.step ).at( -1 ) )
					markSeen( site.id, threadId, thread.updatedAt ?? '' );
				return !! own;
			};
			const arrived = () => checkArrived().catch( () => false );
			while ( ! settled ) {
				await Promise.race( [
					posting.catch( () => undefined ),
					new Promise( ( resolve ) => setTimeout( resolve, SENDING_REFRESH_MS ) ),
				] );
				if ( ! settled && ( await arrived() ) ) break;
			}
			if ( settled ) {
				try {
					await posting;
					await arrived();
				} catch ( cause ) {
					if ( ! ( await arrived() ) ) {
						throw new SendError( cause, false, async () => {
							const late = await checkArrived();
							if ( late ) refresh();
							return late;
						} );
					}
					onUnanswered( cause );
				}
			} else {
				void posting.catch( onUnanswered ).finally( refresh );
			}
			refresh();
		},
		async answer( agentId: string, message: SiteConversationMessage ) {
			if ( ! remote || ! data ) throw new Error( __( 'This chat is no longer available.' ) );
			try {
				await postSiteMessage( connector, remote, data.id, message, agentId );
			} finally {
				await refetch();
			}
		},
		// Resolves when the answers are done, and calls `onArrived` as soon as the conversation has the
		// message. Rejects with whether the conversation has it anyway.
		async send(
			id: string,
			message: SiteConversationMessage,
			onArrived?: () => void,
			postDirectly = false
		) {
			if ( ! remote || ! data ) return;
			const known = new Set( data.messages.map( ( { id } ) => id ) );
			setSending( ( current ) => [ ...current, { id, message, known, onArrived } ] );
			try {
				const responders = await postSiteMessage(
					connector,
					remote,
					data.id,
					message,
					postDirectly ? undefined : data.agentId
				);
				await refetch();
				// Posting in a thread joins it.
				void client.invalidateQueries( { queryKey: channelsKey( site.id ), exact: true } );
				return responders;
			} catch ( cause ) {
				const { data: latest } = await refetch();
				throw new SendError( cause, !! findSent( latest, message, known ), async () => {
					const { data: now } = await refetch( { throwOnError: true } );
					return !! findSent( now, message, known );
				} );
			} finally {
				setSending( ( current ) => current.filter( ( item ) => item.id !== id ) );
			}
		},
	};
}

export class SendError extends Error {
	constructor(
		cause: unknown,
		readonly arrived: boolean,
		// Asks the site again, before the message is sent a second time.
		readonly checkArrived: () => Promise< boolean >
	) {
		super( getErrorMessage( cause ) );
	}
}

const findSent = (
	conversation: SiteConversation | undefined,
	{ text, files }: SiteConversationMessage,
	known: Set< string >
) =>
	// Only after the messages that were there, as earlier ones can load meanwhile.
	conversation?.messages
		.slice( conversation.messages.map( ( { id } ) => known.has( id ) ).lastIndexOf( true ) + 1 )
		.find(
			( { role, text: sent, authorId, files: historyFiles } ) =>
				role === 'user' &&
				sent.trim() === text.trim() &&
				( ! files?.length ||
					( historyFiles?.length
						? files.every( ( file ) => historyFiles.some( ( item ) => item.url === file.url ) )
						: !! text.trim() ) ) &&
				// Someone else can write the same thing in a channel.
				( ! authorId || ! conversation.viewer || conversation.viewer === `user:${ authorId }` )
		);

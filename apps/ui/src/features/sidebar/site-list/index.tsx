import {
	createThumbnailPreviewHandle,
	PreviewFrame,
	SidebarGroupHeader,
	SidebarGroupLabel,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuActions,
	SidebarMenuRow,
	SidebarMenuLabel,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	Spinner,
	ThumbnailPreviewCard,
	ThumbnailTooltipImage,
} from '@studio/ds';
import { useMediaQuery } from '@studio/ds/hooks';
import {
	CollapseAllIcon,
	HashIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	PlusIcon,
	SearchIcon,
	SiteGlobeIcon,
	SquarePenIcon,
} from '@studio/ds/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { getProvider } from '@studio/providers';
import { getEnvironmentLabel, getSiteType, siteAddress } from '@/data/site-environment';
import { __, _x, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	cloneElement,
	useContext,
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	createRef,
	useRef,
	useState,
	type ComponentProps,
	type ReactElement,
	type ReactNode,
} from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { isLiveSiteId, useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import { useSessions } from '@/data/queries/use-sessions';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import {
	useChangeOrganizationChannel,
	useNewOrganizationThread,
	useOrganizationChannels,
} from '@/data/queries/use-organization-channels';
import { useCachedSiteConversation, useSiteChannels } from '@/data/queries/use-site-conversations';
import { useSiteMentions } from '@/data/queries/use-site-mentions';
import { useSidebarOpen } from '@/data/use-sidebar-collapsed';
import { chatPinKey, sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { useSiteThumbnail } from '@/data/queries/use-site-thumbnail';
import { useUpdateSitesSortOrder } from '@/data/queries/use-sites';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import {
	LIVE_SITE_PAGE_SIZE,
	NARROW_WORKSPACE_QUERY,
	PANEL_WIDTHS_RESET_EVENT,
	readLiveSiteCount,
	storeLiveSiteCount,
} from '@/data/resizable-panels';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import {
	canStartSiteChat,
	useOpenNewChat,
	useOpenSite,
	useRevealSiteChat,
} from '@/data/use-open-site';
import { PanelCommandContext } from '@/data/use-panel-command';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useSidebarView, type SiteFilter } from '@/data/use-sidebar-view';
import { getSiteDisplayName } from '@/data/site-display-name';
import { PreviewSiteSummary } from '@/features/site-delivery';
import { ChannelActions, ChannelDialog, getSessionTitle } from '@/features/chats';
import {
	getSiteUrl,
	customGroupId,
	getSiteGroupIds,
	mainSiteGroupId,
	SectionDialog,
	SiteSectionContext,
	saveNewSiteSection,
	useOpenAddSite,
	type SectionEditor,
} from '@/features/sites';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { LiveSiteSection } from './live-site-section';
import { useProvideCollapseAll } from './collapse-all';
import { SiteGroupMenu } from './custom-sections';
import { ChannelRow } from './channel-row';
import { NativeChannelRow } from './native-channel-row';
import { SiteConversationRow } from './site-conversation-row';
import { SidebarSelection } from './selection';
import { OrganizationSwitcher } from './organization-switcher';
import type { SidebarOrganization } from './sidebar-organization';
import {
	createSiteRows,
	getActiveSiteKeys,
	getListedSessions,
	getSidebarCollections,
	groupSiteRows,
	hasSeveralUnfoldedSites,
	type SiteEntry,
	mergeVisibleOrder,
	scopeSidebarCollections,
	type SiteRow,
} from './sidebar-collections';
import { SiteListGroup } from './sidebar-group';
import { SidebarReorderableList } from './sidebar-reorderable-list';
import { MIN_ITEMS_FOR_SEARCH, SiteSearchOrFilter } from './site-filters';
import { SiteSection } from './site-section';
import {
	findNamesakes,
	getSiteRowName,
	sortSidebarSites,
	useOrderedWorkspaceSites,
} from './site-order';
import { PinnedSortMenu } from './sort-menu';
import styles from './style.module.css';
import { useRevealedSites } from './use-revealed-sites';
import type {
	SidebarChatSort,
	SidebarSiteSort,
} from '@studio/common/lib/user-settings/preferences';
import type { SidebarSection } from '@studio/common/lib/user-settings/sidebar-sections';
import type { AiSessionSummary, SiteDetails, UserPreferences } from '@/data/core';
import { ReorderableList, type ReorderableItemProps } from '@/features/sidebar/reorderable-list';

const NO_CHATS: AiSessionSummary[] = [];

function getDropSiteIds( row: HTMLElement ): string[] {
	return row.dataset.placeIds?.split( ',' ) ?? [ row.dataset.reorderId! ];
}

function SiteRowThumbnail( { site }: { site: SiteDetails } ) {
	const remote = site.liveRemote;
	const { data: thumbnail, isPending } = useSiteThumbnail( site.id, { enabled: ! remote } );
	if ( ! remote ) {
		return isPending ? (
			<PreviewFrame className={ styles.siteThumbnailLoading }>
				<Spinner aria-label={ __( 'Loading site preview' ) } />
			</PreviewFrame>
		) : (
			<ThumbnailTooltipImage thumbnail={ thumbnail } label={ __( 'Saved site preview' ) } />
		);
	}

	if ( remote.site.preview ) {
		return <PreviewSiteSummary site={ site } />;
	}

	const provider =
		'isPressable' in remote.site && remote.site.isPressable
			? _x( 'Pressable', 'hosting provider name' )
			: getProvider( remote.provider ).label;
	const hostname = siteAddress( getSiteUrl( site ) );
	const description = sprintf(
		/* translators: 1: site environment, 2: hosting provider. */
		__( '%1$s · %2$s' ),
		getEnvironmentLabel( remote.site ) ?? __( 'Live' ),
		provider
	);
	return (
		<div className={ styles.previewDetails }>
			<div>{ hostname }</div>
			<div className={ styles.previewMeta }>{ description }</div>
		</div>
	);
}

export function SiteList( {
	organization,
	active = true,
	className,
	onSiteOpen,
	reorderable = true,
	sections = false,
}: {
	organization: SidebarOrganization;
	className?: string;
	active?: boolean;
	onSiteOpen?: () => void;
	/** Whether site and chat rows can be reordered. */
	reorderable?: boolean;
	/** The sidebar groups sites, with their chats, and recent chats. */
	sections?: boolean;
} ) {
	const mainGroupId = mainSiteGroupId;
	const [ thumbnailPreview ] = useState( createThumbnailPreviewHandle< string > );
	const openAddSite = useOpenAddSite();
	const openNewChat = useOpenNewChat();
	const openSite = useOpenSite();
	const preview = useSessionPreviewActions();
	const narrow = useMediaQuery( NARROW_WORKSPACE_QUERY );
	const panel = useContext( PanelCommandContext );
	const showingSite = narrow && !! panel?.chatHidden;
	const {
		sidebarSiteReorder: canReorderSectionSites,
		sidebarSiteInsert,
		localMachine,
	} = useConnector().capabilities;
	const queryClient = useQueryClient();
	const {
		customSections: savedSections,
		moveSitesToSection,
		siteOrder,
		groupOrder,
		pins,
		chatOrder,
		pinnedSort,
		siteSort,
		chatSort,
		showRecentChats,
		autoCollapseSites,
		save,
		saveAsync,
		saveForForm,
	} = useSidebarPreferences();
	const { enabled: channels, connections, siteIds } = organization;
	const connector = useConnector();
	const ownChannels =
		sections &&
		channels &&
		localMachine &&
		! siteIds &&
		!! connector.getOrganizationChannels &&
		!! connector.changeOrganizationChannel;
	const { data: localChannels } = useOrganizationChannels( ownChannels );
	const changeChannel = useChangeOrganizationChannel();
	const newThread = useNewOrganizationThread();
	const { data: homeBots } = useOrganizationBots( { enabled: ownChannels } );
	const customSections = siteIds ? undefined : savedSections;
	const { filters, setFilters } = useSidebarView();
	const sectionsById = useMemo(
		() => new Map( customSections?.map( ( section ) => [ section.id, section ] ) ),
		[ customSections ]
	);
	const sectionBySite = useMemo(
		() =>
			new Map(
				customSections?.flatMap( ( section ) =>
					section.siteIds.map( ( id ) => [ id, section.id ] as const )
				)
			),
		[ customSections ]
	);
	const { local, live } = useWorkspaceSiteLists();
	const sitesLoading = local.isLoading || live.isPending;
	const sessionsQuery = useSessions();
	const { data: allSessions, isLoading: sessionsLoading, isError: sessionsError } = sessionsQuery;
	const params = useParams( { strict: false } ) as {
		sessionId?: string;
		siteId?: string;
		conversationId?: string;
	};
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	const [ initialPath ] = useState( pathname );
	const activeSessionId = params.sessionId;
	const localRows = ( ownChannels ? localChannels ?? [] : [] ).map( ( channel ) => ( {
		channel,
		key: `organization/channel/${ channel.id }`,
		threads: ( allSessions ?? [] ).filter(
			( session ) =>
				session.channelId === channel.id && ! session.archived && !! session.firstPrompt
		),
	} ) );
	const threadsBusy = useSessionsBusy(
		localRows.flatMap( ( { threads } ) => threads.map( ( { id } ) => id ) )
	);
	const activeLocalKey = localRows.find(
		( { channel } ) =>
			channel.id ===
			allSessions?.find( ( session ) => session.id === activeSessionId && ! session.archived )
				?.channelId
	)?.key;
	const sessions = useMemo( () => {
		const liveIds = new Set( live.data?.map( ( site ) => site.id ) );
		return getListedSessions( allSessions )?.filter(
			( session ) =>
				! isLiveSiteId( session.ownerSiteId ) || liveIds.has( session.ownerSiteId ?? '' )
		);
	}, [ allSessions, live.data ] );
	const activeSiteId = params.siteId;
	const chatNavigation = useRouterState( {
		select: ( state ) => state.location.state.chatNavigation,
	} );
	const updateSitesSortOrder = useUpdateSitesSortOrder();

	const orderedSites = useOrderedWorkspaceSites( local.data, live.data );
	const hasLiveSites = !! live.data?.length;
	const useWorkspaceOrder = hasLiveSites || !! siteOrder?.length;
	const workspaceRanks = useMemo(
		() => sortSidebarSites( orderedSites, 'manual', siteOrder ).map( ( site ) => site.id ),
		[ orderedSites, siteOrder ]
	);
	const rows = useMemo(
		() => createSiteRows( orderedSites, sessions ),
		[ orderedSites, sessions ]
	);
	const { chat: activeChatSiteKey, context: activeContextSiteKey } = useMemo(
		() =>
			getActiveSiteKeys( createSiteRows( orderedSites, allSessions ), {
				activeSessionId,
				activeSiteId,
				pathname,
			} ),
		[ activeSessionId, activeSiteId, pathname, orderedSites, allSessions ]
	);
	const {
		pinnedItems: savedPins,
		siteRows: unpinnedRows,
		chatsBySite,
		recentChats,
	} = useMemo(
		() =>
			getSidebarCollections( ...scopeSidebarCollections( rows, sessions, siteIds ), {
				pins: sections ? pins : [],
				chatOrder,
				pinnedSort,
				chatSort,
				chatSortForSite: sections
					? ( siteId ) => sectionsById.get( sectionBySite.get( siteId ) ?? '' )?.chatSort
					: undefined,
			} ),
		[
			rows,
			sessions,
			siteIds,
			sections,
			pins,
			chatOrder,
			pinnedSort,
			chatSort,
			sectionsById,
			sectionBySite,
		]
	);
	const channelEntries = new Map< string, SiteEntry >();
	const channelPlaces = new Map< string, SiteRow >();
	if ( channels ) {
		for ( const entry of groupSiteRows(
			scopeSidebarCollections( rows, sessions, siteIds )[ 0 ],
			connections
		) ) {
			// Keep the saved placement even if the channel takes its name from another copy.
			const placement =
				savedPins.find( ( item ) => item.row && entry.places.includes( item.row ) )?.row ??
				entry.places.find( ( row ) => sectionBySite.has( row.site.id ) ) ??
				entry.places[ 0 ];
			channelEntries.set( placement.site.id, entry );
			for ( const place of entry.places ) channelPlaces.set( place.site.id, placement );
		}
	}
	const sidebarOpen = useSidebarOpen();
	const channelSites = [ ...channelEntries.values() ].flatMap( ( entry ) =>
		entry.places.map( ( { site } ) => site ).filter( ( site ) => site.liveRemote )
	);
	const nativeChannels = useSiteChannels( channelSites, sidebarOpen && active );
	const eligibleSites = channelSites.filter( ( site ) => {
		const listing = nativeChannels.get( site.id );
		return listing && ( site.agents?.length || listing.channels.length );
	} );
	const visibleEntries = new Set(
		[ ...channelEntries ].flatMap( ( [ id, { places } ] ) =>
			places.some( ( { site } ) => {
				const listing = nativeChannels.get( site.id );
				return canStartSiteChat( site ) || listing?.channels.length || listing?.addedThreads.length;
			} )
				? [ id ]
				: []
		)
	);
	// Checked while the list is hidden too, so desktop alerts still arrive.
	const mentions = useSiteMentions(
		channelSites.filter( ( { id, agents, hasChannels } ) => {
			const listing = nativeChannels.get( id );
			return listing
				? listing.channels.length || listing.addedThreads.length
				: agents?.length || hasChannels;
		} )
	);
	const newChannelButton = useRef< HTMLButtonElement >( null );
	const localChannelButton = useRef< HTMLButtonElement >( null );
	const [ creatingChannel, setCreatingChannel ] = useState< 'local' | 'live' >();
	const navigate = useNavigate();
	const revealSiteChat = useRevealSiteChat();
	const [ openingChannel, setOpeningChannel ] = useState< string >();
	const openThread = async ( id: string ) => {
		const draft = allSessions?.find(
			( session ) => session.channelId === id && ! session.archived && ! session.firstPrompt
		);
		const sessionId = draft?.id ?? ( await newThread( id ) );
		onSiteOpen?.();
		await navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
	};
	const pinnedItems = channels
		? savedPins.filter( ( item ) => ! item.row || visibleEntries.has( item.row.site.id ) )
		: savedPins;
	const siteRows = channels
		? unpinnedRows.filter( ( row ) => visibleEntries.has( row.site.id ) )
		: unpinnedRows;
	const getPlaceIds = ( row: SiteRow ) =>
		channelEntries.get( row.site.id )?.places.map( ( place ) => place.site.id ) ?? [ row.site.id ];
	const pinnedIsEmpty =
		! siteIds &&
		sections &&
		!! groupOrder &&
		! sitesLoading &&
		! local.isError &&
		! live.isError &&
		!! allSessions &&
		! sessionsError &&
		pinnedItems.length === 0;
	const resetPinnedPosition = useEffectEvent( () => {
		if ( groupOrder && groupOrder.indexOf( 'pinned' ) > 0 ) {
			save( {
				sidebarGroupOrder: [ 'pinned', ...groupOrder.filter( ( id ) => id !== 'pinned' ) ],
			} );
		}
	} );
	useEffect( () => {
		if ( pinnedIsEmpty ) resetPinnedPosition();
	}, [ pinnedIsEmpty ] );
	const activeChatIsPinned = pinnedItems.some(
		( item ) => item.session && item.session.id === activeSessionId
	);
	const activeChatNavigation = activeChatIsPinned ? 'pinned' : chatNavigation;
	const activeChatIsShortcut =
		! channels &&
		( activeChatIsPinned ||
			( activeChatNavigation === 'recent' &&
				showRecentChats &&
				recentChats.some( ( session ) => session.id === activeSessionId ) ) );
	const activeSiteKey = activeChatSiteKey ?? activeContextSiteKey;
	const currentSite = orderedSites.find( ( site ) => site.id === activeSiteKey );
	const listRef = useRef< HTMLDivElement >( null );
	const [ revealChatId, setRevealChatId ] = useState< string >();
	const openSites = useRef< () => void >( null );
	const openCustom = useRef( new Map< string, () => void >() );
	const openPinned = useRef< () => void >( null );
	const { revealed, reveal, collapseAll, fold, toggle } = useRevealedSites(
		activeSiteKey,
		autoCollapseSites,
		pathname === initialPath && ! activeChatIsShortcut
	);

	const restoredScroll = useRef( false );
	useEffect( () => {
		if ( restoredScroll.current || ! currentSite || pathname !== initialPath ) return;
		restoredScroll.current = true;
		listRef.current?.querySelector( '[data-active]' )?.scrollIntoView?.( { block: 'nearest' } );
	}, [ currentSite, initialPath, pathname ] );

	const [ editor, setEditor ] = useState< SectionEditor | null >( null );
	const ungrouped = sections
		? siteRows.filter( ( row ) => ! sectionBySite.has( row.site.id ) )
		: siteRows;
	useEffect( () => {
		if ( ! revealChatId || activeSessionId !== revealChatId || activeChatIsShortcut ) return;
		const frame = requestAnimationFrame( () => {
			const row = listRef.current?.querySelector< HTMLButtonElement >(
				'[data-inset][aria-current="page"]'
			);
			row?.focus( { preventScroll: true } );
			row?.scrollIntoView?.( { block: 'center' } );
			setRevealChatId( undefined );
		} );
		return () => cancelAnimationFrame( frame );
	}, [ activeChatIsShortcut, activeSessionId, revealChatId ] );

	const namesakes = useMemo( () => findNamesakes( orderedSites ), [ orderedSites ] );
	const getRowLabel = ( { site }: SiteRow ) => getSiteRowName( site );
	const getFilter = ( sectionId?: string ) =>
		localMachine && ! siteIds ? filters[ sectionId ?? mainGroupId ] ?? 'all' : 'all';
	const setFilter = ( filter: SiteFilter, sectionId?: string ) => {
		const id = sectionId ?? mainGroupId;
		setFilters( ( current ) => {
			if ( filter !== 'all' ) return { ...current, [ id ]: filter };
			const { [ id ]: _removed, ...remaining } = current;
			return remaining;
		} );
	};
	const siteTypes = useMemo(
		() =>
			new Map( orderedSites.map( ( site ) => [ site.id, getSiteType( site.liveRemote?.site ) ] ) ),
		[ orderedSites ]
	);
	const matchesFilter = ( id: string, sectionId?: string ) => {
		const filter = getFilter( sectionId );
		return filter === 'all' || filter === siteTypes.get( id );
	};
	const reorderChats = useCallback(
		( row: SiteRow, ids: string[] ) =>
			saveAsync(
				{
					sidebarSectionChange: {
						type: 'reorderChats',
						siteId: row.site.id,
						chatIds: row.chats.map( ( chat ) => chat.id ),
						order: ids,
					},
				},
				__( 'Couldn’t save the chat order' )
			),
		[ saveAsync ]
	);
	const openingSite = useRef< SiteDetails >( undefined );
	// Mounting a site's workspace blocks painting, so the unfolded row gets a frame of its own first.
	const openSiteAfterPaint = useCallback(
		( site: SiteDetails ) => {
			openingSite.current = site;
			requestAnimationFrame( () =>
				setTimeout( () => {
					if ( openingSite.current !== site ) return;
					openingSite.current = undefined;
					openSite( site );
				} )
			);
		},
		[ openSite ]
	);
	const selectSite = useCallback(
		( site: SiteDetails ) => {
			if ( narrow ) {
				onSiteOpen?.();
				preview?.setOpen( true, { siteId: site.id } );
				if ( site.id === activeSiteKey ) return;
			} else if ( sections ) {
				toggle( site.id );
				if ( site.id === activeChatSiteKey ) openingSite.current = undefined;
				else openSiteAfterPaint( site );
				return;
			} else {
				onSiteOpen?.();
			}
			openSite( site );
		},
		[
			activeChatSiteKey,
			activeSiteKey,
			narrow,
			onSiteOpen,
			openSite,
			openSiteAfterPaint,
			preview,
			sections,
			toggle,
		]
	);
	const renderSiteRow = ( row: SiteRow, itemProps?: ReorderableItemProps ) => {
		const ownsActiveChat = row.site.id === activeChatSiteKey;
		const isChatActive = ownsActiveChat && ! activeChatIsShortcut && ! showingSite;
		const expanded = sections && revealed.has( row.site.id );
		const sectionProps: ComponentProps< typeof SiteSection > = {
			thumbnailPreview,
			itemProps,
			row,
			hasNamesake: namesakes.has( row.site.id ),
			chats: chatsBySite.get( row.site.id ) ?? NO_CHATS,
			narrow,
			isChatActive,
			isContextActive: row.site.id === activeContextSiteKey || ( showingSite && ownsActiveChat ),
			activeSessionId: isChatActive ? activeSessionId : undefined,
			revealChatId: isChatActive ? revealChatId : undefined,
			expanded,
			loadError: sessionsError,
			reorderable,
			onToggle: sections
				? narrow && expanded
					? () => fold( [ row.site.id ] )
					: toggle
				: undefined,
			onSelectSite: selectSite,
			onReorderChats: reorderChats,
			onSiteOpen,
		};
		return isLiveSiteId( row.site.id ) ? (
			<LiveSiteSection key={ row.site.id } { ...sectionProps } rowLabel={ getRowLabel( row ) } />
		) : (
			<SiteSection key={ row.site.id } { ...sectionProps } />
		);
	};

	const activeConversation = useCachedSiteConversation( activeSiteId, params.conversationId );
	const activeNativeChannel =
		params.conversationId &&
		activeSiteId &&
		nativeChannels
			.get( activeSiteId )
			?.channels.find(
				( channel ) =>
					channel.id === activeConversation?.channelId ||
					channel.mainConversationId === params.conversationId ||
					channel.threads.some( ( thread ) => thread.id === params.conversationId )
			);
	const activeNativeKey = activeNativeChannel
		? `${ activeSiteId }/channel/${ activeNativeChannel.id }`
		: undefined;
	const activeAddedThread =
		!! activeSiteId &&
		nativeChannels
			.get( activeSiteId )
			?.addedThreads.some( ( thread ) => thread.id === params.conversationId );
	const revealNativeChannel = useEffectEvent( ( key: string ) => {
		openSites.current?.();
		reveal( key );
	} );
	useEffect( () => {
		const key = activeNativeKey ?? activeLocalKey;
		if ( key ) revealNativeChannel( key );
	}, [ activeNativeKey, activeLocalKey ] );
	const activeChannel =
		! activeNativeKey && ! activeAddedThread && activeChatSiteKey
			? channelPlaces.get( activeChatSiteKey )?.site.id
			: undefined;
	const historyKey = useRouterState( {
		select: ( state ) => ( activeChannel ? state.location.state.__TSR_key : undefined ),
	} );
	const revealChannel = useEffectEvent( ( siteId: string ) => {
		const sectionId = sectionBySite.get( siteId );
		const group = pins.includes( sitePinKey( siteId ) )
			? openPinned.current
			: sectionId
			? openCustom.current.get( sectionId )
			: openSites.current;
		if ( ! matchesFilter( siteId, sectionId ) ) setFilter( 'all', sectionId );
		group?.();
		reveal( siteId );
	} );
	useEffect( () => {
		if ( activeChannel ) revealChannel( activeChannel );
	}, [ activeChannel, historyKey ] );

	const renderEntry = ( placement: SiteRow, itemProps?: ReorderableItemProps ) => {
		const entry = channelEntries.get( placement.site.id );
		if ( ! entry ) return renderSiteRow( placement, itemProps );
		const placeIds = getPlaceIds( placement );
		const ownsActiveChat = !! activeChatSiteKey && placeIds.includes( activeChatSiteKey );
		const expanded = placeIds.some( ( id ) => revealed.has( id ) );
		const toggleChannel = () => ( expanded ? fold( placeIds ) : reveal( placement.site.id ) );
		return (
			<ChannelRow
				key={ entry.id }
				entry={ entry }
				nativeChannels={ nativeChannels }
				placement={ placement.site }
				reorderIds={ placeIds.filter(
					( id ) => sectionBySite.get( id ) === sectionBySite.get( placement.site.id )
				) }
				itemProps={ itemProps }
				activeSiteId={ activeSiteKey }
				activeSessionId={ ownsActiveChat && ! showingSite ? activeSessionId : undefined }
				activeConversationId={ ownsActiveChat && ! showingSite ? params.conversationId : undefined }
				selected={
					! activeNativeKey &&
					! activeAddedThread &&
					!! activeSiteKey &&
					placeIds.includes( activeSiteKey ) &&
					! showingSite
				}
				expanded={ expanded }
				loadError={ sessionsError }
				onToggle={ toggleChannel }
				onSelect={ () => {
					if ( narrow ) selectSite( entry.primary.site );
					else if ( ownsActiveChat ) toggleChannel();
					else {
						reveal( placement.site.id );
						openSiteAfterPaint( entry.primary.site );
					}
				} }
				onSiteOpen={ onSiteOpen }
			/>
		);
	};

	const [ liveSiteCount, setLiveSiteCount ] = useState( readLiveSiteCount );
	useEffect( () => {
		const reset = () => setLiveSiteCount( LIVE_SITE_PAGE_SIZE );
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
		return () => window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
	}, [] );
	const renderList = ( groupRows: SiteRow[], sectionId?: string, footer?: ReactNode ) => {
		if ( ! groupRows.length ) {
			if ( sitesLoading ) return null;
			const canDrop =
				sections &&
				customSections?.length &&
				reorderable &&
				siteRows.some( ( { site } ) => matchesFilter( site.id, sectionBySite.get( site.id ) ) );
			return (
				<p className={ clsx( styles.empty, styles.siteDropList ) }>
					{ canDrop
						? channels
							? __( 'Drop channels here' )
							: __( 'Drop sites here' )
						: channels
						? __( 'No channels yet' )
						: __( 'No sites yet' ) }
				</p>
			);
		}
		const idsByEntry = new Map(
			groupRows.map( ( row ) => [
				row.site.id,
				getPlaceIds( row ).filter( ( id ) => sectionBySite.get( id ) === sectionId ),
			] )
		);
		const hasGroups = [ ...idsByEntry.values() ].some( ( ids ) => ids.length > 1 );
		if ( ! reorderable ) {
			return (
				<SidebarMenu>
					{ groupRows.map( ( row ) => renderEntry( row ) ) }
					{ footer }
				</SidebarMenu>
			);
		}
		return (
			<SidebarReorderableList
				className={ styles.siteDropList }
				items={ groupRows }
				externalDrop={
					sections && customSections?.length
						? {
								target: ( hit, y ) => {
									const section = hit.closest< HTMLElement >( '[data-site-section]' );
									if (
										! section ||
										! listRef.current?.contains( section ) ||
										section.dataset.siteSection === ( sectionId ?? '' )
									)
										return;
									if ( ! sidebarSiteInsert || hit.closest( `.${ styles.groupHeader }` ) ) {
										return { element: section };
									}

									const list = hit.closest( `.${ styles.siteDropList }` );
									if ( ! list ) return;
									let row = hit.closest< HTMLElement >( '[data-reorder-id]' );
									while ( row && row.parentElement !== list ) {
										row = row.parentElement?.closest( '[data-reorder-id]' ) ?? null;
									}
									if ( ! row ) {
										const rows = Array.from(
											list.querySelectorAll< HTMLElement >( ':scope > [data-reorder-id]' )
										);
										row =
											rows.find( ( row ) => y <= row.getBoundingClientRect().bottom ) ??
											rows.at( -1 ) ??
											null;
									}
									if ( ! row ) return { element: section };
									const { top, height } = row.getBoundingClientRect();
									return { element: row, position: y < top + height / 2 ? 'before' : 'after' };
								},
								commit: async ( siteId, { element, position } ) => {
									const destination =
										element.closest< HTMLElement >( '[data-site-section]' )?.dataset.siteSection ||
										undefined;
									const source = groupRows.find( ( row ) => row.site.id === siteId );
									const siteIds = source ? getPlaceIds( source ) : [ siteId ];
									let saved: boolean;
									if ( position && siteIds.length === idsByEntry.get( siteId )?.length ) {
										const anchors = getDropSiteIds( element );
										const anchorSiteId = position === 'after' ? anchors.at( -1 ) : anchors[ 0 ];
										const list = element.parentElement;
										if ( ! anchorSiteId || ! list ) return false;
										const order = Array.from(
											list.querySelectorAll< HTMLElement >( ':scope > [data-reorder-id]' ),
											getDropSiteIds
										).flat();
										saved = await saveAsync(
											{
												sidebarSectionChange: {
													type: 'reorderSite',
													insertion: { anchorSiteId, position },
													sectionId: destination,
													siteId: siteIds[ 0 ],
													...( siteIds.length > 1 && { siteIds } ),
													...( ( siteIds.length > 1 ||
														list.querySelector( ':scope > [data-place-ids]' ) ) && {
														grouped: true as const,
													} ),
													order: [ ...order, ...siteIds ],
													...( useWorkspaceOrder && {
														workspaceOrder: workspaceRanks,
													} ),
												},
											},
											__( 'Couldn’t save the site order' )
										);
									} else {
										saved = await saveAsync( {
											sidebarSectionChange: {
												type: 'moveSites',
												siteIds,
												sectionId: destination,
											},
										} );
									}
									if ( ! saved ) return false;
									const stored = queryClient.getQueryData< UserPreferences >(
										USER_PREFERENCES_QUERY_KEY
									);
									const savedSections = stored?.sidebarSections;
									if ( ! savedSections ) return false;
									return siteIds.every(
										( id ) =>
											savedSections.find( ( section ) => section.siteIds.includes( id ) )?.id ===
											destination
									);
								},
						  }
						: undefined
				}
				getItemId={ ( row ) => row.site.id }
				getItemLabel={ ( row ) => getRowLabel( channelEntries.get( row.site.id )?.primary ?? row ) }
				renderItem={ renderEntry }
				onReorder={ ( entryIds, movedId ) => {
					const ids = entryIds.flatMap( ( id ) => idsByEntry.get( id )! );
					const movedIds = idsByEntry.get( movedId )!;
					if ( useWorkspaceOrder ) {
						return saveAsync(
							{
								sidebarSectionChange: {
									type: 'reorderSite',
									sectionId,
									siteId: movedIds[ 0 ],
									...( movedIds.length > 1 && { siteIds: movedIds } ),
									...( hasGroups && { grouped: true as const } ),
									order: ids,
									workspaceOrder: workspaceRanks,
								},
							},
							__( 'Couldn’t save the site order' )
						);
					}
					if ( sections && customSections && canReorderSectionSites ) {
						return saveAsync(
							{
								sidebarSectionChange: {
									type: 'reorderSite',
									sectionId,
									siteId: movedId,
									order: ids,
								},
							},
							__( 'Couldn’t save the site order' )
						);
					}
					return updateSitesSortOrder
						.mutateAsync(
							mergeVisibleOrder(
								orderedSites
									.filter( ( site ) => ! isLiveSiteId( site.id ) )
									.map( ( site ) => site.id ),
								ids
							),
							{
								onSuccess: () => save( { sidebarSiteSort: 'manual' } ),
								onError: ( error ) =>
									toast.error( __( 'Couldn’t save the site order' ), {
										description: errorMessage( error ),
									} ),
							}
						)
						.catch( () => false );
				} }
				onDragStart={ ( row ) => fold( getPlaceIds( row ) ) }
			>
				{ footer }
			</SidebarReorderableList>
		);
	};
	const clearFilter = ( sectionId?: string ) => (
		<SidebarMenu>
			<SidebarMenuItem>
				<SidebarMenuButton muted inset onClick={ () => setFilter( 'all', sectionId ) }>
					<SidebarMenuLabel>{ __( 'Clear site filter' ) }</SidebarMenuLabel>
				</SidebarMenuButton>
			</SidebarMenuItem>
		</SidebarMenu>
	);
	const matching = ungrouped.filter( ( row ) => matchesFilter( row.site.id ) );
	const visibleLiveIds = new Set(
		matching
			.filter( ( { site } ) => isLiveSiteId( site.id ) )
			.slice( 0, liveSiteCount )
			.map( ( { site } ) => site.id )
	);
	const visibleSites = matching.filter(
		( { site } ) =>
			channels ||
			! sections ||
			! isLiveSiteId( site.id ) ||
			visibleLiveIds.has( site.id ) ||
			site.id === activeSiteKey
	);
	const nativeRows = channelSites.flatMap( ( site ) =>
		( nativeChannels.get( site.id )?.channels ?? [] ).map( ( channel ) => ( {
			site,
			channel,
			key: `${ site.id }/channel/${ channel.id }`,
		} ) )
	);
	const addedRows = channelSites.flatMap( ( site ) =>
		( nativeChannels.get( site.id )?.addedThreads ?? [] ).map( ( thread ) => ( { site, thread } ) )
	);
	const nativeKeys = [ ...nativeRows, ...localRows ].map( ( { key } ) => key );
	const pruneDeletedChannels = useEffectEvent( () => {
		const missing = channelSites.flatMap( ( site ) => {
			if ( ! nativeChannels.get( site.id ) ) return [];
			const prefix = `${ site.id }/channel/`;
			return [ ...revealed ].filter(
				( key ) => key.startsWith( prefix ) && ! nativeKeys.includes( key )
			);
		} );
		if ( missing.length ) fold( missing );
	} );
	useEffect( () => {
		pruneDeletedChannels();
	} );
	const nativeList = ( nativeRows.length > 0 || addedRows.length > 0 ) && (
		<SidebarMenu>
			{ nativeRows.map( ( { key, site, channel } ) => (
				<NativeChannelRow
					key={ key }
					site={ site }
					channel={ channel }
					mentions={ mentions.get( site.id ) }
					activeId={ ! showingSite && activeSiteId === site.id ? params.conversationId : undefined }
					activeThread={
						! showingSite &&
						activeSiteId === site.id &&
						activeConversation?.channelId === channel.id &&
						! activeConversation.isMain
							? activeConversation
							: undefined
					}
					expanded={ revealed.has( key ) }
					onToggle={ () => ( revealed.has( key ) ? fold( [ key ] ) : reveal( key ) ) }
					onExpand={ () => reveal( key ) }
					onOpen={ onSiteOpen }
				/>
			) ) }
			{ addedRows.map( ( { site, thread } ) => (
				<SiteConversationRow
					key={ `${ site.id }/thread/${ thread.id }` }
					siteId={ site.id }
					conversation={ thread }
					mentioned={ mentions
						.get( site.id )
						?.some( ( mention ) => mention.conversationId === thread.id ) }
					active={
						! showingSite && activeSiteId === site.id && params.conversationId === thread.id
					}
					onOpen={ () => {
						revealSiteChat( site.id );
						onSiteOpen?.();
					} }
					thread
					standalone
				/>
			) ) }
		</SidebarMenu>
	);
	const moreLiveSites = visibleSites.length < matching.length;
	let listContent: ReactNode;
	const showSkeleton = localMachine && sitesLoading && ! orderedSites.length;
	if ( showSkeleton ) {
		listContent = (
			<SidebarMenu className={ styles.loadingMenu } aria-hidden="true">
				{ [ '65%', '48%', '72%', '56%', '62%', '43%' ].map( ( width ) => (
					<SidebarMenuItem key={ width }>
						<SidebarMenuSkeleton width={ width } />
					</SidebarMenuItem>
				) ) }
			</SidebarMenu>
		);
	} else if ( getFilter() !== 'all' && ! matching.length ) {
		listContent = clearFilter();
	} else if ( visibleSites.length || ! localRows.length ) {
		listContent = renderList(
			visibleSites,
			undefined,
			moreLiveSites && (
				<SidebarMenuItem>
					<SidebarMenuButton
						muted
						inset
						onClick={ () => {
							const next = liveSiteCount + LIVE_SITE_PAGE_SIZE;
							setLiveSiteCount( next );
							storeLiveSiteCount( next );
						} }
					>
						<SidebarMenuLabel>{ __( 'Show more' ) }</SidebarMenuLabel>
					</SidebarMenuButton>
				</SidebarMenuItem>
			)
		);
	}
	const canCollapseAll =
		sections &&
		( channels
			? [ ...channelEntries.values() ].filter( ( entry ) =>
					entry.places.some( ( row ) => revealed.has( row.site.id ) )
			  ).length +
					nativeKeys.filter( ( key ) => revealed.has( key ) ).length >
			  1
			: hasSeveralUnfoldedSites( siteRows, chatsBySite, revealed ) );
	useProvideCollapseAll( active && canCollapseAll ? collapseAll : undefined );

	const chatSite =
		currentSite && ( ! siteIds || siteIds.has( currentSite.id ) ) && canStartSiteChat( currentSite )
			? currentSite
			: siteRows.find( ( { site } ) => canStartSiteChat( site ) )?.site;
	const organizationNavigation = sections && organization.enabled && (
		<>
			<OrganizationSwitcher organization={ organization } />
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton
						disabled={ ! chatSite }
						onClick={ () => {
							if ( ! chatSite ) return;
							onSiteOpen?.();
							openNewChat( chatSite.id );
						} }
					>
						<SquarePenIcon />
						<SidebarMenuLabel>{ __( 'New chat' ) }</SidebarMenuLabel>
					</SidebarMenuButton>
				</SidebarMenuItem>
				<SidebarMenuItem>
					<SidebarMenuButton
						render={ <Link to="/workspace/sites" onClick={ () => onSiteOpen?.() } /> }
						active={ pathname === '/workspace/sites' }
					>
						<SiteGlobeIcon />
						<SidebarMenuLabel>{ __( 'Sites' ) }</SidebarMenuLabel>
					</SidebarMenuButton>
				</SidebarMenuItem>
			</SidebarMenu>
		</>
	);

	if ( ! sections || showSkeleton ) {
		return (
			<div className={ clsx( styles.root, className ) }>
				{ organizationNavigation }
				{ listContent }
				{ nativeList }
			</div>
		);
	}

	const loaded = ! sitesLoading && ! sessionsLoading;
	const rowsBySiteId = new Map( siteRows.map( ( row ) => [ row.site.id, row ] ) );
	const renderChat = (
		session: AiSessionSummary,
		siteName?: string,
		itemProps?: ReorderableItemProps,
		navigation?: 'recent' | 'pinned'
	) => (
		<ChatRow
			key={ session.id }
			itemProps={ itemProps }
			session={ session }
			active={
				! showingSite &&
				session.id === activeSessionId &&
				( navigation
					? ( channels ? activeChatIsPinned : activeChatIsShortcut ) &&
					  activeChatNavigation === navigation
					: ! activeChatIsShortcut )
			}
			siteName={ siteName && getSiteDisplayName( siteName ) }
			navigation={ navigation }
			onShowInSite={
				navigation === 'recent'
					? ( siteId ) => {
							const sectionId = sectionBySite.get( siteId );
							if ( ! matchesFilter( siteId, sectionId ) ) setFilter( 'all', sectionId );
							const openGroup = pins.includes( sitePinKey( siteId ) )
								? openPinned.current
								: sectionId
								? openCustom.current.get( sectionId )
								: openSites.current;
							openGroup?.();
							reveal( siteId );
							setRevealChatId( session.id );
					  }
					: undefined
			}
			onOpen={ onSiteOpen }
		/>
	);

	const renderSiteGroupActions = ( siteCount: number, section?: SidebarSection ) => {
		const name = section?.name ?? ( channels ? __( 'Channels' ) : __( 'Sites' ) );
		const filter = getFilter( section?.id );
		const showSearch = siteCount >= MIN_ITEMS_FOR_SEARCH;
		const addButton = createRef< HTMLButtonElement >();
		const updateFilter = ( value: SiteFilter ) => setFilter( value, section?.id );
		const sorts = section
			? {
					siteSort: section.siteSort ?? siteSort,
					chatSort: section.chatSort ?? chatSort,
					onSiteSort: ( siteSort: SidebarSiteSort ) =>
						save( {
							sidebarSectionChange: { type: 'setSort', sectionId: section.id, siteSort },
						} ),
					onChatSort: ( chatSort: SidebarChatSort ) =>
						save( {
							sidebarSectionChange: { type: 'setSort', sectionId: section.id, chatSort },
						} ),
			  }
			: {
					siteSort,
					chatSort,
					onSiteSort: ( sidebarSiteSort: SidebarSiteSort ) => save( { sidebarSiteSort } ),
					onChatSort: ( sidebarChatSort: SidebarChatSort ) => save( { sidebarChatSort } ),
			  };
		const addLocal = () => {
			if ( section ) openAddSite( 'create', { sidebarSection: section.id } );
			else openAddSite();
		};
		return (
			<>
				{ ( section || siteCount > 0 ) && (
					<SiteGroupMenu
						name={ section?.name }
						sorts={ channels ? { ...sorts, onChatSort: undefined } : sorts }
						filter={ filter }
						onFilter={ localMachine && ! siteIds ? updateFilter : undefined }
						onCreate={
							customSections
								? () =>
										setEditor( {
											afterGroupId: section ? customGroupId( section.id ) : mainGroupId,
										} )
								: undefined
						}
						onRename={ section ? () => setEditor( { section } ) : undefined }
						onRemove={
							section
								? () => {
										void saveAsync( {
											sidebarSectionChange: { type: 'delete', sectionId: section.id },
										} ).then( ( saved ) => {
											if ( saved ) setFilter( 'all', section.id );
										} );
								  }
								: undefined
						}
					/>
				) }
				{ ! section && canCollapseAll && (
					<SidebarIconButton
						icon={ <CollapseAllIcon /> }
						label={ __( 'Collapse all' ) }
						className={ styles.groupHoverAction }
						onClick={ collapseAll }
					/>
				) }
				{ ( filter !== 'all' || showSearch ) && (
					<SiteSearchOrFilter
						sectionName={ section?.name }
						filter={ filter }
						onChange={ ( value ) => {
							if ( value === 'all' && ! showSearch ) addButton.current?.focus();
							updateFilter( value );
						} }
						onSearch={ () =>
							setCommandPaletteOpen( section ? { sectionId: section.id } : 'sites' )
						}
					/>
				) }
				{ ! section && eligibleSites.length > 0 && (
					<SidebarIconButton
						ref={ newChannelButton }
						icon={ <PlusIcon /> }
						label={ __( 'New channel' ) }
						onClick={ () => setCreatingChannel( 'live' ) }
					/>
				) }
				{ ! section && ownChannels && (
					<SidebarIconButton
						ref={ localChannelButton }
						icon={ <PlusIcon /> }
						label={ __( 'Add channel' ) }
						onClick={ () => setCreatingChannel( 'local' ) }
					/>
				) }
				{ ! channels && (
					<SidebarIconButton
						ref={ addButton }
						icon={ <PlusIcon /> }
						label={ section ? sprintf( __( 'Add site to %s' ), name ) : __( 'Add site' ) }
						data-tour={ section ? undefined : 'intro' }
						onClick={ addLocal }
					/>
				) }
			</>
		);
	};

	const groups: ReactElement< ComponentProps< typeof SiteListGroup > >[] = [
		<SiteListGroup
			id="pinned"
			openRef={ openPinned }
			title={ __( 'Pinned' ) }
			hidden={ pinnedItems.length === 0 }
			itemKeys={ loaded ? pinnedItems.map( ( item ) => item.key ) : undefined }
			onFold={ () =>
				fold( pinnedItems.flatMap( ( item ) => ( item.row ? getPlaceIds( item.row ) : [] ) ) )
			}
			action={
				<>
					<PinnedSortMenu
						pinnedSort={ pinnedSort }
						save={ save }
						onCreateSection={
							customSections ? () => setEditor( { afterGroupId: 'pinned' } ) : undefined
						}
					/>
					{ ! channels && (
						<SidebarIconButton
							icon={ <PlusIcon /> }
							label={ __( 'Add pinned site' ) }
							onClick={ () => openAddSite( 'create', { pin: true } ) }
						/>
					) }
				</>
			}
		>
			<SidebarReorderableList
				items={ pinnedItems }
				getItemId={ ( item ) => item.key }
				getItemLabel={ ( item ) =>
					item.row
						? getRowLabel( channelEntries.get( item.row.site.id )?.primary ?? item.row )
						: getSessionTitle( item.session )
				}
				renderItem={ ( item, itemProps ) =>
					item.row
						? renderEntry( item.row, itemProps )
						: renderChat( item.session, item.siteName, itemProps, 'pinned' )
				}
				onReorder={ ( ids ) =>
					saveAsync( { sidebarPins: mergeVisibleOrder( pins, ids ), sidebarPinnedSort: 'manual' } )
				}
				onDragStart={ ( item ) => item.row && fold( getPlaceIds( item.row ) ) }
			/>
		</SiteListGroup>,
		<SiteListGroup
			id={ mainGroupId }
			openRef={ openSites }
			title={ channels ? __( 'Channels' ) : __( 'Sites' ) }
			itemKeys={
				loaded ? [ ...ungrouped.map( ( row ) => row.site.id ), ...nativeKeys ] : undefined
			}
			onFold={ () => fold( [ ...ungrouped.flatMap( getPlaceIds ), ...nativeKeys ] ) }
			foldable={
				sitesLoading || ungrouped.length > 0 || nativeKeys.length > 0 || getFilter() !== 'all'
			}
			action={ renderSiteGroupActions( ungrouped.length ) }
		>
			{ listContent }
			{ nativeList }
			{ !! localRows.length && (
				<SidebarMenu>
					{ localRows.map( ( { channel, key, threads } ) => {
						const expanded = revealed.has( key );
						return (
							<SidebarMenuItem key={ key } className={ styles.site }>
								<SidebarMenuRow className={ styles.channelRow }>
									<SidebarMenuButton
										active={ key === activeLocalKey }
										aria-busy={ openingChannel === key || undefined }
										onClick={ async () => {
											if ( openingChannel ) return;
											setOpeningChannel( key );
											try {
												await openThread( channel.id );
												reveal( key );
											} catch ( error ) {
												toast.error( __( 'Couldn’t open the channel' ), {
													description: errorMessage( error ),
												} );
											} finally {
												setOpeningChannel( undefined );
											}
										} }
									>
										<HashIcon />
										<SidebarMenuLabel>{ channel.name }</SidebarMenuLabel>
									</SidebarMenuButton>
									<SidebarMenuActions showOnHover>
										{ !! threads.length && (
											<SidebarIconButton
												icon={ expanded ? <ChevronDownIcon /> : <ChevronRightIcon /> }
												label={ sprintf( __( 'Threads for %s' ), channel.name ) }
												aria-expanded={ expanded }
												onClick={ () => ( expanded ? fold( [ key ] ) : reveal( key ) ) }
											/>
										) }
										<ChannelActions
											local={ {
												name: channel.name,
												busy: threadsBusy || !! openingChannel,
												rename: async ( name ) => {
													await changeChannel( { action: 'rename', id: channel.id, name } );
												},
												remove: async () => {
													await changeChannel( { action: 'delete', id: channel.id } );
												},
											} }
										/>
									</SidebarMenuActions>
								</SidebarMenuRow>
								{ expanded && !! threads.length && (
									<div
										className={ styles.channelThreads }
										role="group"
										aria-label={ sprintf( __( '%s threads' ), channel.name ) }
									>
										<SidebarMenu>
											{ threads
												.filter( ( thread ) => ! pins.includes( chatPinKey( thread.id ) ) )
												.map( ( thread ) => renderChat( thread ) ) }
										</SidebarMenu>
									</div>
								) }
							</SidebarMenuItem>
						);
					} ) }
				</SidebarMenu>
			) }
		</SiteListGroup>,
		...( customSections ?? [] ).map( ( section ) => {
			const members = siteRows.filter( ( row ) => sectionBySite.get( row.site.id ) === section.id );
			const ids = members.map( ( row ) => row.site.id );
			const sort = section.siteSort ?? siteSort;
			const sorted =
				sort === siteSort
					? members
					: sortSidebarSites(
							members.map( ( row ) => row.site ),
							sort,
							siteOrder
					  ).map( ( site ) => rowsBySiteId.get( site.id )! );
			const visibleMembers = sorted.filter( ( row ) => matchesFilter( row.site.id, section.id ) );
			return (
				<SiteListGroup
					id={ customGroupId( section.id ) }
					openRef={ ( open ) => {
						if ( open ) openCustom.current.set( section.id, open );
						else openCustom.current.delete( section.id );
					} }
					title={ section.name }
					itemKeys={ loaded ? ids : undefined }
					foldable={ !! ids.length || getFilter( section.id ) !== 'all' }
					onFold={ () => fold( members.flatMap( getPlaceIds ) ) }
					action={ renderSiteGroupActions( members.length, section ) }
				>
					{ getFilter( section.id ) !== 'all' && ! visibleMembers.length
						? clearFilter( section.id )
						: renderList( visibleMembers, section.id ) }
				</SiteListGroup>
			);
		} ),
		<SiteListGroup
			id="recent"
			title={ __( 'Recent' ) }
			hidden={ channels || ! showRecentChats || ( recentChats.length === 0 && ! sessionsError ) }
			itemKeys={ loaded ? recentChats.map( ( session ) => session.id ) : undefined }
			action={
				<>
					{ recentChats.length >= MIN_ITEMS_FOR_SEARCH && (
						<SidebarIconButton
							icon={ <SearchIcon /> }
							label={ __( 'Search chats' ) }
							className={ styles.groupHoverAction }
							onClick={ () => setCommandPaletteOpen( 'chats' ) }
						/>
					) }
					{ currentSite && ( ! siteIds || siteIds.has( currentSite.id ) ) && (
						<SidebarIconButton
							icon={ <SquarePenIcon /> }
							label={ sprintf( __( 'New chat in %s' ), getSiteRowName( currentSite ) ) }
							onClick={ () => {
								onSiteOpen?.();
								openNewChat( currentSite.id );
							} }
						/>
					) }
				</>
			}
		>
			<SidebarMenu>
				{ sessionsError ? (
					<RetryLoadingChats />
				) : (
					recentChats.map( ( session ) => renderChat( session, undefined, undefined, 'recent' ) )
				) }
			</SidebarMenu>
		</SiteListGroup>,
	];
	const byId = new Map( groups.map( ( group ) => [ group.props.id, group ] ) );
	const ids = getSiteGroupIds( [ ...byId.keys() ], groupOrder );
	const ordered = ids.map( ( id ) => byId.get( id )! );
	const visible = ordered.filter( ( group ) => ! group.props.hidden );
	const canReorderSections = ! siteIds && !! groupOrder && visible.length > 1;

	return (
		<div ref={ listRef } className={ clsx( styles.root, className ) }>
			{ organizationNavigation }
			<ThumbnailPreviewCard
				handle={ thumbnailPreview }
				className={ styles.siteThumbnail }
				renderThumbnail={ ( siteId ) => {
					const site = orderedSites.find( ( item ) => item.id === siteId );
					return site && <SiteRowThumbnail site={ site } />;
				} }
			/>
			<SiteSectionContext.Provider
				value={
					customSections && {
						sections: customSections,
						move: moveSitesToSection,
						create: ( siteIds, sourceSiteId ) => {
							const sourceSection = sourceSiteId && sectionBySite.get( sourceSiteId );
							const afterGroupId =
								sourceSiteId && pins.includes( sitePinKey( sourceSiteId ) )
									? 'pinned'
									: sourceSection
									? customGroupId( sourceSection )
									: mainGroupId;
							setEditor( { siteIds, afterGroupId } );
						},
					}
				}
			>
				<SidebarSelection filters={ filters }>
					<ReorderableList
						className={ styles.sectionList }
						previewClassName={ styles.dragPreview }
						items={ visible }
						hiddenItems={ ordered.filter( ( group ) => group.props.hidden ) }
						getItemId={ ( group ) => group.props.id }
						getItemLabel={ ( group ) => group.props.title }
						headerSelector={ `.${ styles.groupHeader } > :first-child` }
						disabled={ ! canReorderSections }
						onReorder={ ( visibleIds ) =>
							saveAsync( { sidebarGroupOrder: mergeVisibleOrder( ids, visibleIds ) } )
						}
						renderItem={ ( group, props ) => {
							if ( props[ 'data-reorder-preview' ] ) {
								return (
									<li { ...props } inert>
										<SidebarGroupHeader>
											<SidebarGroupLabel>{ group.props.title }</SidebarGroupLabel>
										</SidebarGroupHeader>
									</li>
								);
							}
							return (
								<li
									{ ...props }
									hidden={ group.props.hidden }
									data-site-section={
										group.props.id === mainGroupId
											? ''
											: group.props.id.startsWith( 'custom-' )
											? group.props.id.slice( 'custom-'.length )
											: undefined
									}
								>
									{ cloneElement( group, { reorderable: canReorderSections } ) }
								</li>
							);
						} }
					/>
				</SidebarSelection>
				{ creatingChannel === 'local' && ownChannels && (
					<ChannelDialog
						sites={ [] }
						returnFocus={ localChannelButton }
						onClose={ () => setCreatingChannel( undefined ) }
						local={ {
							setup: ! homeBots?.some( ( bot ) => bot.answers ),
							save: async ( name ) => {
								const { created } = await changeChannel( { action: 'create', name } );
								if ( ! created ) return;
								try {
									await openThread( created.id );
								} catch ( error ) {
									toast.error( __( 'Couldn’t open the channel' ), {
										description: errorMessage( error ),
									} );
								}
							},
						} }
					/>
				) }
				{ creatingChannel === 'live' && eligibleSites.length > 0 && (
					<ChannelDialog
						sites={ eligibleSites }
						returnFocus={ newChannelButton }
						onClose={ () => setCreatingChannel( undefined ) }
						onCreated={ ( site, conversationId ) => {
							revealSiteChat( site.id );
							onSiteOpen?.();
							void navigate( {
								to: '/sites/$siteId/conversations/$conversationId',
								params: { siteId: site.id, conversationId },
							} );
						} }
					/>
				) }
				{ editor && customSections && (
					<SectionDialog
						sections={ customSections }
						editor={ editor }
						onClose={ () => setEditor( null ) }
						onSave={ async ( name ) => {
							if ( editor.section ) {
								await saveForForm( {
									sidebarSectionChange: {
										type: 'rename',
										sectionId: editor.section.id,
										name,
									},
								} );
							} else {
								await saveNewSiteSection( saveForForm, editor, name, ids, mainGroupId );
							}
						} }
					/>
				) }
			</SiteSectionContext.Provider>
		</div>
	);
}

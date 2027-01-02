import {
	createThumbnailPreviewHandle,
	PreviewFrame,
	SidebarGroupHeader,
	SidebarGroupLabel,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuLabel,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	Spinner,
	ThumbnailPreviewCard,
	ThumbnailTooltipImage,
} from '@studio/ds';
import { useMediaQuery } from '@studio/ds/hooks';
import {
	BookOpenIcon,
	CollapseAllIcon,
	PlusIcon,
	SearchIcon,
	SquarePenIcon,
} from '@studio/ds/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useRouter, useRouterState } from '@tanstack/react-router';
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
	type RefObject,
} from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { isLiveSiteId, useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import { useSessions } from '@/data/queries/use-sessions';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import {
	defaultChannelName,
	hasDefaultChannel,
	isDefaultChannelChat,
	useOrganizationChannels,
	useOpenOrganizationChat,
	useChangeOrganizationChannel,
} from '@/data/queries/use-organization-channels';
import { sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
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
import { ChannelRow, isActiveSince } from './native-channel-row';
import { DefaultChannelRow } from './default-channel-row';
import { useProvideCollapseAll } from './collapse-all';
import { SiteGroupMenu } from './custom-sections';
import {
	EarlierChats,
	SiteMultiplayer,
	usePreloadRecentChats,
	useSidebarMultiplayer,
} from './site-multiplayer';
import { AttentionMark, type Attention } from './attention-mark';
import { SidebarSelection } from './selection';
import { OrganizationSwitcher } from './organization-switcher';
import type { SidebarOrganization } from './sidebar-organization';
import {
	createSiteRows,
	getActiveSiteKeys,
	getListedSessions,
	getSidebarCollections,
	hasSeveralUnfoldedSites,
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
	const connector = useConnector();
	const {
		sidebarSiteReorder: canReorderSectionSites,
		sidebarSiteInsert,
		localMachine,
	} = connector.capabilities;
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
	const { enabled: multiplayer, siteIds } = organization;
	const defaultChannels = sections && multiplayer && localMachine;
	const ownChannels =
		defaultChannels &&
		! siteIds &&
		!! connector.getOrganizationChannels &&
		!! connector.changeOrganizationChannel;
	const { data: savedChannels } = useOrganizationChannels( ownChannels );
	const localChannels = ownChannels ? savedChannels ?? [] : [];
	const openOrganizationChat = useOpenOrganizationChat();
	const changeOrganizationChannel = useChangeOrganizationChannel();
	const [ localChannelDialog, setLocalChannelDialog ] =
		useState< RefObject< HTMLButtonElement | null > >();
	const addChannelButton = useRef< HTMLButtonElement >( null );
	const openChannels = useRef< () => void >( null );
	const { data: homeBots } = useOrganizationBots( {
		enabled: ownChannels && !! localChannelDialog,
	} );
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
	const sessions = useMemo( () => {
		const liveIds = new Set( live.data?.map( ( site ) => site.id ) );
		return getListedSessions( allSessions, multiplayer )?.filter(
			( session ) =>
				! isLiveSiteId( session.ownerSiteId ) || liveIds.has( session.ownerSiteId ?? '' )
		);
	}, [ allSessions, live.data, multiplayer ] );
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
	const { pinnedItems, siteRows, chatsBySite, recentChats } = useMemo(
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
	const { siteContent, activeChannelId, since } = useSidebarMultiplayer( {
		sites: multiplayer ? orderedSites.filter( ( site ) => site.liveRemote ) : [],
		siteIds,
		active,
		sessions: allSessions,
		siteId: activeSiteId,
		conversationId: params.conversationId,
		chatHidden: !! panel?.chatHidden,
	} );
	const [ creatingChannel, setCreatingChannel ] = useState< {
		site: SiteDetails;
		returnFocus: RefObject< HTMLButtonElement | null >;
	} >();
	const navigate = useNavigate();
	const revealSiteChat = useRevealSiteChat();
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
		activeChatIsPinned ||
		( ! multiplayer &&
			activeChatNavigation === 'recent' &&
			showRecentChats &&
			recentChats.some( ( session ) => session.id === activeSessionId ) );
	const activeSiteKey = activeChatSiteKey ?? activeContextSiteKey;
	const currentSite = orderedSites.find( ( site ) => site.id === activeSiteKey );
	const listRef = useRef< HTMLDivElement >( null );
	const [ revealChatId, setRevealChatId ] = useState< string >();
	const openSites = useRef< () => void >( null );
	const openCustom = useRef( new Map< string, () => void >() );
	const openPinned = useRef< () => void >( null );
	const {
		revealed,
		reveal,
		collapseAll: collapseSites,
		fold,
		toggle,
	} = useRevealedSites(
		activeSiteKey,
		autoCollapseSites,
		pathname === initialPath && ! activeChatIsShortcut
	);
	usePreloadRecentChats( orderedSites, siteContent, revealed, active );

	const [ expandedChannels, setExpandedChannels ] = useState< ReadonlySet< string > >(
		() => new Set()
	);
	const collapseAll = useCallback( () => {
		collapseSites();
		setExpandedChannels( new Set() );
	}, [ collapseSites ] );
	const setChannelExpanded = ( siteId: string, channelId: string, expanded: boolean ) => {
		const key = `${ siteId }/channel/${ channelId }`;
		setExpandedChannels( ( current ) => {
			if ( current.has( key ) === expanded ) return current;
			const next = new Set( current );
			if ( expanded ) next.add( key );
			else next.delete( key );
			return next;
		} );
	};

	const activeLocalThread =
		ownChannels &&
		allSessions?.find(
			( session ) =>
				session.id === activeSessionId &&
				session.channelId &&
				! session.isChannelMain &&
				! session.archived
		)?.channelId;
	useEffect( () => {
		if ( activeLocalThread ) {
			openChannels.current?.();
			setChannelExpanded( '', activeLocalThread, true );
		}
	}, [ activeLocalThread, activeSessionId ] );
	const router = useRouter();
	const openLocalChat = async (
		channelId: string | undefined,
		main: boolean,
		site?: SiteDetails
	) => {
		const { href } = router.state.location;
		// Opening a new one can wait for the bots' WordPress.
		const existing =
			main &&
			allSessions?.find(
				( session ) =>
					session.isChannelMain &&
					! session.archived &&
					( channelId
						? session.channelId === channelId
						: isDefaultChannelChat( session, orderedSites, site?.id ) )
			);
		const sessionId = existing ? existing.id : await openOrganizationChat( channelId, main, site );
		// They went elsewhere meanwhile.
		if ( router.state.location.href !== href ) return;
		setChannelExpanded( site?.id ?? '', channelId ?? 'default', true );
		if ( site ) revealSiteChat( site.id );
		onSiteOpen?.();
		await navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
	};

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
			const { href } = router.history.location;
			requestAnimationFrame( () =>
				setTimeout( () => {
					if ( openingSite.current !== site ) return;
					openingSite.current = undefined;
					// They went elsewhere meanwhile.
					if ( router.history.location.href !== href ) return;
					openSite( site );
				} )
			);
		},
		[ openSite, router ]
	);
	const selectSite = useCallback(
		( site: SiteDetails ) => {
			if ( narrow ) {
				onSiteOpen?.();
				preview?.setOpen( true, { siteId: site.id } );
				if ( site.id === activeSiteKey ) return;
			} else if ( sections ) {
				toggle( site.id );
				if (
					site.id === activeChatSiteKey ||
					( multiplayer && site.id === activeContextSiteKey && ! canStartSiteChat( site ) )
				)
					openingSite.current = undefined;
				else openSiteAfterPaint( site );
				return;
			} else {
				onSiteOpen?.();
			}
			openSite( site );
		},
		[
			activeChatSiteKey,
			activeContextSiteKey,
			activeSiteKey,
			multiplayer,
			narrow,
			onSiteOpen,
			openSite,
			openSiteAfterPaint,
			preview,
			sections,
			toggle,
		]
	);
	const activeDefaultThread =
		! activeChatIsShortcut &&
		! showingSite &&
		allSessions?.find(
			( chat ) => chat.id === activeSessionId && ! chat.channelId && ! chat.archived
		);
	const activeDefaultSite = activeDefaultThread ? activeChatSiteKey ?? '' : undefined;
	useEffect( () => {
		if ( ! defaultChannels || activeDefaultSite === undefined ) return;
		if ( activeDefaultSite === '' ) openChannels.current?.();
		setChannelExpanded( activeDefaultSite, 'default', true );
	}, [ defaultChannels, activeDefaultSite, activeSessionId ] );

	const renderDefaultChannel = ( site?: SiteDetails ) => {
		const key = site?.id ?? '';
		const expanded = expandedChannels.has( `${ key }/channel/default` );
		const belongs = ( chat: AiSessionSummary ) =>
			isDefaultChannelChat( chat, orderedSites, site?.id );
		const threads =
			( site ? chatsBySite.get( site.id ) : sessions )?.filter(
				( chat ) =>
					! chat.archived &&
					belongs( chat ) &&
					! pinnedItems.some( ( item ) => item.session?.id === chat.id )
			) ?? [];
		return (
			<DefaultChannelRow
				inSite={ !! site }
				name={ defaultChannelName( site ? undefined : savedChannels ) }
				main={ allSessions?.find( ( chat ) => chat.isChannelMain && belongs( chat ) ) }
				threads={ threads.sort(
					( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt )
				) }
				activeId={ ! showingSite && ! activeChatIsShortcut ? activeSessionId : undefined }
				expanded={ expanded }
				onToggle={ () => setChannelExpanded( key, 'default', ! expanded ) }
				onSelect={ () => openLocalChat( undefined, true, site ) }
				onNewThread={ () =>
					void openLocalChat( undefined, false, site ).catch( ( error ) =>
						toast.error( __( 'Couldn’t start a thread' ), { description: errorMessage( error ) } )
					)
				}
				onOpen={ onSiteOpen }
			/>
		);
	};
	const renderSiteRow = ( row: SiteRow, itemProps?: ReorderableItemProps ) => {
		const ownsActiveChat = row.site.id === activeChatSiteKey;
		const isChatActive = ownsActiveChat && ! activeChatIsShortcut && ! showingSite;
		const expanded = sections && revealed.has( row.site.id );
		const sectionProps: ComponentProps< typeof SiteSection > = {
			thumbnailPreview,
			showUnread: multiplayer,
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
		const general =
			defaultChannels &&
			hasDefaultChannel( row.site ) &&
			! siteContent.get( row.site.id )?.hasItems &&
			! itemProps?.[ 'data-reorder-preview' ] &&
			renderDefaultChannel( row.site );
		const main =
			general &&
			allSessions?.find(
				( chat ) => chat.isChannelMain && isDefaultChannelChat( chat, orderedSites, row.site.id )
			);
		if ( main ) sectionProps.row = { ...row, sessionIds: [ ...row.sessionIds, main.id ] };
		if ( ! isLiveSiteId( row.site.id ) )
			return (
				<SiteSection
					key={ row.site.id }
					{ ...sectionProps }
					channel={ general }
					channelUnread={ !! main && main.id !== activeSessionId && main.unread }
				/>
			);
		const { site } = row;
		const content = itemProps?.[ 'data-reorder-preview' ] ? undefined : siteContent.get( site.id );
		const conversationId =
			! showingSite && activeSiteId === site.id ? params.conversationId : undefined;
		return (
			<LiveSiteSection
				key={ site.id }
				{ ...sectionProps }
				rowLabel={ getRowLabel( row ) }
				conversationActive={ !! conversationId && !! content?.hasActiveConversation }
				conversationUnread={
					content?.unread || ( !! main && main.id !== activeSessionId && main.unread )
				}
				channelLayout={ multiplayer }
				mentioned={ content?.mentioned }
				onNewChannel={
					content?.canCreateChannel
						? ( returnFocus ) => setCreatingChannel( { site, returnFocus } )
						: undefined
				}
				multiplayerContent={
					general ||
					( content?.hasItems && (
						<SiteMultiplayer
							site={ site }
							name={ getRowLabel( row ) }
							content={ content }
							activeId={ conversationId }
							expandedChannels={ expandedChannels }
							onChannelExpand={ ( id, open ) => setChannelExpanded( site.id, id, open ) }
							onOpen={ onSiteOpen }
							chats={ sectionProps.chats }
							activeSessionId={ sectionProps.activeSessionId }
						/>
					) ) ||
					( multiplayer && ! general && !! sectionProps.chats.length && (
						<SidebarMenu className={ styles.siteConversations } data-reorder-exclude>
							<EarlierChats
								chats={ sectionProps.chats }
								activeSessionId={ sectionProps.activeSessionId }
								onOpen={ onSiteOpen }
							/>
						</SidebarMenu>
					) )
				}
			/>
		);
	};

	const hasUnread = ( chats: AiSessionSummary[] ) =>
		multiplayer && chats.some( ( chat ) => chat.unread && chat.id !== activeSessionId );
	const getAttention = ( hidden: SiteRow[] ): Attention => ( {
		mentioned: hidden.some( ( { site } ) => siteContent.get( site.id )?.mentioned ),
		unread: hidden.some(
			( { site } ) =>
				siteContent.get( site.id )?.unread || hasUnread( chatsBySite.get( site.id ) ?? NO_CHATS )
		),
	} );
	const revealSiteInGroup = ( siteId: string ) => {
		const sectionId = sectionBySite.get( siteId );
		const pinned = pins.includes( sitePinKey( siteId ) );
		const group = pinned
			? openPinned.current
			: sectionId
			? openCustom.current.get( sectionId )
			: openSites.current;
		if ( ! pinned && ! matchesFilter( siteId, sectionId ) ) setFilter( 'all', sectionId );
		group?.();
		reveal( siteId );
	};
	const revealMultiplayerSelection = useEffectEvent( ( siteId: string ) => {
		revealSiteInGroup( siteId );
		if ( activeChannelId ) setChannelExpanded( siteId, activeChannelId, true );
	} );
	const siteToReveal =
		multiplayer &&
		! activeChatIsShortcut &&
		activeChatSiteKey &&
		( ! siteIds || siteIds.has( activeChatSiteKey ) )
			? activeChatSiteKey
			: undefined;
	const historyKey = useRouterState( {
		select: ( state ) => ( siteToReveal ? state.location.state.__TSR_key : undefined ),
	} );
	useEffect( () => {
		if ( siteToReveal ) revealMultiplayerSelection( siteToReveal );
	}, [ siteToReveal, historyKey, activeChannelId ] );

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
					{ canDrop ? __( 'Drop sites here' ) : __( 'No sites yet' ) }
				</p>
			);
		}
		if ( ! reorderable ) {
			return (
				<SidebarMenu>
					{ groupRows.map( ( row ) => renderSiteRow( row ) ) }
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
									let saved: boolean;
									if ( position ) {
										const anchorSiteId = element.dataset.reorderId;
										const list = element.parentElement;
										if ( ! anchorSiteId || ! list ) return false;
										const order = Array.from(
											list.querySelectorAll< HTMLElement >( ':scope > [data-reorder-id]' ),
											( row ) => row.dataset.reorderId!
										);
										saved = await saveAsync(
											{
												sidebarSectionChange: {
													type: 'reorderSite',
													insertion: { anchorSiteId, position },
													sectionId: destination,
													siteId,
													order: [ ...order, siteId ],
													...( useWorkspaceOrder && { workspaceOrder: workspaceRanks } ),
												},
											},
											__( 'Couldn’t save the site order' )
										);
									} else {
										saved = await saveAsync( {
											sidebarSectionChange: {
												type: 'moveSites',
												siteIds: [ siteId ],
												sectionId: destination,
											},
										} );
									}
									if ( ! saved ) return false;
									const stored = queryClient.getQueryData< UserPreferences >(
										USER_PREFERENCES_QUERY_KEY
									);
									return (
										!! stored?.sidebarSections &&
										stored.sidebarSections.find( ( section ) => section.siteIds.includes( siteId ) )
											?.id === destination
									);
								},
						  }
						: undefined
				}
				getItemId={ ( row ) => row.site.id }
				getItemLabel={ getRowLabel }
				renderItem={ renderSiteRow }
				onReorder={ ( ids, movedId ) => {
					if ( useWorkspaceOrder ) {
						return saveAsync(
							{
								sidebarSectionChange: {
									type: 'reorderSite',
									sectionId,
									siteId: movedId,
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
				onDragStart={ ( row ) => fold( [ row.site.id ] ) }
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
			! sections ||
			! isLiveSiteId( site.id ) ||
			visibleLiveIds.has( site.id ) ||
			site.id === activeSiteKey
	);
	const hiddenLiveSites = matching.filter( ( row ) => ! visibleSites.includes( row ) );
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
	} else {
		listContent = renderList(
			visibleSites,
			undefined,
			hiddenLiveSites.length > 0 && (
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
						<AttentionMark { ...getAttention( hiddenLiveSites ) } />
					</SidebarMenuButton>
				</SidebarMenuItem>
			)
		);
	}
	const canCollapseAll =
		sections &&
		hasSeveralUnfoldedSites(
			siteRows,
			chatsBySite,
			revealed,
			( siteId ) => defaultChannels || !! siteContent.get( siteId )?.hasItems
		);
	useProvideCollapseAll( active && canCollapseAll ? collapseAll : undefined );

	const organizationNavigation = sections && organization.enabled && (
		<>
			<OrganizationSwitcher
				organization={ organization }
				onNewChannel={
					ownChannels && savedChannels?.length === 0 ? setLocalChannelDialog : undefined
				}
			/>
		</>
	);

	const knowledgeSite = organization.selected?.site.id;
	const viewingKnowledge = useRouterState( {
		select: ( { location } ) =>
			location.pathname === '/workspace/knowledge' && location.search.site === knowledgeSite,
	} );
	const knowledgeNavigation = multiplayer && ( localMachine || knowledgeSite ) && (
		<SidebarMenu>
			<SidebarMenuItem>
				<SidebarMenuButton
					active={ viewingKnowledge }
					aria-current={ viewingKnowledge ? 'page' : undefined }
					onClick={ () => {
						onSiteOpen?.();
						if ( ! viewingKnowledge )
							void navigate( { to: '/workspace/knowledge', search: { site: knowledgeSite } } );
					} }
				>
					<BookOpenIcon />
					<SidebarMenuLabel>{ __( 'Knowledge' ) }</SidebarMenuLabel>
				</SidebarMenuButton>
			</SidebarMenuItem>
		</SidebarMenu>
	);

	const localChannelGroup = defaultChannels && ! siteIds && (
		<SiteListGroup
			id="channels"
			openRef={ openChannels }
			title={ __( 'Channels' ) }
			itemKeys={ [ 'default', ...localChannels.map( ( channel ) => channel.id ) ] }
			attention={ {
				mentioned: false,
				unread: hasUnread(
					( allSessions ?? [] ).filter(
						( session ) =>
							! session.archived &&
							( isDefaultChannelChat( session, orderedSites ) ||
								( localChannels.some( ( { id } ) => id === session.channelId ) &&
									( session.isChannelMain || isActiveSince( session, since ) ) ) )
					)
				),
			} }
			action={
				ownChannels && (
					<SidebarIconButton
						ref={ addChannelButton }
						icon={ <PlusIcon /> }
						label={ __( 'Add channel' ) }
						onClick={ () => setLocalChannelDialog( addChannelButton ) }
					/>
				)
			}
		>
			{ renderDefaultChannel() }
			<SidebarMenu>
				{ localChannels.map( ( channel ) => {
					const chats =
						allSessions?.filter(
							( session ) => session.channelId === channel.id && ! session.archived
						) ?? [];
					const main = chats.find( ( session ) => session.isChannelMain );
					const active = !! main && main.id === activeSessionId;
					const expanded = expandedChannels.has( `/channel/${ channel.id }` );
					return (
						<ChannelRow
							key={ channel.id }
							name={ channel.name }
							active={ active }
							activeId={ activeSessionId }
							threads={ chats.filter(
								( session ) => ! session.isChannelMain && !! session.firstPrompt
							) }
							expanded={ expanded }
							onToggle={ () => setChannelExpanded( '', channel.id, ! expanded ) }
							since={ since }
							unread={ main?.unread && ! active }
							isThreadUnread={ ( thread ) => !! thread.unread }
							onSelect={ () => openLocalChat( channel.id, true ) }
							actions={
								<ChannelActions
									local={ {
										id: channel.id,
										name: channel.name,
										sessionIds: chats.map( ( session ) => session.id ),
										newThread: () => openLocalChat( channel.id, false ),
										instructions: channel.instructions,
										save: async ( settings ) => {
											await changeOrganizationChannel( {
												action: 'update',
												id: channel.id,
												...settings,
											} );
										},
										remove: async () => {
											await changeOrganizationChannel( { action: 'delete', id: channel.id } );
										},
									} }
								/>
							}
							renderThread={ ( thread ) => (
								<ChatRow
									key={ thread.id }
									session={ thread }
									active={ thread.id === activeSessionId }
									nested
									onOpen={ onSiteOpen }
								/>
							) }
						/>
					);
				} ) }
			</SidebarMenu>
		</SiteListGroup>
	);
	const localDialog = ownChannels && localChannelDialog && (
		<ChannelDialog
			returnFocus={ localChannelDialog }
			onClose={ () => setLocalChannelDialog( undefined ) }
			local={ {
				setup: ! homeBots?.some( ( bot ) => bot.answers ),
				save: async ( settings ) => {
					const { created } = await changeOrganizationChannel( { action: 'create', ...settings } );
					if ( created )
						await openLocalChat( created.id, true ).catch( ( error ) =>
							toast.error( __( 'Couldn’t open the channel' ), {
								description: errorMessage( error ),
							} )
						);
				},
			} }
		/>
	);

	if ( ! sections || showSkeleton ) {
		return (
			<div className={ clsx( styles.root, className ) }>
				{ organizationNavigation }
				{ knowledgeNavigation }
				{ localChannelGroup }
				{ listContent }
				{ localDialog }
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
					? activeChatIsShortcut && activeChatNavigation === navigation
					: ! activeChatIsShortcut )
			}
			siteName={ siteName && getSiteDisplayName( siteName ) }
			navigation={ navigation }
			onShowInSite={
				navigation === 'recent'
					? ( siteId ) => {
							revealSiteInGroup( siteId );
							setRevealChatId( session.id );
					  }
					: undefined
			}
			onOpen={ onSiteOpen }
		/>
	);

	const renderSiteGroupActions = ( siteCount: number, section?: SidebarSection ) => {
		const name = section?.name ?? __( 'Sites' );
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
						sorts={ sorts }
						filter={ filter }
						onFilter={ localMachine && ! siteIds ? updateFilter : undefined }
						onOpenAll={
							multiplayer && ! section
								? () => {
										onSiteOpen?.();
										void navigate( { to: '/workspace/sites' } );
								  }
								: undefined
						}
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
				<SidebarIconButton
					ref={ addButton }
					icon={ <PlusIcon /> }
					label={ section ? sprintf( __( 'Add site to %s' ), name ) : __( 'Add site' ) }
					data-tour={ section ? undefined : 'intro' }
					onClick={ addLocal }
				/>
			</>
		);
	};

	const pinnedRows = getAttention( pinnedItems.flatMap( ( { row } ) => row ?? [] ) );
	const pinnedAttention = {
		...pinnedRows,
		unread:
			pinnedRows.unread || hasUnread( pinnedItems.flatMap( ( { session } ) => session ?? [] ) ),
	};
	const groups: ReactElement< ComponentProps< typeof SiteListGroup > >[] = [
		<SiteListGroup
			id="pinned"
			openRef={ openPinned }
			title={ __( 'Pinned' ) }
			hidden={ pinnedItems.length === 0 }
			itemKeys={ loaded ? pinnedItems.map( ( item ) => item.key ) : undefined }
			attention={ pinnedAttention }
			onFold={ () =>
				fold( pinnedItems.flatMap( ( item ) => ( item.row ? [ item.row.site.id ] : [] ) ) )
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
					<SidebarIconButton
						icon={ <PlusIcon /> }
						label={ __( 'Add pinned site' ) }
						onClick={ () => openAddSite( 'create', { pin: true } ) }
					/>
				</>
			}
		>
			<SidebarReorderableList
				items={ pinnedItems }
				getItemId={ ( item ) => item.key }
				getItemLabel={ ( item ) =>
					item.row ? getRowLabel( item.row ) : getSessionTitle( item.session )
				}
				renderItem={ ( item, itemProps ) =>
					item.row
						? renderSiteRow( item.row, itemProps )
						: renderChat( item.session, item.siteName, itemProps, 'pinned' )
				}
				onReorder={ ( ids ) =>
					saveAsync( { sidebarPins: mergeVisibleOrder( pins, ids ), sidebarPinnedSort: 'manual' } )
				}
				onDragStart={ ( item ) => item.row && fold( [ item.row.site.id ] ) }
			/>
		</SiteListGroup>,
		<SiteListGroup
			id={ mainGroupId }
			openRef={ openSites }
			title={ __( 'Sites' ) }
			itemKeys={ loaded ? ungrouped.map( ( row ) => row.site.id ) : undefined }
			attention={ getAttention( ungrouped ) }
			onFold={ () => fold( ungrouped.map( ( row ) => row.site.id ) ) }
			foldable={ sitesLoading || ungrouped.length > 0 || getFilter() !== 'all' }
			action={ renderSiteGroupActions( ungrouped.length ) }
		>
			{ listContent }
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
					attention={ getAttention( members ) }
					foldable={ !! ids.length || getFilter( section.id ) !== 'all' }
					onFold={ () => fold( ids ) }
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
			hidden={ multiplayer || ! showRecentChats || ( recentChats.length === 0 && ! sessionsError ) }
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
			{ knowledgeNavigation }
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
					{ localChannelGroup }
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
				{ localDialog }
				{ multiplayer && creatingChannel && (
					<ChannelDialog
						site={ creatingChannel.site }
						returnFocus={ creatingChannel.returnFocus }
						onClose={ () => setCreatingChannel( undefined ) }
						onCreated={ ( site, conversationId ) => {
							revealSiteInGroup( site.id );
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

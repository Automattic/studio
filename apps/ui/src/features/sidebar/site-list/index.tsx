import { sortSites } from '@studio/common/lib/sort-sites';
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
import { CollapseAllIcon, SearchIcon, PlusIcon, SquarePenIcon } from '@studio/ds/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter, useRouterState } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	cloneElement,
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
	type ComponentProps,
	type ReactElement,
	type ReactNode,
} from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	getLiveSiteDomain,
	isLiveSiteId,
	useLiveMode,
	useLiveSites,
} from '@/data/queries/use-live-sites';
import { useSessions } from '@/data/queries/use-sessions';
import { sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { useSiteThumbnail } from '@/data/queries/use-site-thumbnail';
import { useSites, useUpdateSitesSortOrder } from '@/data/queries/use-sites';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import {
	LIVE_SITE_PAGE_SIZE,
	PANEL_WIDTHS_RESET_EVENT,
	readLiveSiteCount,
	storeLiveSiteCount,
} from '@/data/resizable-panels';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import { useOpenNewChat } from '@/data/use-open-site';
import { getSessionTitle } from '@/features/chats';
import { AddLiveSiteDialog, useAddableLiveProviders, useOpenAddSite } from '@/features/sites';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { LiveSiteSection } from './live-site-section';
import { useProvideCollapseAll } from './collapse-all';
import {
	SiteSectionContext,
	SectionActions,
	SectionDialog,
	type SectionEditor,
} from './custom-sections';
import { SidebarSelection } from './selection';
import {
	createSiteRows,
	getActiveSiteKeys,
	getListedSessions,
	getSidebarCollections,
	hasSeveralUnfoldedSites,
	mergeVisibleOrder,
	type SiteRow,
} from './sidebar-collections';
import { SiteListGroup } from './sidebar-group';
import { SidebarReorderableList } from './sidebar-reorderable-list';
import { SiteSection } from './site-section';
import { PinnedSortMenu, SitesSortMenu } from './sort-menu';
import styles from './style.module.css';
import { useRevealedSites } from './use-revealed-sites';
import type { AiSessionSummary, SiteDetails, UserPreferences } from '@/data/core';
import { ReorderableList, type ReorderableItemProps } from '@/features/sidebar/reorderable-list';

const customGroupId = ( sectionId: string ) => `custom-${ sectionId }`;
const NO_CHATS: AiSessionSummary[] = [];

function SiteRowThumbnail( { siteId }: { siteId: string } ) {
	const { data: thumbnail, isPending } = useSiteThumbnail( siteId );
	if ( isPending ) {
		return (
			<PreviewFrame className={ styles.siteThumbnailLoading }>
				<Spinner aria-label={ __( 'Loading site preview' ) } />
			</PreviewFrame>
		);
	}
	return <ThumbnailTooltipImage thumbnail={ thumbnail } label={ __( 'Saved site preview' ) } />;
}

function useSidebarNavigation() {
	const router = useRouter();
	const pending = useRef< { frame: number; timer: number } | null >( null );
	const cancel = useCallback( () => {
		if ( ! pending.current ) return;
		cancelAnimationFrame( pending.current.frame );
		window.clearTimeout( pending.current.timer );
		pending.current = null;
	}, [] );
	useEffect( () => {
		const unsubscribe = router.history.subscribe( cancel );
		return () => {
			cancel();
			unsubscribe();
		};
	}, [ cancel, router ] );

	return useCallback(
		( openSite?: () => void ) => {
			cancel();
			if ( ! openSite ) return;
			const work = { frame: 0, timer: 0 };
			pending.current = work;
			// Let the chat-list animation paint before mounting the workspace.
			work.frame = requestAnimationFrame( () => {
				work.frame = requestAnimationFrame( () => {
					work.timer = window.setTimeout( () => {
						pending.current = null;
						openSite();
					}, 0 );
				} );
			} );
		},
		[ cancel ]
	);
}

export function SiteList( {
	active = true,
	className,
	onSiteOpen,
	reorderable = true,
	sections = false,
}: {
	className?: string;
	active?: boolean;
	onSiteOpen?: () => void;
	/** Whether site and chat rows can be reordered. */
	reorderable?: boolean;
	/** The sidebar groups sites, with their chats, and recent chats. */
	sections?: boolean;
} ) {
	const { live } = useLiveMode();
	const mainGroupId = live ? 'remote' : 'sites';
	const [ thumbnailPreview ] = useState( createThumbnailPreviewHandle< string > );
	const openAddSite = useOpenAddSite();
	const openNewChat = useOpenNewChat();
	const { sidebarSiteReorder: canReorderSectionSites, sidebarSiteInsert } =
		useConnector().capabilities;
	const queryClient = useQueryClient();
	const {
		customSections,
		liveSiteSort,
		liveSiteOrder,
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
	} = useSidebarPreferences( live );
	// Live mode lists the remote sites a chat works on directly, and their chats.

	const localSites = useSites();
	const liveSites = useLiveSites();
	const { data: sites, isLoading: sitesLoading } = live ? liveSites : localSites;

	const sessionsQuery = useSessions();
	const { isLoading: sessionsLoading, isError: sessionsError } = sessionsQuery;
	const allSessions = useMemo(
		() => sessionsQuery.data?.filter( ( session ) => isLiveSiteId( session.ownerSiteId ) === live ),
		[ live, sessionsQuery.data ]
	);
	const params = useParams( { strict: false } ) as { sessionId?: string; siteId?: string };
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	const scheduleNavigation = useSidebarNavigation();
	const activeSessionId = params.sessionId;
	const sessions = useMemo( () => getListedSessions( allSessions ), [ allSessions ] );
	const activeSiteId = params.siteId;
	const chatNavigation = useRouterState( {
		select: ( state ) => state.location.state.chatNavigation,
	} );
	const updateSitesSortOrder = useUpdateSitesSortOrder();

	const orderedSites = useMemo( () => {
		const sorted = sortSites( [ ...( sites ?? [] ) ] );
		if ( ! live ) return sorted;
		switch ( liveSiteSort ) {
			case 'domain':
				return sorted.sort( ( a, b ) =>
					getLiveSiteDomain( a ).localeCompare( getLiveSiteDomain( b ), undefined, {
						numeric: true,
					} )
				);
			case 'created': {
				const time = ( site: SiteDetails ) => {
					const date = Date.parse( site.liveCreatedAt ?? '' );
					return Number.isFinite( date ) ? date : -Infinity;
				};
				return sorted.sort( ( a, b ) => time( b ) - time( a ) );
			}
			case 'status': {
				const rank = { public: 0, 'coming-soon': 1, private: 2 };
				return sorted.sort(
					( a, b ) =>
						( a.liveVisibility ? rank[ a.liveVisibility ] : 3 ) -
						( b.liveVisibility ? rank[ b.liveVisibility ] : 3 )
				);
			}
			case 'manual': {
				const ranks = new Map( liveSiteOrder?.map( ( id, i ) => [ id, i ] ) );
				return sorted.sort(
					( a, b ) => ( ranks.get( a.id ) ?? Infinity ) - ( ranks.get( b.id ) ?? Infinity )
				);
			}
			default:
				return sorted;
		}
	}, [ sites, live, liveSiteSort, liveSiteOrder ] );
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
			getSidebarCollections( rows, sessions, {
				pins: sections ? pins : [],
				chatOrder,
				pinnedSort,
				// Live sites have already been sorted by their remote metadata.
				siteSort: live ? 'manual' : siteSort,
				chatSort,
			} ),
		[ rows, sessions, sections, pins, chatOrder, pinnedSort, live, siteSort, chatSort ]
	);
	const pinnedIsEmpty =
		sections &&
		!! groupOrder &&
		!! sites &&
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
		( activeChatNavigation === 'recent' &&
			showRecentChats &&
			recentChats.some( ( session ) => session.id === activeSessionId ) );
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
		! activeChatIsShortcut
	);

	const [ editor, setEditor ] = useState< SectionEditor | null >( null );
	const [ addLiveProvider ] = useAddableLiveProviders();
	const [ addingLiveSite, setAddingLiveSite ] = useState( false );
	const sectionBySite = new Map(
		customSections?.flatMap( ( section ) =>
			section.siteIds.map( ( id ) => [ id, section.id ] as const )
		)
	);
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

	const getRowLabel = ( row: SiteRow ) =>
		live && ( liveSiteSort === 'domain' || ! row.site.name.trim() )
			? getLiveSiteDomain( row.site ) || row.site.name
			: row.site.name;
	const openRow = useCallback(
		( siteId: string, openSite?: () => void ) => {
			toggle( siteId );
			scheduleNavigation( openSite );
		},
		[ toggle, scheduleNavigation ]
	);
	const reorderChats = useCallback(
		( row: SiteRow, ids: string[] ) =>
			saveAsync(
				{
					sidebarChatSort: 'manual',
					sidebarChatOrder: {
						...chatOrder,
						[ row.site.id ]: mergeVisibleOrder(
							[
								...new Set( [
									...( chatOrder[ row.site.id ] ?? [] ),
									...row.chats.map( ( chat ) => chat.id ),
								] ),
							],
							ids
						),
					},
				},
				__( 'Couldn’t save the chat order' )
			),
		[ chatOrder, saveAsync ]
	);
	const renderSiteRow = ( row: SiteRow, itemProps?: ReorderableItemProps ) => {
		const isChatActive = ! activeChatIsShortcut && row.site.id === activeChatSiteKey;
		const sectionProps: Omit< ComponentProps< typeof SiteSection >, 'thumbnailPreview' > = {
			itemProps,
			row,
			chats: chatsBySite.get( row.site.id ) ?? NO_CHATS,
			isChatActive,
			isContextActive: row.site.id === activeContextSiteKey,
			activeSessionId: isChatActive ? activeSessionId : undefined,
			expanded: sections && revealed.has( row.site.id ),
			loadError: sessionsError,
			reorderable,
			onOpen: sections ? openRow : undefined,
			onReorderChats: reorderChats,
			onSiteOpen,
		};
		return live ? (
			<LiveSiteSection key={ row.site.id } { ...sectionProps } rowLabel={ getRowLabel( row ) } />
		) : (
			<SiteSection key={ row.site.id } { ...sectionProps } thumbnailPreview={ thumbnailPreview } />
		);
	};

	const [ liveSiteCount, setLiveSiteCount ] = useState( readLiveSiteCount );
	useEffect( () => {
		const reset = () => setLiveSiteCount( LIVE_SITE_PAGE_SIZE );
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
		return () => window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
	}, [] );
	const renderList = ( groupRows: SiteRow[], sectionId?: string, footer?: ReactNode ) => {
		if ( ! reorderable || ( live && ! customSections ) ) {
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
									if ( ! sidebarSiteInsert || live || hit.closest( `.${ styles.groupHeader }` ) ) {
										return { element: section };
									}

									const list = hit.closest( `.${ styles.siteDropList }` );
									if ( ! list ) return;
									let row = hit.closest< HTMLElement >( `.${ styles.site }` );
									if ( ! row ) {
										const rows = Array.from(
											list.querySelectorAll< HTMLElement >( ':scope > [data-reorder-id]' )
										);
										row =
											rows.find( ( row ) => y <= row.getBoundingClientRect().bottom ) ??
											rows.at( -1 ) ??
											null;
									}
									if ( ! row || row.parentElement !== list ) return;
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
									const savedSections = live
										? stored?.sidebarLiveSections
										: stored?.sidebarSections;
									if ( ! savedSections ) return false;
									return (
										savedSections.find( ( section ) => section.siteIds.includes( siteId ) )?.id ===
										destination
									);
								},
						  }
						: undefined
				}
				getItemId={ ( row ) => row.site.id }
				getItemLabel={ getRowLabel }
				renderItem={ renderSiteRow }
				onReorder={ ( ids, movedId ) => {
					if ( live ) {
						const order = [
							...new Set( [ ...( liveSiteOrder ?? [] ), ...orderedSites.map( ( s ) => s.id ) ] ),
						];
						return saveAsync( {
							sidebarLiveSiteSort: 'manual',
							sidebarLiveSiteOrder: mergeVisibleOrder( order, ids ),
						} );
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
								orderedSites.map( ( site ) => site.id ),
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
	let listContent: ReactNode;
	if ( sitesLoading ) {
		listContent = (
			<SidebarMenu className={ styles.loadingMenu } aria-hidden="true">
				{ [ '65%', '48%', '72%', '56%', '62%', '43%' ].map( ( width ) => (
					<SidebarMenuItem key={ width }>
						<SidebarMenuSkeleton width={ width } />
					</SidebarMenuItem>
				) ) }
			</SidebarMenu>
		);
	} else if ( rows.length === 0 ) {
		if ( live ) {
			listContent = <p className={ styles.empty }>{ __( 'No sites in your account' ) }</p>;
		} else {
			listContent = sections ? null : <p className={ styles.empty }>{ __( 'No sites yet' ) }</p>;
		}
	} else if ( live && sections && ungrouped.length > liveSiteCount ) {
		const visible = ungrouped.filter(
			( row, index ) => index < liveSiteCount || row.site.id === activeSiteKey
		);
		listContent = renderList(
			visible,
			undefined,
			visible.length < ungrouped.length && (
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
	} else {
		listContent = renderList( ungrouped );
	}
	const canCollapseAll = sections && hasSeveralUnfoldedSites( siteRows, chatsBySite, revealed );
	useProvideCollapseAll( active && canCollapseAll ? collapseAll : undefined );

	if ( ! sections ) {
		return <div className={ clsx( styles.root, className ) }>{ listContent }</div>;
	}

	if ( sitesLoading ) {
		return <div className={ clsx( styles.root, className ) }>{ listContent }</div>;
	}

	const loaded = ! sitesLoading && ! sessionsLoading;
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
				session.id === activeSessionId &&
				( navigation
					? activeChatIsShortcut && activeChatNavigation === navigation
					: ! activeChatIsShortcut )
			}
			siteName={ siteName }
			navigation={ navigation }
			onShowInSite={
				navigation === 'recent'
					? ( siteId ) => {
							const sectionId = sectionBySite.get( siteId );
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

	const groups: ReactElement< ComponentProps< typeof SiteListGroup > >[] = [
		<SiteListGroup
			id="pinned"
			openRef={ openPinned }
			title={ __( 'Pinned' ) }
			hidden={ pinnedItems.length === 0 }
			itemKeys={ loaded ? pinnedItems.map( ( item ) => item.key ) : undefined }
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
					{ live ? null : (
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
			onFold={ () => fold( ungrouped.map( ( row ) => row.site.id ) ) }
			foldable={ sitesLoading || ungrouped.length > 0 || live }
			action={
				<>
					{ canCollapseAll ? (
						<SidebarIconButton
							icon={ <CollapseAllIcon /> }
							label={ __( 'Collapse all' ) }
							className={ styles.groupHoverAction }
							onClick={ collapseAll }
						/>
					) : null }
					<SitesSortMenu
						siteSort={ siteSort }
						chatSort={ chatSort }
						save={ save }
						liveSiteSort={ live ? liveSiteSort : undefined }
					/>
					{ live ? (
						<>
							<SidebarIconButton
								icon={ <SearchIcon /> }
								label={ __( 'Search remote sites' ) }
								onClick={ () => setCommandPaletteOpen( 'remote-sites' ) }
							/>
							{ addLiveProvider && (
								<SidebarIconButton
									icon={ <PlusIcon /> }
									label={ __( 'Add live site' ) }
									onClick={ () => setAddingLiveSite( true ) }
								/>
							) }
						</>
					) : (
						<SidebarIconButton
							icon={ <PlusIcon /> }
							label={ __( 'Add site' ) }
							data-tour="intro"
							onClick={ () => openAddSite() }
						/>
					) }
				</>
			}
		>
			{ listContent }
		</SiteListGroup>,
		...( customSections ?? [] ).map( ( section ) => {
			const members = siteRows.filter( ( row ) => sectionBySite.get( row.site.id ) === section.id );
			const ids = members.map( ( row ) => row.site.id );
			return (
				<SiteListGroup
					id={ customGroupId( section.id ) }
					openRef={ ( open ) => {
						if ( open ) openCustom.current.set( section.id, open );
						else openCustom.current.delete( section.id );
					} }
					title={ section.name }
					itemKeys={ loaded ? ids : undefined }
					foldable={ !! ids.length }
					onFold={ () => fold( ids ) }
					action={
						<>
							<SectionActions
								section={ section }
								onCreate={ () => setEditor( { afterGroupId: customGroupId( section.id ) } ) }
								onRename={ () => setEditor( { section } ) }
								onRemove={ () =>
									save( {
										sidebarSectionChange: { type: 'delete', sectionId: section.id },
									} )
								}
							/>
							{ ! live && (
								<SidebarIconButton
									icon={ <PlusIcon /> }
									label={ sprintf( __( 'Add site to %s' ), section.name ) }
									onClick={ () => openAddSite( 'create', { sidebarSection: section.id } ) }
								/>
							) }
						</>
					}
				>
					{ renderList( members, section.id ) }
				</SiteListGroup>
			);
		} ),
		<SiteListGroup
			id="recent"
			title={ __( 'Recent' ) }
			hidden={ ! showRecentChats || ( recentChats.length === 0 && ! sessionsError ) }
			itemKeys={ loaded ? recentChats.map( ( session ) => session.id ) : undefined }
			action={
				currentSite && (
					<SidebarIconButton
						icon={ <SquarePenIcon /> }
						label={ sprintf( __( 'New chat in %s' ), currentSite.name ) }
						onClick={ () => {
							onSiteOpen?.();
							openNewChat( currentSite.id );
						} }
					/>
				)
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
	// A group the saved order doesn't name yet goes after the group it follows by default.
	const defaultIds = [ ...byId.keys() ];
	const ids = [ ...new Set( groupOrder ) ].filter( ( id ) => byId.has( id ) );
	defaultIds.forEach( ( id, index ) => {
		if ( ! ids.includes( id ) ) ids.splice( ids.indexOf( defaultIds[ index - 1 ] ) + 1, 0, id );
	} );
	const ordered = ids.map( ( id ) => byId.get( id )! );
	const visible = ordered.filter( ( group ) => ! group.props.hidden );
	const canReorderSections = !! groupOrder && visible.length > 1;

	return (
		<div ref={ listRef } className={ clsx( styles.root, className ) }>
			<ThumbnailPreviewCard
				handle={ thumbnailPreview }
				className={ styles.siteThumbnail }
				renderThumbnail={ ( siteId ) => <SiteRowThumbnail siteId={ siteId } /> }
			/>
			<SiteSectionContext.Provider
				value={
					customSections && {
						sections: customSections,
						move: ( siteIds, sectionId ) =>
							save( { sidebarSectionChange: { type: 'moveSites', siteIds, sectionId } } ),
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
				<SidebarSelection key={ mainGroupId }>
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
				{ addingLiveSite && addLiveProvider && (
					<AddLiveSiteDialog
						provider={ addLiveProvider }
						onClose={ () => setAddingLiveSite( false ) }
					/>
				) }
				{ editor && (
					<SectionDialog
						editor={ editor }
						onClose={ () => setEditor( null ) }
						onSave={ ( name ) => {
							if ( editor.section ) {
								save( {
									sidebarSectionChange: { type: 'rename', sectionId: editor.section.id, name },
								} );
							} else {
								const sectionId = crypto.randomUUID();
								const afterGroupId = ids.includes( editor.afterGroupId )
									? editor.afterGroupId
									: mainGroupId;
								save( {
									sidebarSectionChange: {
										type: 'create',
										sectionId,
										name,
										siteIds: editor.siteIds,
									},
									sidebarGroupOrder: ids.flatMap( ( id ) =>
										id === afterGroupId ? [ id, customGroupId( sectionId ) ] : [ id ]
									),
								} );
							}
							setEditor( null );
						} }
					/>
				) }
			</SiteSectionContext.Provider>
		</div>
	);
}

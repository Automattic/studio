import { sortSites } from '@studio/common/lib/sort-sites';
import {
	createThumbnailPreviewHandle,
	PreviewFrame,
	SidebarGroupHeader,
	SidebarGroupLabel,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	Spinner,
	ThumbnailPreviewCard,
	ThumbnailTooltipImage,
} from '@studio/ds';
import { CollapseAllIcon, PlusIcon, SquarePenIcon } from '@studio/ds/icons';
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
import { useLiveSitesState } from '@/data/live-sites';
import { useSessions } from '@/data/queries/use-sessions';
import { sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { useSiteThumbnail } from '@/data/queries/use-site-thumbnail';
import { useSites, useUpdateSitesSortOrder } from '@/data/queries/use-sites';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import type { UserPreferences, AiSessionSummary } from '@/data/core';
import { useOpenNewChat } from '@/data/use-open-site';
import { getSessionTitle } from '@/features/chats';
import { useOpenAddSite } from '@/features/sites';
import { ChatRow, RetryLoadingChats } from './chat-row';
import { LiveSiteRows } from './live-site-rows';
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
import { ReorderableList, type ReorderableItemProps } from '@/features/sidebar/reorderable-list';

const customGroupId = ( sectionId: string ) => `custom-${ sectionId }`;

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

	return ( openSite?: () => void ) => {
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
	};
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
	const [ thumbnailPreview ] = useState( createThumbnailPreviewHandle< string > );
	const openAddSite = useOpenAddSite();
	const openNewChat = useOpenNewChat();
	const { data: sites, isLoading: sitesLoading } = useSites();
	const liveSites = useLiveSitesState().sites;
	const { data: allSessions, isLoading: sessionsLoading, isError: sessionsError } = useSessions();
	const params = useParams( { strict: false } ) as { sessionId?: string; siteId?: string };
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	const scheduleNavigation = useSidebarNavigation();
	const activeSessionId = params.sessionId;
	const sessions = useMemo( () => getListedSessions( allSessions ), [ allSessions ] );
	const activeSiteId = params.siteId;
	const chatNavigation = useRouterState( {
		select: ( state ) => state.location.state.chatNavigation,
	} );
	const { sidebarSiteReorder: canReorderSectionSites, sidebarSiteInsert } =
		useConnector().capabilities;
	const updateSitesSortOrder = useUpdateSitesSortOrder();
	const queryClient = useQueryClient();
	const {
		customSections,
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
	} = useSidebarPreferences();

	const orderedSites = useMemo( () => sortSites( [ ...( sites ?? [] ) ] ), [ sites ] );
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
	const { pinnedItems, siteRows, chatsBySite, recentChats } = getSidebarCollections(
		rows,
		sessions,
		{
			pins: sections ? pins : [],
			chatOrder,
			pinnedSort,
			siteSort,
			chatSort,
		}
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

	const renderSiteRow = ( row: SiteRow, itemProps?: ReorderableItemProps ) => (
		<SiteSection
			key={ row.site.id }
			thumbnailPreview={ thumbnailPreview }
			itemProps={ itemProps }
			row={ row }
			chats={ chatsBySite.get( row.site.id ) ?? [] }
			isChatActive={ ! activeChatIsShortcut && row.site.id === activeChatSiteKey }
			isContextActive={ row.site.id === activeContextSiteKey }
			activeSessionId={ activeChatIsShortcut ? undefined : activeSessionId }
			expanded={ sections && revealed.has( row.site.id ) }
			loadError={ sessionsError }
			reorderable={ reorderable }
			onOpen={
				sections
					? ( openSite ) => {
							toggle( row.site.id );
							scheduleNavigation( openSite );
					  }
					: undefined
			}
			onReorderChats={ ( ids ) =>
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
				)
			}
			onSiteOpen={ onSiteOpen }
		/>
	);

	const renderList = ( groupRows: SiteRow[], sectionId?: string ) => {
		if ( ! reorderable ) {
			return <SidebarMenu>{ groupRows.map( ( row ) => renderSiteRow( row ) ) }</SidebarMenu>;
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
									const savedSections = queryClient.getQueryData< UserPreferences >(
										USER_PREFERENCES_QUERY_KEY
									)?.sidebarSections;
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
				getItemLabel={ ( row ) => row.site.name }
				renderItem={ renderSiteRow }
				onReorder={ ( ids, movedId ) => {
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
			/>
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
		listContent = sections ? null : <p className={ styles.empty }>{ __( 'No sites yet' ) }</p>;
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
					item.row ? item.row.site.name : getSessionTitle( item.session )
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
			id="sites"
			openRef={ openSites }
			title={ __( 'Sites' ) }
			itemKeys={ loaded ? ungrouped.map( ( row ) => row.site.id ) : undefined }
			onFold={ () => fold( ungrouped.map( ( row ) => row.site.id ) ) }
			foldable={ sitesLoading || ungrouped.length > 0 }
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
					<SitesSortMenu siteSort={ siteSort } chatSort={ chatSort } save={ save } />
					<SidebarIconButton
						icon={ <PlusIcon /> }
						label={ __( 'Add site' ) }
						data-tour="intro"
						onClick={ () => openAddSite() }
					/>
				</>
			}
		>
			{ listContent }
		</SiteListGroup>,
		...( liveSites.length > 0
			? [
					<SiteListGroup
						id="live"
						title={ __( 'Live' ) }
						itemKeys={ liveSites.map( ( site ) => String( site.blogId ) ) }
					>
						<LiveSiteRows sites={ liveSites } onOpen={ onSiteOpen } />
					</SiteListGroup>,
			  ]
			: [] ),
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
							<SidebarIconButton
								icon={ <PlusIcon /> }
								label={ sprintf( __( 'Add site to %s' ), section.name ) }
								onClick={ () => openAddSite( 'create', { sidebarSection: section.id } ) }
							/>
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
	const ids = [ ...new Set( [ ...( groupOrder ?? [] ), ...byId.keys() ] ) ].filter( ( id ) =>
		byId.has( id )
	);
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
									: 'sites';
							setEditor( { siteIds, afterGroupId } );
						},
					}
				}
			>
				<SidebarSelection>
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
										group.props.id === 'sites'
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
									: 'sites';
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

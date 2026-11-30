import { sortSites } from '@studio/common/lib/sort-sites';
import { IconButton, SidebarMenu, SidebarMenuItem, SidebarMenuSkeleton } from '@studio/ds';
import { CollapseAllIcon, PlusIcon } from '@studio/ds/icons';
import { useParams, useRouter, useRouterState } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useSessions } from '@/data/queries/use-sessions';
import { sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { useSites, useUpdateSitesSortOrder } from '@/data/queries/use-sites';
import { getSessionTitle } from '@/features/chats';
import { useOpenAddSite } from '@/features/sites';
import { ChatRow, RetryLoadingChats } from './chat-row';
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
import type { AiSessionSummary } from '@/data/core';
import { ReorderableList, type ReorderableItemProps } from '@/features/sidebar/reorderable-list';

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
	const openAddSite = useOpenAddSite();
	const { data: sites, isLoading: sitesLoading } = useSites();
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
	const updateSitesSortOrder = useUpdateSitesSortOrder();
	const {
		customSections,
		pins,
		chatOrder,
		pinnedSort,
		siteSort,
		chatSort,
		showRecentChats,
		autoCollapseSites,
		save,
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
	const moveSite = (
		siteId: string | undefined,
		sectionId: string | undefined,
		next = customSections ?? []
	) => {
		const pin = `site:${ siteId }`;
		save( {
			sidebarSections: siteId
				? next.map( ( section ) => ( {
						...section,
						siteIds:
							section.id === sectionId
								? [ ...new Set( [ ...section.siteIds, siteId ] ) ]
								: section.siteIds.filter( ( id ) => id !== siteId ),
				  } ) )
				: next,
			...( siteId && pins.includes( pin )
				? { sidebarPins: pins.filter( ( key ) => key !== pin ) }
				: {} ),
		} );
	};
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
				save(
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

	const renderList = ( groupRows: SiteRow[] ) => {
		if ( ! reorderable ) {
			return <SidebarMenu>{ groupRows.map( ( row ) => renderSiteRow( row ) ) }</SidebarMenu>;
		}
		return (
			<SidebarReorderableList
				items={ groupRows }
				getItemId={ ( row ) => row.site.id }
				getItemLabel={ ( row ) => row.site.name }
				renderItem={ renderSiteRow }
				onReorder={ ( ids ) =>
					updateSitesSortOrder.mutate(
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
				}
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

	return (
		<div ref={ listRef } className={ clsx( styles.root, className ) }>
			<SiteSectionContext.Provider
				value={
					customSections && {
						sections: customSections,
						move: moveSite,
						create: ( siteId ) => setEditor( { siteId } ),
					}
				}
			>
				<SidebarSelection>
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
								<PinnedSortMenu pinnedSort={ pinnedSort } save={ save } />
								<IconButton
									variant="muted-ghost"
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
								save( { sidebarPins: mergeVisibleOrder( pins, ids ), sidebarPinnedSort: 'manual' } )
							}
							onDragStart={ ( item ) => item.row && fold( [ item.row.site.id ] ) }
						/>
					</SiteListGroup>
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
									<IconButton
										variant="muted-ghost"
										icon={ <CollapseAllIcon /> }
										label={ __( 'Collapse all' ) }
										className={ styles.groupHoverAction }
										onClick={ collapseAll }
									/>
								) : null }
								<SitesSortMenu siteSort={ siteSort } chatSort={ chatSort } save={ save } />
								<IconButton
									variant="muted-ghost"
									icon={ <PlusIcon /> }
									label={ __( 'Add site' ) }
									onClick={ () => openAddSite() }
								/>
							</>
						}
					>
						{ listContent }
					</SiteListGroup>
					{ !! customSections?.length && (
						<ReorderableList
							className={ styles.sectionList }
							previewClassName={ styles.sectionPreview }
							items={ customSections }
							getItemId={ ( section ) => section.id }
							getItemLabel={ ( section ) => section.name }
							handleSelector={ `.${ styles.groupHeader } > :first-child` }
							disabled={ customSections.length < 2 }
							onReorder={ ( ids ) => {
								const byId = new Map(
									customSections.map( ( section ) => [ section.id, section ] )
								);
								save( { sidebarSections: ids.map( ( id ) => byId.get( id )! ) } );
							} }
							renderItem={ ( section, props ) => {
								const members = siteRows.filter(
									( row ) => sectionBySite.get( row.site.id ) === section.id
								);
								const ids = members.map( ( row ) => row.site.id );
								return (
									<li { ...props } inert={ props[ 'aria-hidden' ] }>
										<SiteListGroup
											id={ `custom-${ section.id }` }
											openRef={
												props[ 'aria-hidden' ]
													? undefined
													: ( open ) => {
															if ( open ) openCustom.current.set( section.id, open );
															else openCustom.current.delete( section.id );
													  }
											}
											title={ section.name }
											itemKeys={ loaded ? ids : undefined }
											foldable={ !! ids.length }
											onFold={ () => fold( ids ) }
											action={
												<>
													<SectionActions
														section={ section }
														onCreate={ () => setEditor( {} ) }
														onRename={ () => setEditor( { section } ) }
														onRemove={ () =>
															save( {
																sidebarSections: customSections.filter(
																	( item ) => item.id !== section.id
																),
															} )
														}
													/>
													<IconButton
														variant="muted-ghost"
														icon={ <PlusIcon /> }
														label={ sprintf( __( 'Add site to %s' ), section.name ) }
														onClick={ () =>
															openAddSite( 'create', { sidebarSection: section.id } )
														}
													/>
												</>
											}
										>
											{ ! props[ 'aria-hidden' ] && renderList( members ) }
										</SiteListGroup>
									</li>
								);
							} }
						/>
					) }
					{ showRecentChats ? (
						<SiteListGroup
							id="recent"
							title={ __( 'Recent' ) }
							hidden={ recentChats.length === 0 && ! sessionsError }
							itemKeys={ loaded ? recentChats.map( ( session ) => session.id ) : undefined }
						>
							<SidebarMenu>
								{ sessionsError ? (
									<RetryLoadingChats />
								) : (
									recentChats.map( ( session ) =>
										renderChat( session, undefined, undefined, 'recent' )
									)
								) }
							</SidebarMenu>
						</SiteListGroup>
					) : null }
				</SidebarSelection>
				{ editor && (
					<SectionDialog
						editor={ editor }
						onClose={ () => setEditor( null ) }
						onSave={ ( name ) => {
							if ( editor.section )
								save( {
									sidebarSections: customSections?.map( ( section ) =>
										section.id === editor.section?.id ? { ...section, name } : section
									),
								} );
							else {
								const id = crypto.randomUUID();
								moveSite( editor.siteId, id, [
									...( customSections ?? [] ),
									{ id, name, siteIds: [] },
								] );
							}
							setEditor( null );
						} }
					/>
				) }
			</SiteSectionContext.Provider>
		</div>
	);
}

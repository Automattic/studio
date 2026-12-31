import {
	Menu,
	Popover,
	ResizeHandle,
	ResizeOverlay,
	StudioIcon,
	useHasOpenDialog,
} from '@studio/ds';
import { useMediaQuery, useScrollFade } from '@studio/ds/hooks';
import { useParams } from '@tanstack/react-router';
import { useResizeSettling } from '@/data/use-resize-settling';
import { __, isRTL } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { useConnector } from '@/data/core';
import { useTourProgress } from '@/data/queries/use-tour-progress';
import { useFullscreen } from '@/data/host/use-fullscreen';
import { useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import {
	PANEL_WIDTHS_RESET_EVENT,
	PANEL_SPLIT_MIN_WIDTH,
	SIDEBAR_COLLAPSED_STORAGE_KEY,
	SIDEBAR_PANEL_CONFIG,
	SIDEBAR_PANEL_STORAGE_KEY,
} from '@/data/resizable-panels';
import {
	SidebarHeaderActionContext,
	SidebarCollapsedContext,
	SidebarFlyoutContext,
	SidebarOpenContext,
	SidebarToggleContext,
	type SidebarFlyoutState,
} from '@/data/use-sidebar-collapsed';
import { registerSidebar } from '@/data/sidebar-control';
import { UserMenu } from '@/features/account';
import { AppToasts } from '@/features/notifications';
import { SidebarHeader } from '@/features/sidebar/sidebar-header';
import { SiteList } from '@/features/sidebar/site-list';
import {
	SidebarOrganizationContext,
	useSidebarOrganization,
	type SidebarOrganization,
} from '../site-list/sidebar-organization';
import { WorkspaceNavigation } from '@/features/sidebar/workspace-navigation';
import { useStoredFlag } from '@/lib/stored-map';
import styles from './style.module.css';
import { useResizablePanel } from './use-resizable-panel';
import { useSidebarWindowButtons } from './use-sidebar-window-buttons';
import type { CSSProperties, MouseEvent, PointerEvent, ReactNode, Ref, RefObject } from 'react';

const MAC_MENU_PADDING = { top: 48, right: 5, bottom: 5, left: 5 };
const HOVER_DELAY_MS = 120;

const findToggle = () =>
	[ ...document.querySelectorAll< HTMLElement >( '[data-sidebar-toggle]' ) ].find(
		( toggle ) => ! toggle.closest( '[inert], [aria-hidden="true"]' )
	);

// Attaching the scroll fade should not render both site lists again as the flyout opens.
function SidebarScroll( {
	active,
	scrollRef,
	children,
}: {
	active: boolean;
	scrollRef: RefObject< HTMLDivElement | null >;
	children: ReactNode;
} ) {
	const setFade = useScrollFade< HTMLDivElement >();
	const setRef = useCallback(
		( node: HTMLDivElement | null ) => {
			scrollRef.current = node;
			setFade( node );
		},
		[ scrollRef, setFade ]
	);
	return (
		<div ref={ setRef } className={ styles.sidebarScroll } inert={ ! active }>
			{ children }
		</div>
	);
}

function SidebarContents( {
	organization,
	active,
	hasMacTitleBar,
	onSiteOpen,
	scrollRef,
}: {
	organization: SidebarOrganization;
	active: boolean;
	hasMacTitleBar: boolean;
	onSiteOpen?: () => void;
	scrollRef: RefObject< HTMLDivElement | null >;
} ) {
	return (
		<>
			<SidebarScroll active={ active } scrollRef={ scrollRef }>
				<Menu.CollisionPaddingContext.Provider
					value={ hasMacTitleBar ? MAC_MENU_PADDING : undefined }
				>
					<SiteList
						sections
						organization={ organization }
						active={ active }
						onSiteOpen={ onSiteOpen }
					/>
				</Menu.CollisionPaddingContext.Provider>
			</SidebarScroll>
			<div className={ styles.sidebarFooter } inert={ ! active }>
				<UserMenu />
			</div>
		</>
	);
}

interface SidebarFlyout {
	state: SidebarFlyoutState;
	instant?: boolean;
}

interface SidebarLayoutProps {
	children: ReactNode;
	panelToggleRef?: Ref< ( open: boolean ) => void >;
	panelOpen?: boolean;
	chatOnly?: boolean;
	showSidebar?: boolean;
	sessionSiteId?: string;
}
export function SidebarLayout( {
	children,
	panelToggleRef,
	panelOpen = false,
	chatOnly = false,
	showSidebar = true,
	sessionSiteId,
}: SidebarLayoutProps ) {
	const connector = useConnector();
	const hosted = ! connector.capabilities.localMachine;
	const fullscreen = useFullscreen();
	const hasMacTitleBar = connector.reservesTrafficLightSpace && ! fullscreen;
	const hasOpenDialog = useHasOpenDialog();
	const { data: progress } = useTourProgress();
	const touringSites =
		( progress?.step === 'intro' || progress?.step === 'more-sites' ) &&
		! progress.pause &&
		! hasOpenDialog;
	const hasCoarsePointer = useMediaQuery( '(any-pointer: coarse)' );
	const [ savedCollapsed, setCollapsed ] = useStoredFlag( SIDEBAR_COLLAPSED_STORAGE_KEY, false );
	const [ collapsedForPanel, setCollapsedForPanel ] = useState( false );
	const collapsed = savedCollapsed || collapsedForPanel;
	const sidebarResize = useResizablePanel( {
		config: SIDEBAR_PANEL_CONFIG,
		storageKey: SIDEBAR_PANEL_STORAGE_KEY,
		onCollapse: () => setCollapsed( true ),
	} );
	const { local, live } = useWorkspaceSiteLists();
	const { siteId } = useParams( { strict: false } ) as { siteId?: string };
	const organization = useSidebarOrganization( {
		showSidebar,
		liveSites: live.data,
		liveSitesLoading: live.isPending || live.isError,
		hasLocalSites: !! local.data?.length,
		localSitesLoading: local.isLoading,
		activeSiteId: sessionSiteId ?? siteId,
	} );
	const workspaceLoaded = local.isSuccess && ! live.isPending;
	// In Multiplayer, the local sidebar also starts channels without a site.
	const canAddChannel = organization.enabled && !! connector.changeOrganizationChannel;
	const emptyWorkspace =
		workspaceLoaded && ! local.data.length && ! live.data?.length && ! canAddChannel;

	const [ flyout, setFlyout ] = useState< SidebarFlyout >( { state: 'closed' } );
	const [ retainFlyout, setRetainFlyout ] = useState( false );
	const sidebarFlyoutVisible = flyout.state !== 'closed';
	if ( ! showSidebar && sidebarFlyoutVisible ) setFlyout( { state: 'closed' } );
	const peek = flyout.state === 'hover';
	const sidebarFlyoutOpen = flyout.state === 'open';
	const focusDockedSidebar = useRef( false );
	const focusHeaderToggle = useRef( false );
	const dockedSidebarRef = useRef< HTMLElement >( null );
	const dockedSidebarScrollRef = useRef< HTMLDivElement >( null );
	const dockScrollTop = useRef( 0 );
	const sidebarEdge = useRef< HTMLDivElement >( null );
	const pointerOnSidebarEdge = useRef( false );
	const dragRelease = useRef< { x: number; y: number } | null >( null );
	const restoreSidebarFlyoutFocus = useRef( false );
	const restoreSidebarDialogFocus = useRef( false );
	const sidebarFlyoutRef = useRef< HTMLDivElement >( null );
	const workspaceRef = useRef< HTMLElement >( null );
	const sidebarFlyoutAnchor = useRef< HTMLDivElement >( null );
	const hoverTimer = useRef< ReturnType< typeof setTimeout > | undefined >( undefined );
	const clearHoverTimer = useCallback( () => clearTimeout( hoverTimer.current ), [] );
	const closeSidebarFlyout = useCallback(
		( instant = false ) => {
			clearHoverTimer();
			setFlyout( { state: 'closed', instant } );
		},
		[ clearHoverTimer ]
	);
	useEffect( () => {
		if ( ! peek ) return;
		const dismissPeek = ( event: KeyboardEvent ) => {
			if ( event.target instanceof Element && event.target.closest( `.${ styles.sidebarFlyout }` ) )
				return;
			if ( event.key === 'Tab' || event.key.startsWith( 'Arrow' ) ) {
				closeSidebarFlyout( true );
			}
		};
		document.addEventListener( 'keydown', dismissPeek, true );
		return () => document.removeEventListener( 'keydown', dismissPeek, true );
	}, [ peek, closeSidebarFlyout ] );
	useLayoutEffect( () => {
		if ( collapsedForPanel && ! panelOpen ) {
			closeSidebarFlyout();
			setCollapsedForPanel( false );
		}
	}, [ collapsedForPanel, panelOpen, closeSidebarFlyout ] );
	useEffect( () => {
		if ( hasOpenDialog ) {
			pointerOnSidebarEdge.current = false;
			if ( sidebarFlyoutVisible ) {
				setRetainFlyout( true );
				restoreSidebarDialogFocus.current = true;
			}
			restoreSidebarFlyoutFocus.current = false;
			closeSidebarFlyout();
		} else if ( restoreSidebarDialogFocus.current ) {
			restoreSidebarDialogFocus.current = false;
			setRetainFlyout( false );
			const frame = requestAnimationFrame( () => findToggle()?.focus( { preventScroll: true } ) );
			return () => cancelAnimationFrame( frame );
		}
	}, [ hasOpenDialog, sidebarFlyoutVisible, closeSidebarFlyout ] );
	useEffect( () => {
		const reopen = () => {
			closeSidebarFlyout();
			setCollapsedForPanel( false );
			setCollapsed( false );
		};
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reopen );
		return () => window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reopen );
	}, [ closeSidebarFlyout, setCollapsed ] );
	// A narrow window unpins the sidebar; widening it never pins it automatically.
	const overlay = sidebarResize.viewportWidth - sidebarResize.width < PANEL_SPLIT_MIN_WIDTH;
	const wasEmptyWorkspace = useRef( false );
	useEffect( () => {
		if ( hosted || ! workspaceLoaded ) return;
		if ( emptyWorkspace || ( wasEmptyWorkspace.current && ! overlay ) ) {
			setCollapsed( emptyWorkspace );
		}
		wasEmptyWorkspace.current = emptyWorkspace;
	}, [ hosted, workspaceLoaded, emptyWorkspace, overlay, setCollapsed ] );
	useEffect( () => {
		if ( overlay && showSidebar ) setCollapsed( true );
		return clearHoverTimer;
	}, [ overlay, showSidebar, setCollapsed, clearHoverTimer ] );
	const [ wasOverlay, setWasOverlay ] = useState( overlay );
	if ( wasOverlay !== overlay ) {
		setWasOverlay( overlay );
		setFlyout( { state: ! overlay && sidebarFlyoutVisible ? 'hover' : 'closed' } );
	}
	const docked = showSidebar && ! overlay && ! collapsed;
	const settling = useResizeSettling( sidebarResize.isResizing, docked ? 'docked' : 'collapsed' );
	useLayoutEffect( () => {
		const release = dragRelease.current;
		dragRelease.current = null;
		const edge = sidebarEdge.current?.getBoundingClientRect();
		// A release over the newly exposed edge isn't a fresh hover.
		pointerOnSidebarEdge.current = !! (
			edge &&
			release &&
			release.x >= edge.left &&
			release.x < edge.right &&
			release.y >= edge.top &&
			release.y < edge.bottom
		);
	}, [ docked, sidebarResize.isResizing ] );
	useImperativeHandle(
		panelToggleRef,
		() => ( open ) => {
			closeSidebarFlyout();
			setCollapsedForPanel( open && docked );
			if ( ! open && ! overlay && savedCollapsed ) setCollapsed( false );
		},
		[ closeSidebarFlyout, docked, overlay, savedCollapsed, setCollapsed ]
	);
	const open = docked || sidebarFlyoutOpen;
	useSidebarWindowButtons( fullscreen );
	useLayoutEffect( () => {
		if ( docked && focusDockedSidebar.current ) {
			focusDockedSidebar.current = false;
			findToggle()?.focus( { preventScroll: true } );
		}
		if ( docked && dockedSidebarScrollRef.current ) {
			dockedSidebarScrollRef.current.scrollTop = dockScrollTop.current;
			dockScrollTop.current = 0;
		}
		if ( sidebarFlyoutVisible && sidebarFlyoutRef.current ) sidebarFlyoutRef.current.scrollTop = 0;
	}, [ docked, sidebarFlyoutVisible ] );
	useLayoutEffect( () => {
		if (
			! docked &&
			( focusHeaderToggle.current || dockedSidebarRef.current?.contains( document.activeElement ) )
		) {
			focusHeaderToggle.current = false;
			findToggle()?.focus( { preventScroll: true } );
		}
	}, [ docked ] );
	const hoverEnter = useCallback( () => {
		clearHoverTimer();
		if ( ! hasOpenDialog && ! open && ! peek ) {
			hoverTimer.current = setTimeout( () => {
				setFlyout( { state: 'hover' } );
			}, HOVER_DELAY_MS );
		}
	}, [ clearHoverTimer, hasOpenDialog, open, peek ] );
	const hoverLeave = useCallback( () => {
		clearHoverTimer();
		if ( peek ) {
			hoverTimer.current = setTimeout( () => setFlyout( { state: 'closed' } ), HOVER_DELAY_MS );
		}
	}, [ clearHoverTimer, peek ] );
	const handleWindowLeave = ( event: PointerEvent ) => {
		const wasOnEdge = pointerOnSidebarEdge.current;
		pointerOnSidebarEdge.current = false;
		if (
			wasOnEdge ||
			open ||
			hasOpenDialog ||
			event.pointerType !== 'mouse' ||
			event.buttons !== 0 ||
			event.nativeEvent.relatedTarget
		)
			return;
		const edge = sidebarEdge.current?.getBoundingClientRect();
		if (
			edge &&
			event.clientY >= edge.top &&
			event.clientY < edge.bottom &&
			( isRTL() ? event.clientX >= edge.left : event.clientX <= edge.right )
		) {
			clearHoverTimer();
			setFlyout( { state: 'hover' } );
		}
	};
	// The edge is transparent to touch, so track the mouse on the workspace instead.
	const handleMouseMoveOnTouchDevice = ( event: PointerEvent ) => {
		if ( event.pointerType !== 'mouse' || event.buttons !== 0 ) return;
		const edge = sidebarEdge.current?.getBoundingClientRect();
		const overEdge =
			!! edge &&
			event.clientX >= edge.left &&
			event.clientX < edge.right &&
			event.clientY >= edge.top &&
			event.clientY < edge.bottom;
		if ( overEdge === pointerOnSidebarEdge.current ) return;
		pointerOnSidebarEdge.current = overEdge;
		if ( overEdge ) hoverEnter();
		else if (
			! ( event.target instanceof Element && event.target.closest( `.${ styles.sidebarFlyout }` ) )
		)
			hoverLeave();
	};
	const toggleSidebar = useCallback(
		( event?: MouseEvent ) => {
			if ( hasOpenDialog ) return;
			pointerOnSidebarEdge.current = false;
			if ( peek && ! overlay ) dockScrollTop.current = sidebarFlyoutRef.current?.scrollTop ?? 0;
			const focusedToggle = document.activeElement?.hasAttribute( 'data-sidebar-toggle' );
			focusDockedSidebar.current = ! overlay && ( peek || ( collapsed && !! focusedToggle ) );
			focusHeaderToggle.current = ! overlay && ! collapsed && !! focusedToggle;
			clearHoverTimer();
			if ( overlay ) {
				restoreSidebarFlyoutFocus.current = true;
				setFlyout( { state: sidebarFlyoutOpen ? 'closed' : 'open', instant: ! event?.detail } );
				if ( peek )
					sidebarFlyoutRef.current
						?.querySelector< HTMLElement >( 'button:not(:disabled)' )
						?.focus( { preventScroll: true } );
			} else {
				setFlyout( { state: 'closed' } );
				setCollapsedForPanel( false );
				setCollapsed( ! collapsed );
			}
		},
		[ hasOpenDialog, overlay, sidebarFlyoutOpen, collapsed, peek, setCollapsed, clearHoverTimer ]
	);
	const sidebarStyle = {
		'--sidebar-width': `${ sidebarResize.width }px`,
		'--sidebar-collapse': docked ? sidebarResize.collapseProgress : 1,
	} as CSSProperties;

	const sidebarToggle = showSidebar ? toggleSidebar : undefined;
	const headerAction = showSidebar ? <WorkspaceNavigation /> : null;
	useEffect(
		() =>
			sidebarToggle &&
			registerSidebar( { open, toggle: hasOpenDialog ? undefined : sidebarToggle } ),
		[ open, hasOpenDialog, sidebarToggle ]
	);
	useEffect(
		() => sidebarToggle && connector.onToggleSidebar( sidebarToggle ),
		[ connector, sidebarToggle ]
	);

	return (
		<SidebarHeaderActionContext.Provider value={ headerAction }>
			<SidebarCollapsedContext.Provider value={ ! docked }>
				<SidebarOpenContext.Provider value={ open }>
					<SidebarToggleContext.Provider value={ sidebarToggle }>
						<SidebarFlyoutContext.Provider value={ flyout.state }>
							<div
								className={ styles.root }
								onMouseUpCapture={ ( event ) => {
									if ( sidebarResize.isResizing ) {
										dragRelease.current = { x: event.clientX, y: event.clientY };
									}
								} }
								data-mac-title-bar={ hasMacTitleBar || undefined }
								data-sidebar-settling={ settling || undefined }
								data-sidebar-below-header={
									( ( overlay || hosted ) && ! hasMacTitleBar ) || undefined
								}
								style={ sidebarStyle }
								onPointerEnter={ ( event ) => {
									if ( peek && event.pointerType === 'mouse' ) hoverLeave();
								} }
								onPointerLeave={ hosted ? undefined : handleWindowLeave }
								onPointerMove={
									! hosted && hasCoarsePointer ? handleMouseMoveOnTouchDevice : undefined
								}
							>
								{ hosted && ( ! showSidebar || docked ) && (
									<span className={ styles.brand }>
										{ ! showSidebar && <StudioIcon className={ styles.brandIcon } /> }
										WordPress Studio
									</span>
								) }
								{ ! hosted && ! docked && ! hasOpenDialog && (
									<div
										ref={ sidebarEdge }
										className={ styles.sidebarEdge }
										aria-hidden="true"
										onPointerEnter={ ( event ) => {
											if (
												! pointerOnSidebarEdge.current &&
												event.pointerType === 'mouse' &&
												event.buttons === 0
											)
												hoverEnter();
										} }
										onPointerLeave={ () => {
											pointerOnSidebarEdge.current = false;
											hoverLeave();
										} }
									/>
								) }
								<div className={ styles.windowDragStrip } aria-hidden="true" />
								<div
									className={ clsx( styles.windowDragStrip, styles.windowDragStripBottom ) }
									aria-hidden="true"
								/>
								<div
									ref={ sidebarFlyoutAnchor }
									className={ styles.sidebarFlyoutAnchor }
									aria-hidden
								/>
								{ showSidebar && ( ! docked || retainFlyout ) && (
									<Popover.Root
										open={ sidebarFlyoutVisible }
										onOpenChange={ ( next, details ) => {
											if (
												details.reason === 'escape-key' &&
												sidebarFlyoutRef.current?.querySelector( '[data-selected]' )
											) {
												details.cancel();
												return;
											}
											const target = details.event.target;
											if (
												target instanceof Element &&
												target.closest( '[data-sidebar-toggle]' )
											) {
												details.cancel();
												return;
											}
											if ( ! next ) {
												closeSidebarFlyout( details.reason === 'escape-key' );
											}
										} }
									>
										<Popover.Popup
											instant={ flyout.instant }
											preserveWindowDrag={ touringSites }
											// Sidebar items own dialogs that must survive the flyout closing.
											keepMounted={ hasOpenDialog && ( sidebarFlyoutVisible || retainFlyout ) }
											container={ workspaceRef }
											anchor={ sidebarFlyoutAnchor }
											side="bottom"
											align="start"
											sideOffset={ 0 }
											collisionPadding={ 0 }
											initialFocus={ () =>
												sidebarFlyoutOpen
													? sidebarFlyoutRef.current?.querySelector< HTMLElement >(
															'button:not(:disabled)'
													  ) ?? false
													: false
											}
											finalFocus={ () => {
												if ( ! restoreSidebarFlyoutFocus.current ) return false;
												restoreSidebarFlyoutFocus.current = false;
												const focused = document.activeElement;
												if (
													focused &&
													workspaceRef.current?.contains( focused ) &&
													! focused.closest( `.${ styles.sidebarFlyout }` )
												) {
													return false;
												}
												return findToggle() ?? false;
											} }
											aria-label={ __( 'Sidebar' ) }
											className={ styles.sidebarFlyout }
										>
											<aside
												className={ styles.sidebarFlyoutContents }
												onPointerEnter={ clearHoverTimer }
												onPointerLeave={ hoverLeave }
											>
												<SidebarContents
													organization={ organization }
													active={ sidebarFlyoutVisible }
													hasMacTitleBar={ hasMacTitleBar }
													onSiteOpen={ closeSidebarFlyout }
													scrollRef={ sidebarFlyoutRef }
												/>
											</aside>
										</Popover.Popup>
									</Popover.Root>
								) }
								{ showSidebar && (
									<div
										className={ clsx(
											styles.sidebarFrame,

											sidebarResize.isResizing && styles.sidebarResizing
										) }
										aria-hidden={ ! docked || undefined }
									>
										<aside ref={ dockedSidebarRef } className={ styles.sidebar }>
											<SidebarHeader />
											<SidebarContents
												organization={ organization }
												active={ docked }
												hasMacTitleBar={ hasMacTitleBar }
												scrollRef={ dockedSidebarScrollRef }
											/>
										</aside>
									</div>
								) }
								<main
									ref={ workspaceRef }
									className={ styles.main }
									data-sidebar-flyout-over-header={
										( peek && ! hosted ) || ( hasMacTitleBar && sidebarFlyoutOpen ) || undefined
									}
								>
									{ sidebarFlyoutVisible ? (
										<button
											type="button"
											className={ styles.sidebarFlyoutBackdrop }
											aria-label={ __( 'Close sidebar' ) }
											tabIndex={ -1 }
											onClick={ () => closeSidebarFlyout() }
										/>
									) : null }
									{ docked ? (
										<ResizeHandle
											className={ styles.resizeHandle }
											label={ __( 'Resize sidebar' ) }
											minWidth={ sidebarResize.minWidth }
											maxWidth={ sidebarResize.maxWidth }
											width={ sidebarResize.width }
											onResizeStart={ sidebarResize.handleResizeStart }
											onKeyDown={ sidebarResize.handleKeyDown }
											onDoublePress={ toggleSidebar }
										/>
									) : null }
									<SidebarOrganizationContext.Provider value={ organization }>
										{ children }
									</SidebarOrganizationContext.Provider>
								</main>
								{ sidebarResize.isResizing ? <ResizeOverlay /> : null }
								<AppToasts topCenter={ chatOnly } />
							</div>
						</SidebarFlyoutContext.Provider>
					</SidebarToggleContext.Provider>
				</SidebarOpenContext.Provider>
			</SidebarCollapsedContext.Provider>
		</SidebarHeaderActionContext.Provider>
	);
}

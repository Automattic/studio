import { Menu, Popover, ResizeHandle, ResizeOverlay, useHasOpenDialog } from '@studio/ds';
import { useMediaQuery, useScrollFade } from '@studio/ds/hooks';
import { getMotionDuration } from '@studio/ds/theme';
import { __, isRTL } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
	SidebarOpenContext,
	SidebarHoverContext,
	SidebarToggleContext,
} from '@/data/use-sidebar-collapsed';
import { UserMenu } from '@/features/account';
import { AppToasts } from '@/features/notifications';
import { SidebarHeader } from '@/features/sidebar/sidebar-header';
import { SiteList } from '@/features/sidebar/site-list';
import { useStoredFlag } from '@/lib/stored-map';
import appIcon from '../../../../../studio/assets/studio-app-icon.ico';
import styles from './style.module.css';
import { useResizablePanel } from './use-resizable-panel';
import { useSidebarWindowButtons } from './use-sidebar-window-buttons';
import type { CSSProperties, PointerEvent, ReactNode, RefCallback } from 'react';

const MAC_MENU_PADDING = { top: 48, right: 5, bottom: 5, left: 5 };
const HOVER_OPEN_DELAY_MS = 180;
const HOVER_CLOSE_DELAY_MS = 350;

const findToggle = () =>
	[ ...document.querySelectorAll< HTMLElement >( '[data-sidebar-toggle]' ) ].find(
		( toggle ) => ! toggle.closest( '[inert], [aria-hidden="true"]' )
	);

function SidebarContents( {
	active,
	hasMacTitleBar,
	onSiteOpen,
	scrollRef,
}: {
	active: boolean;
	hasMacTitleBar: boolean;
	onSiteOpen?: () => void;
	scrollRef: RefCallback< HTMLDivElement >;
} ) {
	return (
		<>
			<div ref={ scrollRef } className={ styles.sidebarScroll } inert={ ! active }>
				<Menu.CollisionPaddingContext.Provider
					value={ hasMacTitleBar ? MAC_MENU_PADDING : undefined }
				>
					<SiteList sections active={ active } onSiteOpen={ onSiteOpen } />
				</Menu.CollisionPaddingContext.Provider>
			</div>
			<div className={ styles.sidebarFooter } inert={ ! active }>
				<UserMenu />
			</div>
		</>
	);
}

interface SidebarLayoutProps {
	children: ReactNode;
	headerAction?: ReactNode;
	chatOnly?: boolean;
}
export function SidebarLayout( props: SidebarLayoutProps ) {
	const { capabilities } = useConnector();
	if ( capabilities.guest ) {
		return (
			<div className={ styles.root }>
				<main className={ styles.main }>{ props.children }</main>
				<AppToasts topCenter={ props.chatOnly } />
			</div>
		);
	}
	return <WorkspaceSidebar { ...props } />;
}
function WorkspaceSidebar( { children, headerAction, chatOnly = false }: SidebarLayoutProps ) {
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
	const [ collapsed, setCollapsed ] = useStoredFlag( SIDEBAR_COLLAPSED_STORAGE_KEY, false );
	const sidebarResize = useResizablePanel( {
		config: SIDEBAR_PANEL_CONFIG,
		storageKey: SIDEBAR_PANEL_STORAGE_KEY,
		onCollapse: () => setCollapsed( true ),
	} );
	const { local, live } = useWorkspaceSiteLists();
	const workspaceLoaded = local.isSuccess && ! live.isPending;
	const emptyWorkspace = workspaceLoaded && ! local.data.length && ! live.data?.length;

	const [ sidebarFlyoutState, setSidebarFlyoutState ] = useState< 'closed' | 'hover' | 'open' >(
		'closed'
	);
	const [ retainFlyout, setRetainFlyout ] = useState( false );
	const peek = sidebarFlyoutState === 'hover';
	const sidebarFlyoutOpen = sidebarFlyoutState === 'open';
	const focusDockedSidebar = useRef( false );
	const focusHeaderToggle = useRef( false );
	// Keep the sidebar in place while the dock makes room for it.
	const [ dockingFromPeek, setDockingFromPeek ] = useState( false );
	useEffect( () => {
		if ( ! dockingFromPeek ) return;
		const timer = window.setTimeout(
			() => setDockingFromPeek( false ),
			getMotionDuration( 'layout' )
		);
		return () => window.clearTimeout( timer );
	}, [ dockingFromPeek ] );
	const dockedSidebarRef = useRef< HTMLElement >( null );
	const setDockedFade = useScrollFade< HTMLDivElement >();
	const setFlyoutFade = useScrollFade< HTMLElement >();
	const dockedSidebarScrollRef = useRef< HTMLDivElement >( null );
	const dockScrollTop = useRef( 0 );
	const hoverBlockedUntil = useRef( 0 );
	const sidebarEdge = useRef< HTMLDivElement >( null );
	const pointerOnSidebarEdge = useRef( false );
	const restoreSidebarFlyoutFocus = useRef( false );
	const restoreSidebarDialogFocus = useRef( false );
	const sidebarFlyoutRef = useRef< HTMLElement >( null );
	const workspaceRef = useRef< HTMLElement >( null );
	const sidebarFlyoutAnchor = useRef< HTMLDivElement >( null );
	const hoverTimer = useRef< ReturnType< typeof setTimeout > | undefined >( undefined );
	const clearHoverTimer = useCallback( () => clearTimeout( hoverTimer.current ), [] );
	const closeSidebarFlyout = useCallback( () => {
		clearHoverTimer();
		setSidebarFlyoutState( 'closed' );
	}, [ clearHoverTimer ] );
	useEffect( () => {
		if ( hasOpenDialog ) {
			pointerOnSidebarEdge.current = false;
			setDockingFromPeek( false );
			if ( sidebarFlyoutState !== 'closed' ) {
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
	}, [ hasOpenDialog, sidebarFlyoutState, closeSidebarFlyout ] );
	useEffect( () => {
		const reopen = () => {
			closeSidebarFlyout();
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
		if ( overlay ) setCollapsed( true );
		return clearHoverTimer;
	}, [ overlay, setCollapsed, clearHoverTimer ] );
	const [ wasOverlay, setWasOverlay ] = useState( overlay );
	if ( wasOverlay !== overlay ) {
		setWasOverlay( overlay );
		setSidebarFlyoutState( ! overlay && sidebarFlyoutState !== 'closed' ? 'hover' : 'closed' );
	}
	const docked = ! overlay && ! collapsed;
	const open = docked || sidebarFlyoutOpen;
	const sidebarFlyoutVisible = sidebarFlyoutState !== 'closed';
	const flyoutContentsRef = useSidebarWindowButtons( docked, sidebarFlyoutVisible );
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
			hoverTimer.current = setTimeout(
				() => {
					setSidebarFlyoutState( 'hover' );
				},
				Math.max( HOVER_OPEN_DELAY_MS, hoverBlockedUntil.current - performance.now() )
			);
		}
	}, [ clearHoverTimer, hasOpenDialog, open, peek ] );
	const hoverLeave = useCallback( () => {
		clearHoverTimer();
		if ( peek ) {
			hoverTimer.current = setTimeout(
				() => setSidebarFlyoutState( 'closed' ),
				HOVER_CLOSE_DELAY_MS
			);
		}
	}, [ clearHoverTimer, peek ] );
	const handleWindowLeave = ( event: PointerEvent ) => {
		pointerOnSidebarEdge.current = false;
		if (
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
			setSidebarFlyoutState( 'hover' );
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
	const toggleSidebar = useCallback( () => {
		if ( hasOpenDialog ) return;
		pointerOnSidebarEdge.current = false;
		if ( peek && ! overlay ) dockScrollTop.current = sidebarFlyoutRef.current?.scrollTop ?? 0;
		const focusedToggle = document.activeElement?.hasAttribute( 'data-sidebar-toggle' );
		focusDockedSidebar.current = ! overlay && ( peek || ( collapsed && !! focusedToggle ) );
		focusHeaderToggle.current = ! overlay && ! collapsed && !! focusedToggle;
		setDockingFromPeek( peek && ! overlay && getMotionDuration( 'layout' ) > 0 );
		hoverBlockedUntil.current = performance.now() + HOVER_CLOSE_DELAY_MS;
		clearHoverTimer();
		if ( overlay ) {
			restoreSidebarFlyoutFocus.current = ! sidebarFlyoutOpen;
			setSidebarFlyoutState( sidebarFlyoutOpen ? 'closed' : 'open' );
			if ( peek )
				sidebarFlyoutRef.current
					?.querySelector< HTMLElement >( 'button:not(:disabled)' )
					?.focus( { preventScroll: true } );
		} else {
			setSidebarFlyoutState( 'closed' );
			setCollapsed( ! collapsed );
		}
	}, [
		hasOpenDialog,
		overlay,
		sidebarFlyoutOpen,
		collapsed,
		peek,
		setCollapsed,
		clearHoverTimer,
	] );
	const sidebarStyle = {
		'--sidebar-width': `${ sidebarResize.width }px`,
		'--docked-sidebar-width': docked ? 'var(--sidebar-width)' : '0px',
	} as CSSProperties;

	useEffect( () => connector.onToggleSidebar( toggleSidebar ), [ connector, toggleSidebar ] );

	return (
		<SidebarHeaderActionContext.Provider value={ headerAction }>
			<SidebarCollapsedContext.Provider value={ ! docked }>
				<SidebarOpenContext.Provider value={ open }>
					<SidebarToggleContext.Provider value={ toggleSidebar }>
						<SidebarHoverContext.Provider value={ { peek } }>
							<div
								className={ styles.root }
								data-mac-title-bar={ hasMacTitleBar || undefined }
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
								{ hosted && (
									<img
										className={ styles.appIcon }
										src={ appIcon }
										alt="WordPress Studio"
										draggable={ false }
									/>
								) }
								{ ! hosted && ! docked && ! hasOpenDialog && (
									<div
										ref={ sidebarEdge }
										className={ styles.sidebarEdge }
										aria-hidden="true"
										onPointerEnter={ ( event ) => {
											if ( event.pointerType === 'mouse' && event.buttons === 0 ) hoverEnter();
										} }
										onPointerLeave={ hoverLeave }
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
								{ ( ! docked || retainFlyout ) && (
									<Popover.Root
										open={ peek || sidebarFlyoutOpen }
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
											if ( ! next ) closeSidebarFlyout();
										} }
									>
										<Popover.Popup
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
												ref={ flyoutContentsRef }
												className={ styles.sidebarFlyoutContents }
												onPointerEnter={ clearHoverTimer }
												onPointerLeave={ hoverLeave }
											>
												<SidebarContents
													active={ peek || sidebarFlyoutOpen }
													hasMacTitleBar={ hasMacTitleBar }
													onSiteOpen={ closeSidebarFlyout }
													scrollRef={ ( node ) => {
														sidebarFlyoutRef.current = node;
														setFlyoutFade( node );
													} }
												/>
											</aside>
										</Popover.Popup>
									</Popover.Root>
								) }
								<div
									className={ clsx(
										styles.sidebarFrame,
										! docked && styles.sidebarCollapsed,
										dockingFromPeek && styles.sidebarDocking,
										sidebarResize.isResizing && styles.sidebarResizing
									) }
									aria-hidden={ ! docked || undefined }
								>
									<aside ref={ dockedSidebarRef } className={ styles.sidebar }>
										<SidebarHeader action={ docked ? headerAction : undefined } />
										<SidebarContents
											active={ docked }
											hasMacTitleBar={ hasMacTitleBar }
											scrollRef={ ( node ) => {
												dockedSidebarScrollRef.current = node;
												setDockedFade( node );
											} }
										/>
									</aside>
								</div>
								<main
									ref={ workspaceRef }
									className={ styles.main }
									data-sidebar-flyout-over-header={
										( peek && ! hosted ) || ( hasMacTitleBar && sidebarFlyoutOpen ) || undefined
									}
								>
									{ sidebarFlyoutState !== 'closed' ? (
										<button
											type="button"
											className={ styles.sidebarFlyoutBackdrop }
											aria-label={ __( 'Close sidebar' ) }
											tabIndex={ -1 }
											onClick={ closeSidebarFlyout }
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
									{ children }
								</main>
								{ sidebarResize.isResizing ? <ResizeOverlay /> : null }
								<AppToasts topCenter={ chatOnly } />
							</div>
						</SidebarHoverContext.Provider>
					</SidebarToggleContext.Provider>
				</SidebarOpenContext.Provider>
			</SidebarCollapsedContext.Provider>
		</SidebarHeaderActionContext.Provider>
	);
}

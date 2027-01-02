import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import { useMediaQuery } from '@studio/ds/hooks';
import { useQueryClient } from '@tanstack/react-query';
import {
	createRoute,
	Outlet,
	useNavigate,
	useRouter,
	useRouterState,
} from '@tanstack/react-router';
import { __, isRTL } from '@wordpress/i18n';
import {
	createContext,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from 'react';
import { useConnector } from '@/data/core';
import { useSyncActivityEvents } from '@/data/queries/use-sync-site';
import {
	useInlineEndControlsInset,
	WindowControlsCornerContext,
} from '@/data/host/use-window-controls-inset';
import { hasConnectedProvider, useAiSettings } from '@/data/queries/use-ai-settings';
import { isLiveSiteId, useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useSessionSummary, useSessions } from '@/data/queries/use-sessions';
import {
	getSiteStopState,
	useIsSiteStarting,
	useIsSiteStopping,
	useSiteOperation,
	useSites,
} from '@/data/queries/use-sites';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { CHAT_WIDTH_RESET_EVENT, NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { getSiteRestartId, isSiteRestarting, useSiteRestartStates } from '@/data/site-restarts';
import { useOpenSettings } from '@/data/use-open-settings';
import { CloseSitePanelContext, PanelCommandContext } from '@/data/use-panel-command';
import { pathForSite, useSessionPreviewUI } from '@/data/use-session-ui';
import {
	useWorkspaceLayoutTracks,
	WorkspaceLayoutTracksContext,
} from '@/data/use-workspace-layout-tracks';
import { AccountPromptDialog } from '@/features/account';
import {
	cancelConversationAnnotationSend,
	getSiteAnnotations,
	requestAnnotationSend,
	setAnnotating,
} from '@/features/annotations';
import {
	ChannelBreadcrumb,
	pendingPreviewChat,
	SiteWorkspace,
	SessionHeader,
} from '@/features/chats';
import { CommandPalette } from '@/features/commands';
import { pendingComposerFilesSlot } from '@/features/composer';
import { SidebarLayout, HeaderSidebarToggle, rememberVisit } from '@/features/sidebar';
import {
	PanelSplitFrame,
	type PanelSplitFramePanelProps,
	SiteHeaderActions,
	useFileAccessNotice,
	SiteHeaderActionsProvider,
	SitePreview,
	PanelLayoutControls,
	PreviewTabs,
} from '@/features/sites';
import { isDialogOpen } from '@/lib/keyboard';
import { rootRoute } from '../layout-root';
import styles from './style.module.css';

export const ConversationHeaderContext = createContext< {
	breadcrumb: HTMLElement | null;
	end: HTMLElement | null;
	chatHidden: boolean;
} >( { breadcrumb: null, end: null, chatHidden: false } );

function preservesPanelForStop(
	stop: ReturnType< typeof getSiteStopState >,
	previous: { stopId?: number; preservingStop: boolean } | null | undefined
) {
	return (
		!! stop?.preservePanel &&
		( stop.pending || previous?.preservingStop || stop.id !== previous?.stopId )
	);
}

// Hosts the site preview at the dashboard level so the webview stays mounted
// (and warm) while navigating between sessions, sites, and other routes. The
// previewed site follows the current session; routes without one keep the
// last previewed site loaded behind a closed panel.
export function DashboardLayout( { children }: { children?: ReactNode } ) {
	const navigate = useNavigate();
	const connector = useConnector();
	const openSettings = useOpenSettings();
	const narrow = useMediaQuery( NARROW_WORKSPACE_QUERY );
	const inlineEndControlsInset = useInlineEndControlsInset();
	const { data: aiSettings } = useAiSettings();
	const [ providerPromptOpen, setProviderPromptOpen ] = useState( false );
	const hasProvider = hasConnectedProvider( aiSettings );
	useEffect( () => {
		if ( hasProvider ) setProviderPromptOpen( false );
	}, [ hasProvider ] );
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	// From the path rather than useMatches(), which also changes with the search params: that rendered
	// the whole layout for every settings section, and twice for every site.
	const router = useRouter();
	const { route, params } = useMemo( () => {
		const [ , params, route ] = router.getMatchedRoutes( pathname );
		return { route: route?.fullPath, params };
	}, [ router, pathname ] );
	const { data: preferences } = useUserPreferences();
	const sessionId = route === '/sessions/$sessionId' ? params.sessionId : undefined;
	const homeSiteId = route === '/sites/$siteId' ? params.siteId : undefined;
	const newSessionSiteId = route === '/sites/$siteId/new' ? params.siteId : undefined;
	const conversation =
		route === '/sites/$siteId/conversations/$conversationId' && preferences?.multiplayer
			? params
			: undefined;
	const conversationSiteId = conversation?.siteId;
	const conversationId = conversation?.conversationId;
	useEffect( () => {
		if ( ! conversationSiteId || ! conversationId ) return;
		return () => cancelConversationAnnotationSend( conversationSiteId, conversationId );
	}, [ conversationSiteId, conversationId ] );
	const siteId = homeSiteId ?? newSessionSiteId ?? conversationSiteId;
	const { data: sites } = useSites();
	const workspaceSites = useWorkspaceSites();
	const emptyHostedWorkspace =
		! connector.capabilities.localMachine &&
		( pathname === '/' || pathname === '/sites' ) &&
		! workspaceSites?.length;
	const { data: loadedSummary } = useSessionSummary( sessionId );
	const { data: sessions } = useSessions();
	const sessionSummary = loadedSummary ?? sessions?.find( ( session ) => session.id === sessionId );
	const preview = useSessionPreviewUI();
	const sessionSite = findAiSessionOwnerSite( workspaceSites, sessionSummary );
	const routeSite = siteId ? workspaceSites?.find( ( site ) => site.id === siteId ) : sessionSite;
	// The command palette only registers local site commands for local sites.
	const routeLocalSite = isLiveSiteId( routeSite?.id ) ? undefined : routeSite;
	useFileAccessNotice( routeLocalSite );
	// While session or site data is still loading, preview-capable routes stay
	// preview-capable so navigation doesn't close and reopen the panel around
	// the fetch.
	const supportsPreview =
		siteId !== undefined ||
		( sessionId !== undefined && ( loadedSummary === undefined || !! routeSite ) );
	// Remember the last previewed site by id (looked up fresh each render so
	// `running` and friends don't go stale) to keep its webview warm across
	// routes and to bridge the gap while the next route's site resolves.
	const [ lastPreviewSiteId, setLastPreviewSiteId ] = useState< string | undefined >();
	useEffect( () => {
		if ( routeSite ) {
			setLastPreviewSiteId( routeSite.id );
		}
	}, [ routeSite ] );
	// Remember the user's site and its open chat, so the `/` index route and
	// the sidebar return here instead of defaulting to the first site.
	const sessionSiteId = sessionSite?.id;
	useEffect( () => {
		if ( sessionSiteId ) {
			rememberVisit( sessionSiteId, sessionId );
		} else if ( newSessionSiteId ?? homeSiteId ) {
			rememberVisit( ( newSessionSiteId ?? homeSiteId )!, newSessionSiteId ? null : undefined );
		}
	}, [ sessionSiteId, sessionId, newSessionSiteId, homeSiteId ] );
	const lastPreviewSite = lastPreviewSiteId
		? workspaceSites?.find( ( site ) => site.id === lastPreviewSiteId )
		: undefined;
	const previewSite = routeSite ?? lastPreviewSite;
	const previewSiteId = previewSite?.id;
	// A live site previews its own address.
	const liveUrl = isLiveSiteId( previewSiteId )
		? previewSite?.url?.replace( /\/+$/, '' )
		: undefined;
	const { setSite: setPreviewSite, setOpen, setChatHidden } = preview;
	useLayoutEffect( () => {
		if ( previewSiteId ) {
			setPreviewSite( previewSiteId, { running: !! previewSite?.running || !! liveUrl } );
			// On narrow screens the preview would cover the chat the user just started.
			if ( narrow && pendingPreviewChat.getSnapshot()?.siteId === previewSiteId ) {
				setOpen( false, { siteId: previewSiteId } );
			}
		}
	}, [
		previewSiteId,
		previewSite?.running,
		liveUrl,
		preview.siteId,
		setPreviewSite,
		narrow,
		setOpen,
	] );
	// Look up by the route's site so the path is right even before the
	// `setPreviewSite` effect lands.
	const previewPath = pathForSite( preview.pathsBySiteId, previewSiteId );
	const startPending = useIsSiteStarting( previewSite?.id );
	const stopPending = useIsSiteStopping( previewSite?.id );
	const previewOperation = useSiteOperation( previewSite );
	const restartStates = useSiteRestartStates();
	const queryClient = useQueryClient();
	const restarting = !! previewSiteId && isSiteRestarting( queryClient, previewSiteId );
	const previewStarting = restarting || startPending || previewOperation === 'start';
	const previewStopping = ! restarting && ( stopPending || previewOperation === 'stop' );
	const localPreviewStopping = previewStopping && ! liveUrl;
	const siteActive =
		! localPreviewStopping && ( !! liveUrl || !! previewSite?.running || previewStarting );
	const previewLoading =
		! liveUrl && ( previewStarting || preview.revealingSiteId === previewSiteId );
	const [ visiblePanel, setVisiblePanel ] = useState< {
		siteId: string | undefined;
		open: boolean;
	} >( {
		siteId: undefined,
		open: false,
	} );
	const keepPanelVisible = visiblePanel.siteId === previewSiteId && visiblePanel.open;
	// On mobile a stopped local site has one view until there's a page to show.
	const panelAvailable = ! narrow || !! liveUrl || !! previewSite?.running || restarting;
	const showPanel =
		panelAvailable &&
		( ! previewLoading || keepPanelVisible ) &&
		supportsPreview &&
		!! previewSite &&
		( ! conversation || !! routeSite ) &&
		( !! homeSiteId ||
			( preview.siteId === previewSiteId
				? preview.open
				: preview.openBySiteId[ previewSiteId ?? '' ] ?? siteActive ) );
	if ( visiblePanel.siteId !== previewSiteId || visiblePanel.open !== showPanel ) {
		setVisiblePanel( { siteId: previewSiteId, open: showPanel } );
	}

	const chatHidden =
		showPanel &&
		( narrow || !! homeSiteId || !! preview.chatHiddenBySiteId[ previewSiteId ?? '' ] );
	const panelVisible = showPanel;
	const runLayoutTransition = useWorkspaceLayoutTracks( {
		layout: ! panelVisible ? 'chat' : chatHidden ? 'panel' : 'split',
		siteId: routeSite?.id,
		narrow,
	} );
	const panelExpanded = showPanel && ( ! narrow || chatHidden );
	const showFullView = showPanel && ! narrow;
	const [ chatHeaderEnd, setChatHeaderEnd ] = useState< HTMLDivElement | null >( null );
	const [ chatBreadcrumb, setChatBreadcrumb ] = useState< HTMLDivElement | null >( null );
	const [ tabHeader, setTabHeader ] = useState< HTMLDivElement | null >( null );
	const routeSiteId = routeSite?.id;
	useLayoutEffect( () => {
		if ( ! tabHeader ) return;
		const lead = tabHeader.querySelector< HTMLElement >( '[data-site-header-reserved]' );
		const actions = tabHeader.querySelector< HTMLElement >( '[data-site-header-delivery]' );
		const actionsContainer = tabHeader.querySelector< HTMLElement >( '[data-site-header-actions]' );
		const controls = tabHeader.querySelector< HTMLElement >( '[data-layout-controls]' );
		if ( ! lead || ! controls ) return;
		const measure = () => {
			tabHeader.style.setProperty(
				'--layout-controls-width',
				`${ controls.getBoundingClientRect().width }px`
			);
			const box = tabHeader.getBoundingClientRect();
			const title = lead.getBoundingClientRect();
			tabHeader.style.setProperty(
				'--tabs-lead-width',
				`${ isRTL() ? box.right - title.left : title.right - box.left }px`
			);
			if ( ! actions || ! actionsContainer ) {
				tabHeader.style.setProperty( '--tabs-actions-width', inlineEndControlsInset );
				return;
			}
			const buttons = actions.getBoundingClientRect();
			const gap =
				Number.parseFloat( getComputedStyle( tabHeader ).getPropertyValue( '--band-gap' ) ) || 0;
			const inset = Number.parseFloat( getComputedStyle( actionsContainer ).paddingInlineEnd ) || 0;
			tabHeader.style.setProperty( '--tabs-actions-width', `${ buttons.width + inset + gap }px` );
		};
		const observer = new ResizeObserver( measure );
		observer.observe( lead );
		observer.observe( controls );
		if ( actions ) observer.observe( actions );
		observer.observe( tabHeader );
		measure();
		return () => observer.disconnect();
	}, [ tabHeader, chatHidden, showPanel, routeSiteId, inlineEndControlsInset ] );

	const previousSites = useRef(
		new Map<
			string,
			{
				running: boolean;
				starting: boolean;
				restarting: boolean;
				restartId?: number;
				stopId?: number;
				preservingStop: boolean;
			}
		>()
	);
	useLayoutEffect( () => {
		const updateSiteLayout = ( siteId: string, update: () => void ) => {
			if ( siteId === previewSiteId ) runLayoutTransition( update );
			else update();
		};
		for ( const site of sites ?? [] ) {
			const previous = previousSites.current.get( site.id );
			const starting =
				site.operation?.kind === 'start' || ( site.id === previewSiteId && startPending );
			const restarting = isSiteRestarting( queryClient, site.id );
			const restartId = getSiteRestartId( queryClient, site.id );
			const stop = getSiteStopState( queryClient, site.id );
			const preservingStop = !! stop?.preservePanel && stop.pending;
			const preservePanel = preservesPanelForStop( stop, previous );
			previousSites.current.set( site.id, {
				running: !! site.running,
				starting,
				restarting,
				restartId,
				stopId: stop?.id,
				preservingStop,
			} );
			// A fast restart can finish before React observes its pending state.
			if (
				restarting ||
				previous?.restarting ||
				( restartId !== undefined && restartId !== previous?.restartId )
			)
				continue;
			if (
				site.operation?.kind === 'stop' ||
				( site.id === previewSiteId && stopPending ) ||
				( previous?.running && ! site.running )
			) {
				setAnnotating( site.id, false );
			}
			if (
				( starting && ! previous?.starting ) ||
				( previous?.running === false && site.running && ! previous.starting )
			) {
				updateSiteLayout( site.id, () => {
					setChatHidden(
						! getSiteAnnotations( site.id ).active &&
							! ( preferences?.openChatOnSiteStart ?? true ),
						site.id
					);
					setOpen( true, { siteId: site.id } );
				} );
			} else if (
				previous?.running &&
				! site.running &&
				! preservePanel &&
				! ( site.id === previewSiteId && liveUrl )
			) {
				updateSiteLayout( site.id, () => setOpen( false, { siteId: site.id } ) );
			}
		}
	}, [
		sites,
		previewSiteId,
		liveUrl,
		startPending,
		stopPending,
		restartStates,
		queryClient,
		preferences?.openChatOnSiteStart,
		setChatHidden,
		setOpen,
		runLayoutTransition,
	] );
	const syncSidebarForPanel = useRef< ( open: boolean ) => void >( null );
	const setPanelOpen = useCallback(
		( open: boolean, { fullscreen }: { fullscreen?: boolean } = {} ) => {
			if ( ! panelAvailable ) return;
			runLayoutTransition( () => {
				if ( open !== panelVisible ) syncSidebarForPanel.current?.( open );
				setOpen( open, { siteId: previewSiteId } );
				if ( fullscreen !== undefined ) setChatHidden( fullscreen, previewSiteId );
				if ( homeSiteId )
					return navigate( { to: '/sites/$siteId/new', params: { siteId: homeSiteId } } );
			}, true );
		},
		[
			panelAvailable,
			panelVisible,
			setOpen,
			setChatHidden,
			previewSiteId,
			homeSiteId,
			navigate,
			runLayoutTransition,
		]
	);
	const closePanel = () => {
		if ( panelVisible ) setPanelOpen( false );
	};
	const previousSite = useRef< {
		id: string;
		active: boolean;
		restarting: boolean;
		restartId?: number;
		stopId?: number;
		preservingStop: boolean;
	} | null >( null );
	useEffect( () => {
		if ( ! previewSiteId ) return;
		const previous = previousSite.current;
		const restartId = getSiteRestartId( queryClient, previewSiteId );
		const stop = getSiteStopState( queryClient, previewSiteId );
		const preservingStop = !! stop?.preservePanel && stop.pending;
		const preservePanel = preservesPanelForStop( stop, previous );
		previousSite.current = {
			id: previewSiteId,
			active: siteActive,
			restarting,
			restartId,
			stopId: stop?.id,
			preservingStop,
		};
		if (
			homeSiteId &&
			previous?.id === previewSiteId &&
			previous.active &&
			! siteActive &&
			! preservePanel &&
			! previous.restarting &&
			! restarting &&
			previous.restartId === restartId
		) {
			void navigate( { to: '/sites/$siteId/new', params: { siteId: homeSiteId } } );
		}
	}, [ homeSiteId, previewSiteId, siteActive, navigate, restarting, restartStates, queryClient ] );
	const setPanelFullscreen = useCallback(
		( fullscreen: boolean ) => setPanelOpen( true, { fullscreen } ),
		[ setPanelOpen ]
	);
	const changePanelFullscreen = ( fullscreen: boolean ) => {
		if ( ! fullscreen ) window.dispatchEvent( new Event( CHAT_WIDTH_RESET_EVENT ) );
		setPanelOpen( true, { fullscreen } );
	};
	useEffect(
		() =>
			connector.onTogglePanel( () => {
				if ( supportsPreview && routeSite ) setPanelOpen( ! panelVisible );
			} ),
		[ connector, supportsPreview, routeSite, setPanelOpen, panelVisible ]
	);

	useEffect(
		() =>
			connector.onSetWorkspaceLayout?.( ( layout ) => {
				if ( ! supportsPreview || ! routeSite || isDialogOpen() ) return;
				if ( layout === 'chat' ) setPanelOpen( false );
				else setPanelFullscreen( layout === 'panel' );
			} ),
		[ connector, supportsPreview, routeSite, setPanelOpen, setPanelFullscreen ]
	);

	const startAnnotating = useCallback( () => {
		if ( hasProvider || conversation ) return true;
		setProviderPromptOpen( true );
		return false;
	}, [ hasProvider, conversation ] );
	// The notes go to the chat beside the preview, or to a new one for the site.
	const sendAnnotations = useCallback(
		( siteId: string, noteIds?: string[] ) => {
			if ( conversation ) {
				if ( conversation.siteId !== siteId ) return;
				requestAnnotationSend( { siteId, noteIds, conversationId: conversation.conversationId } );
				setChatHidden( false, siteId );
				if ( narrow ) setPanelOpen( false );
				return;
			}
			if ( ! hasProvider ) {
				setProviderPromptOpen( true );
				return;
			}
			requestAnnotationSend( { siteId, noteIds } );
			setChatHidden( false, siteId );
			if ( ! sessionId || sessionSite?.id !== siteId ) {
				void navigate( { to: '/sites/$siteId/new', params: { siteId } } );
			}
		},
		[
			conversation,
			hasProvider,
			navigate,
			narrow,
			sessionId,
			sessionSite?.id,
			setChatHidden,
			setPanelOpen,
		]
	);

	const attachPreviewImage = ( siteId: string, file: File | string ) => {
		const pending = pendingComposerFilesSlot.getSnapshot();
		pendingComposerFilesSlot.set( {
			siteId,
			files: [ ...( pending?.siteId === siteId ? pending.files : [] ), file ],
		} );
		setChatHidden( false, siteId );
		if ( ! sessionId || sessionSite?.id !== siteId ) {
			void navigate( { to: '/sites/$siteId/new', params: { siteId } } );
		}
	};

	const renderPanel = ( { collapsed }: PanelSplitFramePanelProps ) =>
		previewSite ? (
			<SitePreview
				key={ liveUrl ?? 'local' }
				site={ previewSite }
				liveUrl={ liveUrl }
				path={ previewPath }
				reloadNonce={ preview.reloadNonce }
				onSendAnnotations={ sendAnnotations }
				onStartAnnotating={ startAnnotating }
				onAttachPreviewImage={ conversation ? undefined : attachPreviewImage }
				textOnlyAnnotations={ !! conversation }
				onPathChange={ preview.updatePath }
				collapsed={ collapsed || ! panelExpanded }
			/>
		) : null;

	const workspaceSiteId =
		newSessionSiteId ??
		sessionSite?.id ??
		( narrow && ! showPanel ? homeSiteId && routeSite?.id : undefined );
	const workspace = workspaceSiteId ? (
		<SiteWorkspace
			key={ workspaceSiteId }
			sessionId={ sessionId }
			siteId={ workspaceSiteId }
			hideHeader
			headerEndTarget={ chatHidden ? null : chatHeaderEnd }
			panelVisible={ panelExpanded }
		/>
	) : (
		<ConversationHeaderContext.Provider
			value={ { breadcrumb: chatBreadcrumb, end: chatHeaderEnd, chatHidden } }
		>
			{ children ?? <Outlet /> }
		</ConversationHeaderContext.Provider>
	);

	const content = (
		<SidebarLayout
			sessionSiteId={ sessionSiteId ?? sessionSummary?.ownerSiteId }
			panelToggleRef={ syncSidebarForPanel }
			panelOpen={ panelVisible }
			showSidebar={ ! emptyHostedWorkspace }
			chatOnly={ ! panelVisible && !! ( sessionId || newSessionSiteId || conversation ) }
		>
			<AccountPromptDialog
				open={ providerPromptOpen }
				onOpenChange={ setProviderPromptOpen }
				illustration="annotations"
				title={ __( 'Put your feedback to work' ) }
				description={ __(
					'Connect an AI provider to turn your notes and ideas into changes to your site.'
				) }
				source="assistant_tab"
				analytics={ { placement: 'annotation', intent: 'annotate' } }
				scope={ routeSite?.id }
				secondaryLabel={ __( 'Choose a different provider' ) }
				onSkip={ () => {
					setProviderPromptOpen( false );
					openSettings( 'providers', undefined, 'ai-providers', {
						intent: 'annotate',
						scope: routeSite?.id,
					} );
				} }
			/>
			<SiteHeaderActionsProvider host={ panelExpanded ? 'panel' : 'chat' }>
				<PanelSplitFrame
					siteId={ previewSiteId }
					panelOpen={ showPanel }
					onPanelClose={ () => setPanelOpen( false ) }
					onChatClose={ () => setPanelFullscreen( true ) }
					chatHidden={ chatHidden }
					panel={ renderPanel }
					header={
						( supportsPreview && routeSite ) || conversation ? (
							<WindowControlsCornerContext.Provider value={ ! showPanel }>
								<div
									ref={ setTabHeader }
									data-sidebar-flyout-header
									className={ styles.header }
									data-conversation={ !! conversation || undefined }
									data-panel-open={ showPanel || undefined }
									data-panel-fullscreen={ ( showPanel && chatHidden ) || undefined }
								>
									<div className={ styles.chatHeader }>
										<SessionHeader
											start={ <HeaderSidebarToggle /> }
											site={ routeSite }
											context={
												conversation ? (
													<div
														ref={ setChatBreadcrumb }
														className={ styles.headerSlot }
														hidden={ chatHidden }
													/>
												) : (
													! chatHidden && (
														<ChannelBreadcrumb session={ sessionSummary } site={ sessionSite } />
													)
												)
											}
											end={
												<div
													ref={ setChatHeaderEnd }
													className={ styles.headerSlot }
													hidden={ !! conversation && chatHidden }
												/>
											}
											reserveSiteActions={ ! showPanel || chatHidden }
										/>
									</div>
									{ routeSite && <SiteHeaderActions site={ routeSite } /> }
									{ routeSite && ! narrow && (
										<div
											className={ styles.previewTabs }
											aria-hidden={ ! showPanel || undefined }
											inert={ ! showPanel }
										>
											<PreviewTabs
												site={ routeSite }
												liveUrl={ liveUrl }
												path={ previewPath }
												onClosePanel={ closePanel }
											/>
										</div>
									) }
									<div
										data-layout-controls
										className={ styles.layoutControls }
										style={ { insetInlineEnd: inlineEndControlsInset } }
									>
										{ panelAvailable && routeSite && (
											<PanelLayoutControls
												narrow={ narrow }
												showFullView={ showFullView }
												open={ panelVisible }
												onOpenChange={ setPanelOpen }
												fullscreen={ chatHidden }
												onFullscreenChange={ changePanelFullscreen }
											/>
										) }
									</div>
								</div>
							</WindowControlsCornerContext.Provider>
						) : null
					}
				>
					{ workspace }
				</PanelSplitFrame>
			</SiteHeaderActionsProvider>
			<CommandPalette
				site={ routeLocalSite }
				threadSite={ routeSite }
				session={ sessionSummary }
				draftSiteId={ newSessionSiteId ? routeSite?.id : undefined }
				panelShown={ panelVisible }
			/>
		</SidebarLayout>
	);
	const panelCommand = {
		canToggle: panelAvailable,
		siteId: routeSite?.id,
		isLive: !! liveUrl,
		close: closePanel,
		chatHidden,
		toggle: () => {
			if ( panelVisible ) closePanel();
			else setPanelFullscreen( false );
		},
	};
	const shownPanel = useRef( panelCommand );
	useLayoutEffect( () => {
		shownPanel.current = panelCommand;
	} );
	const closeSitePanel = useCallback( ( siteId: string ) => {
		const panel = shownPanel.current;
		if ( panel.siteId === siteId && ! panel.isLive ) panel.close();
	}, [] );
	return (
		<PanelCommandContext.Provider value={ panelCommand }>
			<SyncActivityEvents />
			<CloseSitePanelContext.Provider value={ closeSitePanel }>
				<WorkspaceLayoutTracksContext.Provider value={ runLayoutTransition }>
					{ content }
				</WorkspaceLayoutTracksContext.Provider>
			</CloseSitePanelContext.Provider>
		</PanelCommandContext.Provider>
	);
}

function SyncActivityEvents() {
	useSyncActivityEvents();
	return null;
}

export const dashboardLayoutRoute = createRoute( {
	getParentRoute: () => rootRoute,
	id: 'dashboard-layout',
	component: DashboardLayout,
} );

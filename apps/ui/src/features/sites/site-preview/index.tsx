import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { getSiteBrowserUrl } from '@studio/common/lib/user-settings/site-browser-url';
import { VisuallyHidden } from '@studio/ds';
import { useMediaQuery } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { getWpcomFrameUrl, getWpcomPageUrl } from '@/data/live-preview';
import { previewTabsKey } from '@/data/preview-tabs';
import { usePreviewTabs } from '@/data/use-session-ui';
import { useFrontendAdminBar } from '@/data/queries/use-frontend-admin-bar';
import { useSiteDesign } from '@/data/queries/use-site-design';
import {
	useIsSiteStarting,
	useIsSiteStopping,
	useSiteOperation,
	useStartSite,
} from '@/data/queries/use-sites';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { useResponsivePreview, updateResponsivePreview } from '@/data/responsive-preview';
import { useIsSiteRestarting } from '@/data/site-restarts';
import { getTerminalId } from '@/data/terminal-state';
import {
	AnnotationOverlay,
	AnnotationTools,
	discardAnnotations,
	isBatchedAnnotation,
	getSiteAnnotations,
	subscribeAnnotationReview,
	editAnnotation,
	type AnnotationAnchor,
	isAnnotationsBusy,
	setAnnotating,
	useSiteAnnotations,
} from '@/features/annotations';
import { getSiteDisplayName } from '@/data/site-display-name';
import { DesignSystemView } from '@/features/sites/design-system-view';
import { EmailView } from '@/features/sites/email-view';
import { TerminalView } from '@/features/sites/terminal-view';
import { getSiteUrl } from '@/features/sites/get-site-url';
import { PreviewParticles } from '@/features/sites/preview-particles';
import { SiteToolLauncher, useSiteToolActions } from '@/features/sites/site-tools';
import { SiteContextMenu } from '@/features/sites/stopped-site-preview';
import {
	EMAIL_PREVIEW_PATH,
	getPathFromPreviewUrl,
	getPreviewRealm,
	getRealmNavigationPath,
	isWordPressAuthPath,
} from './address-bar';
import {
	EMPTY_BROWSER_STATE,
	getPreviewWebUrl,
	resolvePreviewUrl,
	type BrowserNavigationState,
} from './browser-state';
import { PreviewFindBar } from './preview-find-bar';
import { PreviewHeader } from './preview-header';
import {
	FrameSurface,
	isElectron,
	PreviewLoadFailed,
	SurfaceLayer,
	WebviewSurface,
} from './preview-surface';
import {
	getWebviewContentsId,
	subscribePreviewAction,
	type WebviewTag,
} from './preview-surface/webview';
import { getFitScale } from './responsive-preview/settings';
import { ResponsiveToolbar } from './responsive-preview/toolbar';
import styles from './style.module.css';
import { getFrameKey, getSafePath, type PreviewSurfaceKey } from './surfaces';
import { useAnnotationTools } from './use-annotation-tools';
import { useBrowserShortcuts } from './use-browser-shortcuts';
import { useLoadingStage } from './use-loading-stage';
import { useMobilePreviewHistory } from './use-mobile-preview-history';
import { usePreviewAnnotations } from './use-preview-annotations';
import { usePreviewBrowser } from './use-preview-browser';
import { usePreviewCapture } from './use-preview-capture';
import { usePreviewOpenTracks } from './use-preview-open-tracks';
import { usePreviewScreenshot } from './use-preview-screenshot';
import { useTabThumbnail } from './use-tab-thumbnail';
import { useLivePreviewSignIn } from './use-live-preview-sign-in';
import { usePreviewFind } from './use-preview-find';
import { usePreviewSurfaces } from './use-preview-surfaces';
import type { SiteDetails } from '@/data/core';
import type { InspectorEvent } from '@studio/agent/protocol/inspector/page-script';

interface SitePreviewProps {
	site: SiteDetails;
	// The connected remote to show instead, for a chat switched to Live.
	liveUrl?: string;
	// The preview location controlled by the parent, including the committed URL for Live pages.
	path: string;
	// Bumped by the parent to force a webview reload.
	reloadNonce: number;
	// Sends the site's annotations to its chat: every note with the chat draft,
	// or only `noteIds`, straight away.
	onSendAnnotations?: ( siteId: string, noteIds?: string[] ) => void;
	onStartAnnotating?: () => boolean;
	textOnlyAnnotations?: boolean;
	onAttachPreviewImage?: ( siteId: string, file: File | string ) => void;
	// Called when the user navigates within the preview (link clicks,
	// back/forward) so the parent can keep its `path` in sync without
	// forcing a reload.
	onPathChange?: ( path: string ) => void;
	// True while the panel is toggled off but kept mounted (so the webview
	// stays warm). Disables the global browser shortcuts in that state.
	collapsed?: boolean;
	inactive?: boolean;
	blank?: boolean;
	onThumbnail?: ( path: string, image: string ) => void;
	onTitleChange?: ( title: string | null ) => void;
	onOpenLinkInTab?: ( url: string ) => void;
}

function SitePreviewContent( {
	narrow,
	site,
	liveUrl,
	path,
	reloadNonce,
	onSendAnnotations,
	onStartAnnotating,
	onAttachPreviewImage,
	textOnlyAnnotations = false,
	onPathChange,
	collapsed = false,
	inactive = false,
	blank = false,
	onThumbnail,
	onTitleChange,
	onOpenLinkInTab,
}: SitePreviewProps & { narrow: boolean } ) {
	const connector = useConnector();
	const trackOpen = usePreviewOpenTracks();
	const startSite = useStartSite();
	const operation = useSiteOperation( site );
	const startPending = useIsSiteStarting( site.id );
	const stopPending = useIsSiteStopping( site.id );
	const live = !! liveUrl;
	// This window's own start or stop lands before the CLI records it.
	const isRestarting = useIsSiteRestarting( site ) && ! live;
	const isStarting = ! live && ( isRestarting || startPending || operation === 'start' );
	const isStopping = ! live && ! isRestarting && ( stopPending || operation === 'stop' );
	const siteUrl = liveUrl ?? getSiteUrl( site );
	const canPreview = live || site.running || isRestarting;
	const showStoppedPreview = ! blank && ! canPreview && ! isStarting;
	const tools = useSiteToolActions( site, { liveUrl, onNavigate: onPathChange } );
	const canUseWebview = isElectron();
	const safePath = getSafePath( path );
	const {
		surfaces,
		activeRealm,
		activeSurfaceKey,
		activeSurface,
		browserState: surfaceState,
		patchSurface,
		handleSurfaceNavigation,
		sendSurfaceCommand,
		sendBrowserCommand: sendCommand,
		goToHistoryIndex: jump,
	} = usePreviewSurfaces( {
		siteId: site.id,
		siteUrl,
		live,
		path: safePath,
		reloadNonce,
		onPathChange,
		active: ! inactive,
	} );
	const { browserState, sendBrowserCommand, goToHistoryIndex } = useMobilePreviewHistory( {
		enabled: narrow && ! inactive && canPreview,
		path: safePath,
		siteUrl,
		live,
		onPathChange,
		surfaceState,
		sendCommand,
		jump,
	} );
	const siteDesign = useSiteDesign( site, {
		showing: activeSurfaceKey === 'design' && ! inactive && ! collapsed,
	} );
	const onDesignReady = useCallback(
		( inspectorReady: boolean ) => patchSurface( 'design', { inspectorReady } ),
		[ patchSurface ]
	);
	const annotations = useSiteAnnotations( site.id );
	// Surfaces Studio draws itself, with no page to load.
	const rendered =
		activeSurfaceKey === 'design' ||
		activeSurfaceKey === 'email' ||
		activeSurfaceKey === 'terminal';
	const { loadingStage, reveal } = useLoadingStage( {
		siteId: site.id,
		live,
		canPreview,
		isStarting,
		rendered: rendered || blank,
		publish: ! inactive && ! blank,
	} );
	// A live site's front end shows at once, as its visitors see it, and again signed in; WP Admin
	// has nothing to show before that.
	const { opening, partition, signingIn, signedIn, signInFrame } = useLivePreviewSignIn(
		site,
		live
	);
	const awaitingSignIn = opening || ( signingIn && activeRealm === 'admin' );
	const [ restartReveal, setRestartReveal ] = useState( false );
	useEffect( () => {
		if ( isRestarting ) setRestartReveal( true );
		else if ( ! loadingStage ) setRestartReveal( false );
	}, [ isRestarting, loadingStage ] );
	const wasRestarting = useRef( isRestarting );
	useEffect( () => {
		const finished = wasRestarting.current && ! isRestarting;
		wasRestarting.current = isRestarting;
		if ( ! finished ) return;
		if ( site.running && ! inactive && activeRealm !== 'admin' ) sendBrowserCommand( 'reload' );
		else reveal();
	}, [ isRestarting, site.running, inactive, activeRealm, sendBrowserCommand, reveal ] );
	// Track the first load too, before a frame can report in-page navigation.
	const [ loadedFrames, setLoadedFrames ] = useState<
		Partial< Record< PreviewSurfaceKey, string > >
	>( {} );
	const activeFrameLoading =
		! canUseWebview &&
		!! activeSurface &&
		loadedFrames[ activeSurfaceKey ] !== getFrameKey( siteUrl, activeSurface );
	const navigating = canPreview && ! rendered && ( browserState.loading || activeFrameLoading );
	const canAnnotateSurface =
		! blank && activeSurfaceKey !== 'database' && activeSurfaceKey !== 'terminal';
	const canAnnotate =
		canAnnotateSurface && ( activeSurfaceKey === 'email' || !! activeSurface?.inspectorReady );
	// A frame's inspector comes from the bridge its site prints, which a page may lack.
	const missingFrameInspector =
		! canUseWebview && activeSurfaceKey === 'site' && site.running && ! canAnnotate;
	const previewRootRef = useRef< HTMLElement | null >( null );
	const viewportRef = useRef< HTMLDivElement | null >( null );
	const annotationToolsRef = useRef< HTMLDivElement | null >( null );
	useTabThumbnail(
		viewportRef,
		safePath,
		!! onThumbnail &&
			activeSurfaceKey !== 'terminal' &&
			canPreview &&
			! blank &&
			! inactive &&
			! collapsed &&
			! loadingStage &&
			! navigating &&
			! browserState.failed,
		onThumbnail,
		rendered
	);
	const previewBrowser = usePreviewBrowser( viewportRef );
	const screenshot = usePreviewScreenshot(
		viewportRef,
		onAttachPreviewImage ? ( file ) => onAttachPreviewImage( site.id, file ) : undefined
	);
	const browserActions = canUseWebview && ! rendered && ! blank ? previewBrowser : undefined;
	const reloadFrontend = useCallback(
		() => sendSurfaceCommand( 'site', 'reload' ),
		[ sendSurfaceCommand ]
	);
	const adminBarActive =
		! live &&
		! blank &&
		canPreview &&
		activeRealm === 'frontend' &&
		! collapsed &&
		! inactive &&
		getPreviewRealm( activeSurface?.path ?? safePath ) === 'frontend' &&
		! isWordPressAuthPath( activeSurface?.path ?? safePath ) &&
		! ( activeSurface?.path ?? safePath ).startsWith( '/studio-auto-login' );
	const showFrontendAdminBar = useCallback( () => {
		if ( ! canUseWebview ) {
			sendSurfaceCommand( 'site', 'login' );
			return;
		}
		const currentPath = activeSurface?.path ?? safePath;
		const login = new URL( getSiteBrowserUrl( { url: siteUrl }, currentPath ) );
		login.searchParams.set( 'studio-show-admin-bar', '' );
		const loginPath = getPathFromPreviewUrl( login.toString(), siteUrl );
		if ( ! loginPath ) return;
		patchSurface( 'site', { path: loginPath, requestedPath: loginPath } );
		onPathChange?.( loginPath );
	}, [
		activeSurface?.path,
		canUseWebview,
		onPathChange,
		patchSurface,
		safePath,
		sendSurfaceCommand,
		siteUrl,
	] );
	const adminBarActions = useFrontendAdminBar( {
		site,
		active: adminBarActive,
		available: ! navigating && ! browserState.failed && ! isStarting && ! isStopping,
		path: activeSurface?.path ?? safePath,
		visible: activeSurface?.adminBarVisible ?? null,
		onReload: reloadFrontend,
		onShow: showFrontendAdminBar,
		onRead: () => {
			if ( adminBarActive ) sendSurfaceCommand( 'site', 'read-admin-bar' );
		},
	} );
	const responsiveSettings = useResponsivePreview( site.id );
	const responsiveEnabled = responsiveSettings.enabled && canPreview && activeSurfaceKey === 'site';
	const responsiveActive = ! inactive && ! collapsed && ! isStarting && ! isStopping;
	const [ availableSize, setAvailableSize ] = useState( { width: 0, height: 0 } );
	useLayoutEffect( () => {
		const viewport = viewportRef.current;
		if ( ! viewport ) return;
		const measure = () =>
			setAvailableSize( { width: viewport.clientWidth, height: viewport.clientHeight } );
		measure();
		const observer = new ResizeObserver( measure );
		observer.observe( viewport );
		return () => observer.disconnect();
	}, [] );
	const fitScale = getFitScale(
		availableSize.width,
		availableSize.height,
		responsiveSettings.width,
		responsiveSettings.height
	);
	useLayoutEffect( () => {
		const viewport = viewportRef.current;
		if (
			responsiveEnabled &&
			responsiveSettings.zoom === 'fit' &&
			responsiveSettings.fitScale === undefined &&
			viewport &&
			viewport.clientWidth > 0 &&
			viewport.clientHeight > 0
		) {
			updateResponsivePreview( site.id, {
				fitScale: getFitScale(
					viewport.clientWidth,
					viewport.clientHeight,
					responsiveSettings.width,
					responsiveSettings.height
				),
			} );
		}
	}, [
		responsiveEnabled,
		responsiveSettings,
		availableSize.width,
		availableSize.height,
		site.id,
	] );
	const responsiveScale =
		responsiveSettings.zoom === 'fit'
			? responsiveSettings.fitScale ?? fitScale
			: responsiveSettings.zoom;
	const {
		annotationAnchor,
		setAnnotationAnchor,
		toViewportAnchor,
		handleAnnotationPick,
		handleAnnotationEvent,
		sendAnnotations,
	} = usePreviewAnnotations( {
		siteId: site.id,
		surfaceKey: activeSurfaceKey,
		canAnnotateSurface,
		viewportRef,
		onSendAnnotations,
		enabled: ! inactive,
	} );
	useEffect( () => {
		if ( activeSurfaceKey !== 'design' ) setAnnotationAnchor( null );
	}, [
		activeSurfaceKey,
		responsiveSettings.width,
		responsiveSettings.height,
		responsiveEnabled,
		responsiveScale,
		availableSize.width,
		availableSize.height,
		setAnnotationAnchor,
	] );
	const pageTools =
		! textOnlyAnnotations && ( activeSurfaceKey === 'site' || activeSurfaceKey === 'design' );
	const annotationTools = useAnnotationTools( {
		siteId: site.id,
		enabled: canAnnotate && pageTools && ! inactive && ! collapsed,
		viewportRef,
		surfaceKey: activeSurfaceKey,
		onPick: handleAnnotationPick,
	} );
	const handleAnnotationToolEvent = annotationTools.handleEvent;
	const discard = useCallback( () => discardAnnotations( site.id ), [ site.id ] );
	const capturePage = usePreviewCapture( site.id, siteUrl, viewportRef );
	const captureReloadVersion = `${ surfaces.site?.reloadNonce }:${ surfaces.site?.reloadCommandId }`;
	const handleSurfaceLoad = useCallback(
		( key: PreviewSurfaceKey, url: string, guestId?: number ) => {
			reveal();
			if ( key === 'site' && ! live && ! inactive ) {
				capturePage( url, captureReloadVersion, guestId );
			}
		},
		[ capturePage, captureReloadVersion, live, reveal, inactive ]
	);
	const handleSurfaceBrowserState = useCallback(
		( key: PreviewSurfaceKey, browser: BrowserNavigationState ) => {
			patchSurface( key, { browser } );
			if ( key === activeSurfaceKey ) onTitleChange?.( browser.title );
			if ( browser.failed ) {
				reveal();
			}
		},
		[ patchSurface, reveal, activeSurfaceKey, onTitleChange ]
	);

	// Shortcuts the guest page swallowed and forwarded back over the console
	// bridge, for the webview.
	const handleInspectorEvent = useCallback(
		( event: InspectorEvent ) => {
			if ( inactive ) return;
			if ( event.type === 'browser-command' ) {
				sendBrowserCommand( event.command );
			} else if ( event.type === 'selection' || event.type === 'annotation-tool' ) {
				handleAnnotationToolEvent( event );
			} else {
				handleAnnotationEvent( event );
			}
		},
		[ handleAnnotationEvent, handleAnnotationToolEvent, sendBrowserCommand, inactive ]
	);

	const browserShortcuts = useBrowserShortcuts(
		canPreview && ! isStarting && ! isStopping && ! collapsed,
		sendBrowserCommand
	);
	const previewFind = usePreviewFind( {
		surfaceId: `${ site.id }-${ activeSurfaceKey }`,
		enabled:
			canUseWebview &&
			canPreview &&
			! blank &&
			! rendered &&
			! collapsed &&
			! inactive &&
			! isStarting &&
			! isStopping,
		rootRef: previewRootRef,
		viewportRef,
	} );

	// Matches the realm on screen (front end / WP Admin / phpMyAdmin) rather
	// than always the front end. Admin screens go through /studio-auto-login so
	// they don't land on the login form; the front end opens logged out.
	const openExternal = live
		? () => {
				trackOpen( safePath, 'external' );
				void connector.openExternalUrl( resolvePreviewUrl( siteUrl, safePath, true ), site.id );
		  }
		: rendered
		? undefined
		: () => {
				trackOpen( safePath, 'external' );
				void connector
					.openSiteUrl( site.id, safePath, {
						autoLogin: activeRealm !== 'frontend',
						user: activeRealm === 'staff' ? site.staffAdmin : undefined,
					} )
					.catch( ( error ) => {
						console.error( 'Failed to open site in browser:', error );
					} );
		  };
	const responsive = {
		active: responsiveEnabled,
		disabled: blank || ! canPreview || isStarting || isStopping || activeSurfaceKey !== 'site',
		onClick: () => {
			if ( ! responsiveSettings.enabled && adminBarActions.value === 'show' ) {
				adminBarActions.onChange( 'hide' );
			}
			updateResponsivePreview( site.id, { enabled: ! responsiveSettings.enabled } );
		},
	};
	const beginAnnotating = () => {
		if ( onStartAnnotating?.() === false ) return false;
		setAnnotating( site.id, true );
		if ( ! site.running && ! isStarting )
			startSite.mutate( site.id, {
				onError: () => setAnnotating( site.id, false ),
			} );
		return true;
	};
	const batchNotes = annotations.notes.filter( isBatchedAnnotation );
	const showLoading = ! blank && ! collapsed && ( loadingStage || awaitingSignIn );
	const showBrowserBar =
		canPreview && ! blank && ( ! loadingStage || isRestarting || restartReveal );

	// A link in an email to the site opens in the preview, like a password reset
	// link; any other opens in the browser.
	const openEmailLink = ( url: string ) => {
		const sitePath = getPathFromPreviewUrl( url, siteUrl );
		if ( sitePath ) {
			onPathChange?.( getRealmNavigationPath( sitePath, siteUrl ) );
		} else if ( /^(?:https?|mailto):/i.test( url ) ) {
			void connector.openExternalUrl( url );
		}
	};

	const annotate = {
		annotationCount: batchNotes.length,
		pageTools: pageTools && canAnnotate,
		active: annotations.active,
		disabled:
			! canAnnotateSurface ||
			isStarting ||
			isStopping ||
			( site.running && ( blank || ( activeSurfaceKey !== 'site' && ! canAnnotate ) ) ) ||
			( missingFrameInspector && ! annotations.active ) ||
			isAnnotationsBusy( annotations ),
		disabledReason: blank
			? __( 'Open a project page to annotate.' )
			: activeSurfaceKey === 'database'
			? __( 'Not available for Database' )
			: activeSurfaceKey === 'terminal'
			? __( 'Not available for Terminal' )
			: missingFrameInspector && ! navigating
			? __( 'This page can’t be annotated' )
			: undefined,
		onClick: () => {
			if ( annotations.active ) setAnnotating( site.id, false );
			else beginAnnotating();
		},
	};

	const header = (
		<PreviewHeader
			inactive={ inactive }
			site={ site }
			siteUrl={ siteUrl }
			path={ safePath }
			live={ live }
			canPreview={ canPreview }
			isStarting={ isStarting }
			isRestarting={ isRestarting }
			isStopping={ isStopping }
			browserState={ browserState }
			shortcuts={ browserShortcuts }
			onBrowserCommand={ sendBrowserCommand }
			onJump={ goToHistoryIndex }
			onPathChange={ onPathChange }
			browserActions={ browserActions }
			adminBarActions={ ! live && ! rendered && ! blank ? adminBarActions : undefined }
			onOpenExternal={ blank ? undefined : openExternal }
			onExternalNavigate={ ( url ) => void connector.openExternalUrl( url ) }
			responsive={ responsive }
			annotation={ inactive ? undefined : annotate }
			screenshot={
				! rendered && ! blank && onAttachPreviewImage
					? {
							disabled: ! canUseWebview || navigating || browserState.failed,
							disabledReason: ! canUseWebview
								? __( 'Screenshots are available in the desktop app.' )
								: undefined,
							capturing: screenshot.capturing,
							onClick: () => void screenshot.capture(),
					  }
					: undefined
			}
		/>
	);

	return (
		<aside
			ref={ previewRootRef }
			className={ styles.root }
			data-browser-bar={ showBrowserBar || undefined }
			aria-label={ __( 'Panel' ) }
		>
			{ showBrowserBar &&
			( narrow || ( activeSurfaceKey !== 'email' && activeSurfaceKey !== 'terminal' ) )
				? header
				: null }
			{ showBrowserBar && responsiveEnabled ? (
				<ResponsiveToolbar
					siteId={ site.id }
					settings={ responsiveSettings }
					fitScale={ fitScale }
					active={ responsiveActive }
				/>
			) : null }
			<div className={ styles.body }>
				<div
					ref={ viewportRef }
					className={ styles.previewViewport }
					onScrollCapture={ ( event ) => {
						if (
							event.target instanceof Element &&
							event.target.closest( '[data-annotation-overlay]' )
						)
							return;
						setAnnotationAnchor( null );
					} }
				>
					{ ! blank &&
						canPreview &&
						( Object.keys( surfaces ) as PreviewSurfaceKey[] ).map( ( key ) => {
							const surface = surfaces[ key ];
							if ( ! surface ) {
								return null;
							}
							const active = key === activeSurfaceKey;
							if ( key === 'design' ) {
								return (
									<SurfaceLayer key={ key } active={ active } design>
										{ /* The view waits for the site's font stylesheet; only this pane should. */ }
										<Suspense fallback={ null }>
											{ siteDesign.isPending ||
											( siteDesign.isFetching && ! siteDesign.data ) ? null : (
												<DesignSystemView
													siteId={ site.id }
													siteDesign={ siteDesign.data ?? null }
													onReadyChange={ onDesignReady }
													error={ siteDesign.error }
													onRetry={ () => void siteDesign.refetch() }
													retrying={ siteDesign.isFetching }
													active={ active && ! inactive && ! collapsed }
													tool={ annotationTools.tool }
													clearSelection={ annotationTools.clearSelection }
													onInspectorEvent={ handleInspectorEvent }
												/>
											) }
										</Suspense>
									</SurfaceLayer>
								);
							}
							if ( key === 'email' ) {
								return (
									<SurfaceLayer key={ key } active={ active }>
										<EmailView
											key={ site.id }
											siteId={ site.id }
											active={ active && ! collapsed }
											onOpenLink={ openEmailLink }
											onAnnotationPick={ handleAnnotationPick }
											onAnnotationAnchor={ ( anchor: AnnotationAnchor | null ) =>
												setAnnotationAnchor( toViewportAnchor( anchor ) )
											}
										/>
									</SurfaceLayer>
								);
							}
							if ( key === 'terminal' ) {
								const terminalId = getTerminalId( surface.path );
								return (
									<SurfaceLayer key={ key } active={ active }>
										{ terminalId && (
											<TerminalView
												key={ terminalId }
												terminalId={ terminalId }
												active={ active && ! collapsed && ! inactive }
												onTitleChange={ onTitleChange }
											/>
										) }
									</SurfaceLayer>
								);
							}
							const frameKey = getFrameKey( siteUrl, surface );
							const requestedUrl = resolvePreviewUrl(
								siteUrl,
								canUseWebview ? surface.path : surface.requestedPath,
								live
							);
							const wpcom = site.liveRemote?.provider === 'wpcom';
							const shareUrl = site.liveRemote?.site.preview?.shareUrl;
							const frameSrc =
								wpcom &&
								getPathFromPreviewUrl( requestedUrl, siteUrl ) &&
								getPreviewRealm( requestedUrl ) === 'frontend' &&
								! isWordPressAuthPath( requestedUrl )
									? getWpcomFrameUrl( requestedUrl, shareUrl )
									: requestedUrl;
							const pageUrl = ( url: string ) => {
								if ( url === frameSrc ) return requestedUrl;
								return wpcom && getPathFromPreviewUrl( url, siteUrl )
									? getWpcomPageUrl( url, shareUrl )
									: url;
							};
							const navigate = ( url: string ) => handleSurfaceNavigation( key, pageUrl( url ) );
							const publishBrowserState = ( state: BrowserNavigationState ) => {
								if ( ! wpcom ) return handleSurfaceBrowserState( key, state );
								handleSurfaceBrowserState( key, {
									...state,
									url: state.url && pageUrl( state.url ),
									historyEntries: state.historyEntries.map( ( entry ) => ( {
										...entry,
										url: pageUrl( entry.url ),
									} ) ),
								} );
							};
							const inspectorProps = {
								annotations: key === 'site' && ! inactive ? annotations : undefined,
								onInspectorReady: ( inspectorReady: boolean ) => {
									patchSurface( key, { inspectorReady } );
									if ( active && ! inspectorReady ) setAnnotationAnchor( null );
								},
								onInspectorEvent: active ? handleInspectorEvent : undefined,
							};
							return (
								<SurfaceLayer
									key={ key }
									active={ active }
									responsive={
										key === 'site'
											? {
													siteId: site.id,
													settings: responsiveSettings,
													scale: responsiveScale,
													active: responsiveActive,
											  }
											: undefined
									}
									loading={ loadingStage || ( key === 'site' && awaitingSignIn ) }
									failed={ surface.browser.failed }
								>
									{ key === 'site' && awaitingSignIn ? null : canUseWebview ? (
										<WebviewSurface
											key={ `${ site.id }-${ key }#${ signedIn }` }
											url={ frameSrc }
											followRedirects={ live }
											partition={ partition }
											colorScheme={ previewBrowser.colorScheme }
											allowImageAttachment={ !! onAttachPreviewImage }
											reloadNonce={ surface.reloadNonce }
											// phpMyAdmin isn't an annotation target, so the
											// inspector never goes near it, nor a live site's page
											// before the preview signs in, as in a frame.
											inspector={ key === 'site' && ! inactive && ( ! live || signedIn ) }
											onAnnotate={
												active &&
												! inactive &&
												! collapsed &&
												canAnnotate &&
												annotate &&
												! annotate.disabled &&
												! annotations.editingId
													? beginAnnotating
													: undefined
											}
											{ ...inspectorProps }
											annotationTool={ textOnlyAnnotations ? 'select' : annotationTools.tool }
											clearSelection={ annotationTools.clearSelection }
											browserCommand={ surface.browserCommand }
											onBrowserStateChange={ publishBrowserState }
											onNavigate={ navigate }
											onAdminBarVisibilityChange={
												key === 'site' && ! live
													? ( adminBarVisible ) => patchSurface( key, { adminBarVisible } )
													: undefined
											}
											onLoad={ ( url, guestId ) => handleSurfaceLoad( key, url, guestId ) }
										/>
									) : (
										<FrameSurface
											inspector={ key === 'site' && ! inactive }
											{ ...inspectorProps }
											annotationTool={ textOnlyAnnotations ? 'select' : annotationTools.tool }
											clearSelection={ annotationTools.clearSelection }
											onOpenLinkInTab={
												! inactive && ! collapsed && active ? onOpenLinkInTab : undefined
											}
											key={ `${ frameKey }#${ signedIn }` }
											src={ frameSrc }
											title={ getSiteDisplayName( site.name ) }
											browserCommand={ surface.browserCommand }
											onCommandHandled={ () => patchSurface( key, { browserCommand: null } ) }
											onAdminBarVisibilityChange={
												key === 'site' && ! live
													? ( adminBarVisible ) => patchSurface( key, { adminBarVisible } )
													: undefined
											}
											onNavigate={ navigate }
											onLoadingChange={ ( loading ) => {
												patchSurface( key, { browser: { ...surface.browser, loading } } );
											} }
											onLoad={ () => {
												setLoadedFrames( ( frames ) => ( { ...frames, [ key ]: frameKey } ) );
											} }
											onSettle={ ( committed, title, failed ) => {
												const url = committed && pageUrl( committed );
												if ( ! failed ) {
													handleSurfaceLoad( key, url ?? requestedUrl );
												}
												handleSurfaceBrowserState( key, {
													...EMPTY_BROWSER_STATE,
													url: live && ! failed ? url : null,
													title,
													failed,
												} );
											} }
										/>
									) }
									{ surface.browser.failed ? (
										<PreviewLoadFailed onRetry={ () => sendSurfaceCommand( key, 'reload' ) } />
									) : null }
								</SurfaceLayer>
							);
						} ) }
					{ signInFrame }
					<SiteContextMenu site={ site } disabled={ canPreview }>
						<div className={ styles.empty }>
							<PreviewParticles
								showDots={ blank || showStoppedPreview || showLoading }
								active={ showLoading }
								showLogo={ showLoading }
							/>
							{ ! blank && ( loadingStage || navigating ) ? (
								<VisuallyHidden role="status">{ __( 'Loading site preview' ) }</VisuallyHidden>
							) : null }
							{ ( blank || ! canPreview ) && ! isStarting && ! loadingStage ? (
								<div className={ styles.emptyContent }>
									<SiteToolLauncher
										site={ site }
										actions={ tools }
										live={ live }
										active={ ! collapsed && ! inactive }
									/>
								</div>
							) : null }
						</div>
					</SiteContextMenu>
					<AnnotationTools
						ref={ annotationToolsRef }
						{ ...annotationTools.controls }
						visible={
							! inactive && ! collapsed && annotations.active && canAnnotate && !! annotate
						}
						pageTools={ pageTools }
						disabled={ isAnnotationsBusy( annotations ) }
						onDiscard={ discard }
					/>
					{ ! inactive && ! blank && canAnnotateSurface ? (
						<AnnotationOverlay
							textOnly={ textOnlyAnnotations }
							directSendOnly={ textOnlyAnnotations }
							toolsRef={ annotationToolsRef }
							siteId={ site.id }
							anchor={ annotationAnchor }
							onSend={ sendAnnotations }
							onEscape={ annotationTools.escapeDraft }
						/>
					) : null }
					{ previewFind.open ? (
						<PreviewFindBar
							query={ previewFind.query }
							matches={ previewFind.matches }
							pending={ previewFind.pending }
							activeMatch={ previewFind.activeMatch }
							focusNonce={ previewFind.focusNonce }
							onQueryChange={ previewFind.updateQuery }
							onNext={ previewFind.findNext }
							onPrevious={ previewFind.findPrevious }
							onClose={ previewFind.closeFind }
						/>
					) : null }
				</div>
			</div>
		</aside>
	);
}

export function SitePreview( props: SitePreviewProps ) {
	const { onAttachPreviewImage } = props;
	const { mutate: startReviewSite } = useStartSite();
	const reviewStarting = useIsSiteStarting( props.site.id );
	const {
		path: hostPath,
		onPathChange: onHostPathChange,
		site: reviewSite,
		liveUrl: reviewLiveUrl,
		onStartAnnotating: onReviewStart,
	} = props;
	const narrow = useMediaQuery( NARROW_WORKSPACE_QUERY );
	const { workspace, selected, patch, select, update, add } = usePreviewTabs(
		previewTabsKey( props.site.id, props.liveUrl ),
		hostPath
	);

	const stopping = useIsSiteStopping( props.site.id );
	const operation = useSiteOperation( props.site );
	useLayoutEffect( () => {
		if (
			( narrow || ! props.liveUrl ) &&
			! stopping &&
			operation !== 'stop' &&
			selected.path === null
		) {
			patch( selected.id, { path: '/', title: null } );
		}
	}, [ narrow, props.liveUrl, stopping, operation, selected.id, selected.path, patch ] );

	const [ observed, setObserved ] = useState< {
		host: string;
		selectedId: string;
		forwarded: string | null;
	} >( { host: hostPath, selectedId: workspace.selectedId, forwarded: null } );
	const root = useRef< HTMLDivElement >( null );
	const live = !! props.liveUrl;
	const siteUrl = props.liveUrl
		? getPreviewWebUrl( selected.path ?? '' )?.origin ?? props.liveUrl
		: getSiteUrl( props.site );
	const openLinkInTab = useCallback(
		( url: string ) => {
			const path = getPathFromPreviewUrl( url, siteUrl );
			if ( path ) add( live ? url : path, { background: true } );
		},
		[ add, live, siteUrl ]
	);
	useEffect(
		() =>
			subscribePreviewAction( ( _event, request ) => {
				if ( request.action === 'annotate' ) return;
				const { guestId, action, url } = request;
				if ( props.collapsed ) return;
				const views = root.current?.querySelectorAll< WebviewTag >(
					'[data-active-tab]:not([inert]) webview'
				);
				const guest = Array.from( views ?? [] ).find( ( view ) => {
					try {
						return getWebviewContentsId( view ) === guestId;
					} catch {
						return false;
					}
				} );
				if ( ! guest ) return;
				if ( action === 'attach-image' ) onAttachPreviewImage?.( props.site.id, url );
				else openLinkInTab( url );
			} ),
		[ openLinkInTab, props.collapsed, onAttachPreviewImage, props.site.id ]
	);
	const lastFocusRequest = useRef( workspace.focusRequest );
	const externalNavigation =
		observed.host !== hostPath &&
		observed.forwarded !== hostPath &&
		observed.selectedId === workspace.selectedId;
	useEffect( () => {
		update( ( current ) => current );
	}, [ update ] );
	useLayoutEffect( () => {
		if ( observed.selectedId !== workspace.selectedId ) {
			const path = selected.path ?? '/';
			setObserved( { host: hostPath, selectedId: workspace.selectedId, forwarded: path } );
			onHostPathChange?.( path );
		} else if ( observed.host !== hostPath ) {
			setObserved( { host: hostPath, selectedId: workspace.selectedId, forwarded: null } );
			if ( observed.forwarded !== hostPath ) {
				patch( workspace.selectedId, { path: hostPath, title: null } );
			}
		} else if (
			narrow &&
			selected.path &&
			selected.path !== hostPath &&
			observed.forwarded !== selected.path
		) {
			// Opening a tool in place changes the path without changing the selected tab.
			setObserved( { ...observed, forwarded: selected.path } );
			onHostPathChange?.( selected.path );
		}
	}, [ narrow, hostPath, onHostPathChange, workspace.selectedId, selected.path, patch, observed ] );

	useEffect( () => {
		if ( lastFocusRequest.current === workspace.focusRequest ) return;
		lastFocusRequest.current = workspace.focusRequest;
		if ( props.collapsed ) return;
		const frame = requestAnimationFrame( () => {
			root.current
				?.closest( 'main' )
				?.querySelector< HTMLElement >( '[data-preview-tabs] [role="tab"][aria-selected="true"]' )
				?.focus();
		} );
		return () => cancelAnimationFrame( frame );
	}, [ workspace.focusRequest, props.collapsed ] );

	const navigate = useCallback(
		( id: string, path: string ) => {
			patch( id, { path, title: null } );
			if ( id === workspace.selectedId ) {
				setObserved( ( current ) => ( { ...current, forwarded: path } ) );
				onHostPathChange?.( path );
			}
		},
		[ patch, workspace.selectedId, onHostPathChange ]
	);
	useEffect( () => {
		if ( reviewLiveUrl ) return;
		return subscribeAnnotationReview( reviewSite.id, ( id ) => {
			const requested = getSiteAnnotations( reviewSite.id ).notes.find(
				( note ) => note.id === id
			);
			if ( ! requested || onReviewStart?.() === false ) return;
			const accepted = editAnnotation( reviewSite.id, id );
			const current = getSiteAnnotations( reviewSite.id );
			const note = accepted
				? requested
				: current.notes.find( ( note ) => note.id === current.editingId );
			if ( ! note ) return;
			const path = note.email
				? EMAIL_PREVIEW_PATH
				: note.path === 'DESIGN.md'
				? DESIGN_SYSTEM_PREVIEW_PATH
				: note.path ?? '/';
			const match = workspace.tabs.find( ( tab ) => tab.path === path );
			if ( match && ! narrow ) select( match.id );
			else navigate( workspace.selectedId, path );
			setAnnotating( reviewSite.id, true );
			if ( ! reviewSite.running && ! reviewStarting )
				startReviewSite( reviewSite.id, {
					onError: () => setAnnotating( reviewSite.id, false ),
				} );
		} );
	}, [
		narrow,
		reviewSite,
		reviewLiveUrl,
		onReviewStart,
		workspace.tabs,
		workspace.selectedId,
		select,
		navigate,
		reviewStarting,
		startReviewSite,
	] );
	// Moving an iframe or webview can reload or disconnect it, so keep panes in a stable order.
	const previewPanes = [ ...workspace.tabs ].sort( ( a, b ) => a.id.localeCompare( b.id ) );
	return (
		<div ref={ root } className={ styles.tabWorkspace }>
			{ previewPanes.map( ( tab ) => {
				const active = tab.id === workspace.selectedId;
				return (
					<div
						key={ tab.id }
						className={ styles.tabPane }
						data-active-tab={ active || undefined }
						aria-hidden={ ! active || undefined }
						inert={ ! active }
					>
						<SitePreviewContent
							narrow={ narrow }
							{ ...props }
							path={ active && externalNavigation ? hostPath : tab.path ?? '/' }
							inactive={ ! active }
							blank={ tab.path === null }
							collapsed={ props.collapsed || ! active }
							onPathChange={ ( path ) => navigate( tab.id, path ) }
							onThumbnail={ ( path, image ) =>
								update( ( current ) => {
									const target = current.tabs.find( ( t ) => t.id === tab.id );
									if (
										target?.path !== path ||
										( target.thumbnail?.path === path && target.thumbnail.image === image )
									)
										return current;
									return {
										...current,
										tabs: current.tabs.map( ( t ) =>
											t.id === tab.id ? { ...t, thumbnail: { path, image } } : t
										),
									};
								} )
							}
							onTitleChange={ ( title ) => patch( tab.id, { title } ) }
							onOpenLinkInTab={ openLinkInTab }
						/>
					</div>
				);
			} ) }
		</div>
	);
}

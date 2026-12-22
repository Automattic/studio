import { __ } from '@wordpress/i18n';
import { isAppleOS } from '@wordpress/keycodes';
import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';
import { PanelLoadError } from '@/features/sites/panel-load-error';
import {
	getPreviewWebUrl,
	normalizeDocumentTitle,
} from '@/features/sites/site-preview/browser-state';
import { forwardCommandPaletteShortcut } from '@/lib/keyboard';
import { ResponsiveViewport } from '../responsive-preview/viewport';
import { useFrameInspector, type FrameInspectorProps } from './frame-inspector';
import styles from './style.module.css';
import type { ResponsivePreviewSettings } from '@/data/responsive-preview';
import type { BrowserCommand } from '@/features/sites/site-preview/browser-state';
import type { ReactNode } from 'react';

export { WebviewSurface } from './webview-surface';
export { isElectron } from './webview';

// One stacked layer per mounted surface. Only the active layer is visible; the
// other stays mounted and laid out at its own size, so coming back to it is a
// reload with nothing to resize or re-emulate.
export function SurfaceLayer( {
	active,
	loading,
	failed,
	design,
	responsive,
	children,
}: {
	active: boolean;
	loading?: boolean;
	failed?: boolean;
	design?: boolean;
	responsive?: {
		siteId: string;
		settings: ResponsivePreviewSettings;
		scale: number;
		active: boolean;
	};
	children: ReactNode;
} ) {
	return (
		<div
			className={ clsx( styles.realmLayer, ! active && styles.realmLayerHidden ) }
			data-tab-surface
			data-loading={ loading || undefined }
			inert={ active ? undefined : true }
		>
			<ResponsiveViewport { ...responsive } active={ active && ( responsive?.active ?? true ) }>
				<div
					className={ clsx( styles.surfaceFrame, design && styles.designSurface ) }
					data-design-surface={ design || undefined }
					data-failed={ failed || undefined }
				>
					{ children }
				</div>
			</ResponsiveViewport>
		</div>
	);
}

function getIframePage( iframe: HTMLIFrameElement ) {
	try {
		const document = iframe.contentDocument;
		const url = document && getPreviewWebUrl( document.URL );
		return url && { url: url.href, title: normalizeDocumentTitle( document.title ) };
	} catch {
		return null;
	}
}

// Non-Electron fallback: plain iframe. Reloads by remounting; back/forward aren't reachable from
// the host. The bridge the site prints in its pages reports navigation and runs the annotation
// inspector.
export function FrameSurface( {
	src,
	title,
	onLoad,
	onSettle,
	onNavigate,
	onLoadingChange,
	browserCommand,
	onCommandHandled,
	onAdminBarVisibilityChange,
	onOpenLinkInTab,
	...inspectorProps
}: FrameInspectorProps & {
	src: string;
	title: string;
	onLoad: ( src: string ) => void;
	// Cross-origin frames can settle without exposing their committed URL.
	onSettle: ( url: string | null, title: string | null, failed: boolean ) => void;
	onNavigate?: ( url: string ) => void;
	onLoadingChange?: ( loading: boolean ) => void;
	browserCommand?: BrowserCommand | null;
	onCommandHandled?: () => void;
	onAdminBarVisibilityChange?: ( visible: boolean | null ) => void;
	onOpenLinkInTab?: ( url: string ) => void;
} ) {
	const ref = useRef< HTMLIFrameElement | null >( null );
	const callbacks = useRef( {
		onAdminBarVisibilityChange,
		onNavigate,
		onLoadingChange,
		onSettle,
		onOpenLinkInTab,
	} );
	const navigationId = useRef( 0 );
	const loadInspector = useFrameInspector( ref, navigationId, inspectorProps );
	const pendingProbe = useRef( 0 );
	const reportedPage = useRef< {
		navigationId: number;
		url: string;
		title: string | null;
	} | null >( null );
	useEffect( () => {
		callbacks.current = {
			onAdminBarVisibilityChange,
			onNavigate,
			onLoadingChange,
			onSettle,
			onOpenLinkInTab,
		};
	}, [ onAdminBarVisibilityChange, onNavigate, onLoadingChange, onSettle, onOpenLinkInTab ] );
	useEffect( () => {
		if ( browserCommand?.type !== 'login' && browserCommand?.type !== 'read-admin-bar' ) return;
		ref.current?.contentWindow?.postMessage(
			{
				type:
					browserCommand.type === 'login'
						? 'studio:preview:login'
						: 'studio:preview:read-admin-bar',
			},
			new URL( src ).origin
		);
		onCommandHandled?.();
	}, [ browserCommand, onCommandHandled, src ] );

	useEffect( () => {
		const onMessage = ( event: MessageEvent ) => {
			const iframe = ref.current;
			if (
				! iframe ||
				event.source !== iframe.contentWindow ||
				event.origin !== new URL( iframe.src ).origin
			) {
				return;
			}
			if ( event.data?.type === 'studio:preview:navigating' ) {
				if ( event.data.navigationId !== navigationId.current ) return;
				pendingProbe.current += 1;
				callbacks.current.onAdminBarVisibilityChange?.( null );
				callbacks.current.onLoadingChange?.( true );
				return;
			}
			if ( event.data?.type === 'studio:preview:open-link' ) {
				if (
					event.data.navigationId === navigationId.current &&
					typeof event.data.url === 'string'
				)
					callbacks.current.onOpenLinkInTab?.( event.data.url );
				return;
			}
			if ( event.data?.type === 'studio:preview:admin-bar-state' ) {
				const { visible, url, title, navigationId: reportedNavigationId } = event.data;
				if (
					reportedNavigationId !== navigationId.current ||
					( typeof visible !== 'boolean' && visible !== null ) ||
					typeof url !== 'string'
				)
					return;
				try {
					if ( new URL( url ).origin !== event.origin ) return;
				} catch {
					return;
				}
				pendingProbe.current += 1;
				callbacks.current.onNavigate?.( url );
				const pageTitle = normalizeDocumentTitle( title );
				const previous = reportedPage.current;
				if (
					! previous ||
					previous.navigationId !== reportedNavigationId ||
					previous.url !== url ||
					previous.title !== pageTitle
				) {
					reportedPage.current = { navigationId: reportedNavigationId, url, title: pageTitle };
					callbacks.current.onSettle( url, pageTitle, false );
				}
				callbacks.current.onAdminBarVisibilityChange?.( visible );
				return;
			}
			if ( event.data?.type !== 'studio:preview-shortcuts:command-palette' ) return;
			forwardCommandPaletteShortcut( iframe );
		};
		window.addEventListener( 'message', onMessage );
		return () => {
			pendingProbe.current += 1;
			window.removeEventListener( 'message', onMessage );
		};
	}, [] );

	return (
		<iframe
			ref={ ref }
			className={ styles.iframe }
			data-annotation-surface={ inspectorProps.inspector ? 'frame' : undefined }
			src={ src }
			title={ title }
			onLoad={ ( event ) => {
				callbacks.current.onAdminBarVisibilityChange?.( null );
				navigationId.current += 1;
				const probe = ++pendingProbe.current;
				const { src: loadedSrc } = event.currentTarget;
				event.currentTarget.contentWindow?.postMessage(
					{
						type: 'studio:preview-shortcuts:init',
						apple: isAppleOS(),
						navigationId: navigationId.current,
					},
					new URL( loadedSrc ).origin
				);
				loadInspector();
				const page = getIframePage( event.currentTarget );
				if ( page && page.url !== loadedSrc ) callbacks.current.onNavigate?.( page.url );
				onLoad( loadedSrc );
				// A frame fires `load` for the browser's own error page too, and
				// it's cross-origin, so ask the server whether it's there at all.
				void fetch( new URL( '/', loadedSrc ).toString(), {
					method: 'HEAD',
					mode: 'no-cors',
					cache: 'no-store',
				} )
					.then(
						() => false,
						() => true
					)
					.then( ( failed ) => {
						if ( probe === pendingProbe.current )
							callbacks.current.onSettle( page?.url ?? null, page?.title ?? null, failed );
					} );
			} }
		/>
	);
}

export function PreviewLoadFailed( { onRetry }: { onRetry: () => void } ) {
	return (
		<PanelLoadError
			className={ styles.loadFailed }
			message={ __( 'Browser could not load.' ) }
			onRetry={ onRetry }
		/>
	);
}

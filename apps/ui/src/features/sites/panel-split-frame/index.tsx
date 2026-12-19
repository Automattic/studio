import { ResizeHandle, ResizeOverlay } from '@studio/ds';
import { getMotionDuration } from '@studio/ds/theme';
import { __, isRTL } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { WindowControlsCornerContext } from '@/data/host/use-window-controls-inset';
import { PANEL_SPLIT_MIN_WIDTH } from '@/data/resizable-panels';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import styles from './style.module.css';
import { usePanelSplit } from './use-panel-split';

export interface PanelSplitFramePanelProps {
	collapsed: boolean;
}

interface PanelSplitFrameProps {
	siteId?: string;
	header?: ReactNode;
	// Keep the preview mounted while closed so its webview stays warm.
	panel?: ( props: PanelSplitFramePanelProps ) => ReactNode;
	panelOpen?: boolean;
	onPanelClose?: () => void;
	onChatClose?: () => void;
	// The panel fills the frame over the hidden chat; the sidebar stays.
	chatHidden?: boolean;
	children?: ReactNode;
}

export function PanelSplitFrame( {
	siteId,
	header,
	panel,
	panelOpen = false,
	onPanelClose,
	onChatClose,
	chatHidden = false,
	children,
}: PanelSplitFrameProps ) {
	const showPanel = panelOpen && panel != null;
	const contentCollapsed = showPanel && chatHidden;
	const [ closingChat, setClosingChat ] = useState( false );
	const { rootRef, containerWidth, contentWidthVar, isResizing, handleProps } = usePanelSplit( {
		showPanel,
		siteId,
		onPanelClose,
		onChatClose:
			onChatClose &&
			( () => {
				setClosingChat( true );
				onChatClose();
			} ),
	} );
	useEffect( () => {
		if ( ! closingChat ) return;
		const timer = window.setTimeout( () => setClosingChat( false ), getMotionDuration( 'layout' ) );
		return () => window.clearTimeout( timer );
	}, [ closingChat ] );
	const isSidebarCollapsed = useSidebarCollapsed();
	const resizable = ( containerWidth ?? Infinity ) >= PANEL_SPLIT_MIN_WIDTH;

	const rootStyle = {
		'--panel-frame-boundary': showPanel ? ( contentCollapsed ? '0px' : contentWidthVar ) : '100%',
		'--panel-frame-content-width': contentWidthVar,
		'--panel-frame-visible-content-width': contentCollapsed ? '0px' : contentWidthVar,
	} as CSSProperties;
	// Which pane reaches the window's top-right corner. The panel sits at the
	// inline end, so in RTL it only gets there when it fills the frame, and the
	// content only when the sidebar isn't there.
	const contentInCorner =
		! contentCollapsed && ( ! showPanel || ( isRTL() && isSidebarCollapsed ) );
	const panelInCorner = showPanel && ( contentCollapsed || ! isRTL() );

	return (
		<>
			<div
				ref={ rootRef }
				className={ clsx(
					styles.root,
					header && styles.rootWithHeader,
					showPanel && styles.rootPanelOpen,
					isResizing && styles.rootPanelResizing,
					showPanel && ! contentCollapsed && styles.rootEdge
				) }
				style={ rootStyle }
				data-closing-chat={ ( closingChat && contentCollapsed ) || undefined }
			>
				{ header }
				<div
					className={ clsx( styles.contentColumn, contentCollapsed && styles.contentColumnHidden ) }
					aria-hidden={ contentCollapsed || undefined }
					inert={ contentCollapsed }
				>
					<WindowControlsCornerContext.Provider value={ contentInCorner }>
						{ children }
					</WindowControlsCornerContext.Provider>
				</div>
				{ panel ? (
					<div className={ styles.panelSlot } aria-hidden={ ! showPanel } inert={ ! showPanel }>
						<WindowControlsCornerContext.Provider value={ panelInCorner }>
							{ panel( { collapsed: ! showPanel } ) }
						</WindowControlsCornerContext.Provider>
					</div>
				) : null }
				{ panel && resizable ? (
					<div
						className={ styles.panelResizeHandle }
						aria-hidden={ ! showPanel || contentCollapsed || undefined }
						inert={ ! showPanel || contentCollapsed }
					>
						<ResizeHandle
							className={ styles.panelResizeGrip }
							label={ __( 'Resize panel' ) }
							{ ...handleProps }
							onDoublePress={ onPanelClose }
						/>
					</div>
				) : null }
				{ isResizing ? <ResizeOverlay /> : null }
			</div>
		</>
	);
}

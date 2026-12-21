import { usePointerDrag } from '@studio/ds/hooks';
import { isRTL } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
	clampResizablePanelWidth,
	getPanelCollapseProgress,
	getResizablePanelMaxWidth,
	getStoredResizablePanelWidth,
	getViewportWidth,
	PANEL_WIDTHS_RESET_EVENT,
	PANEL_COLLAPSE_OVERSHOOT,
	storeResizablePanelWidth,
	type ResizablePanelConfig,
} from '@/data/resizable-panels';
import type { KeyboardEvent } from 'react';

interface UseResizablePanelOptions {
	config: ResizablePanelConfig;
	storageKey: string;
	onCollapse?: () => void;
}

export function useResizablePanel( { config, storageKey, onCollapse }: UseResizablePanelOptions ) {
	// In RTL the panel (and its resize edge) sits mirrored, so a rightward drag
	// shrinks it.
	const growsWithDeltaX = ! isRTL();
	const [ viewportWidth, setViewportWidth ] = useState( getViewportWidth );
	const [ preferredWidth, setWidth ] = useState( () =>
		getStoredResizablePanelWidth( storageKey, config )
	);
	const width = clampResizablePanelWidth( preferredWidth, config, viewportWidth );

	const maxWidth = useMemo(
		() => getResizablePanelMaxWidth( viewportWidth, config ),
		[ config, viewportWidth ]
	);

	const saveWidth = useCallback(
		( nextWidth: number ) => {
			const clampedWidth = clampResizablePanelWidth( nextWidth, config, getViewportWidth() );
			setWidth( clampedWidth );
			storeResizablePanelWidth( storageKey, clampedWidth );
			return clampedWidth;
		},
		[ config, storageKey ]
	);

	const { isDragging, onMouseDown } = usePointerDrag( {
		onStart: () => width,
		onMove: ( start, deltaX ) => {
			const delta = growsWithDeltaX ? deltaX : -deltaX;
			setWidth( start + delta );
			return start + delta;
		},
		onCommit: ( latest ) => {
			if ( onCollapse && latest <= config.minWidth - PANEL_COLLAPSE_OVERSHOOT ) {
				setWidth( width );
				onCollapse();
				return;
			}
			saveWidth( latest );
		},
	} );

	const handleKeyDown = useCallback(
		( event: KeyboardEvent< HTMLElement > ) => {
			const step = event.shiftKey ? 40 : 16;
			if ( event.key === 'Home' ) {
				event.preventDefault();
				saveWidth( config.minWidth );
				return;
			}
			if ( event.key === 'End' ) {
				event.preventDefault();
				saveWidth( maxWidth );
				return;
			}
			if ( event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' ) {
				return;
			}
			event.preventDefault();
			const direction = event.key === 'ArrowRight' ? 1 : -1;
			const delta = growsWithDeltaX ? direction * step : direction * -step;
			saveWidth( width + delta );
		},
		[ config.minWidth, growsWithDeltaX, maxWidth, saveWidth, width ]
	);

	useEffect( () => {
		const handleResize = () => {
			const nextViewportWidth = getViewportWidth();
			setViewportWidth( nextViewportWidth );
		};
		const handleReset = () => setWidth( config.defaultWidth );
		window.addEventListener( 'resize', handleResize );
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, handleReset );
		return () => {
			window.removeEventListener( 'resize', handleResize );
			window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, handleReset );
		};
	}, [ config ] );

	return {
		width,
		// The panel keeps its minimum layout width while its frame yields to the drag.
		collapseProgress: isDragging ? getPanelCollapseProgress( preferredWidth, config.minWidth ) : 0,
		viewportWidth,
		minWidth: config.minWidth,
		maxWidth,
		isResizing: isDragging,
		handleResizeStart: onMouseDown,
		handleKeyDown,
	};
}

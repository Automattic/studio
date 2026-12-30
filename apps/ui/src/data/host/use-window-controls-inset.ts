import { useWindowControlsOverlay } from '@studio/ds/hooks';
import { isRTL } from '@wordpress/i18n';
import { createContext, useContext } from 'react';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useWindowControlsSurface } from '@/data/host/use-window-controls-surface';

/**
 * Whether the surrounding panel reaches the window's physical top-right corner,
 * where Windows/Linux paint the native window controls. Set by the layout that
 * knows where each panel sits (see PanelSplitFrame).
 */
export const WindowControlsCornerContext = createContext( false );

/**
 * Width a header must leave free at its physical right so the Windows/Linux
 * window controls don't cover it, or 0 when its panel isn't in that corner.
 * While it is, the controls are repainted to match `surface`.
 */
export function useWindowControlsInset( surface: 'content' | 'toolbar' ): number {
	const inCorner = useContext( WindowControlsCornerContext );
	const windowControls = useWindowControlsOverlay();
	const inset = inCorner && windowControls ? windowControls.controlsWidth : 0;
	useWindowControlsSurface( inset > 0 ? surface : null );
	return inset;
}

/**
 * Inset for the trailing header controls, including the native window buttons
 * on Windows/Linux in LTR and macOS in RTL.
 */
export function useInlineEndControlsInset(): string {
	const windowControls = useWindowControlsOverlay();
	const trafficLightSpace = useTrafficLightSpace();
	if ( isRTL() ) {
		return trafficLightSpace.end ? 'var(--traffic-light-space)' : 'var(--band-inset)';
	}
	return `calc(var(--band-inset) + ${ windowControls?.controlsWidth ?? 0 }px)`;
}

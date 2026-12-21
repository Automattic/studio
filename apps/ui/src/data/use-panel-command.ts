import { PanelRightIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { createContext, useContext } from 'react';

export const PanelCommandContext = createContext< {
	siteId?: string;
	isLive: boolean;
	close: () => void;
	canToggle?: boolean;
	toggle: () => void;
	chatHidden: boolean;
	toggleChat?: () => void;
} | null >( null );

// Closes the panel when it shows that local site. It never changes, so a caller doesn't render
// again each time the panel does.
export const CloseSitePanelContext = createContext< ( ( siteId: string ) => void ) | null >( null );

export function usePanelCommand( siteId?: string ) {
	const panel = useContext( PanelCommandContext );
	if ( ! panel || panel.canToggle === false || ! siteId || panel.siteId !== siteId )
		return undefined;

	return {
		name: 'panel',
		displayName: __( 'Toggle panel' ),
		description: __( 'Show or hide the side panel.' ),
		icon: PanelRightIcon,
		run: panel.toggle,
	};
}

import { PanelRightIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useSiteChatHidden, useWorkspacePanel } from '@/data/use-session-ui';

export function usePanelCommand( siteId?: string ) {
	const shown = useSiteChatHidden( siteId );
	const { toggle } = useWorkspacePanel();
	if ( shown === null ) return undefined;

	return {
		name: 'panel',
		displayName: __( 'Toggle panel' ),
		description: __( 'Show or hide the side panel.' ),
		icon: PanelRightIcon,
		run: toggle,
	};
}

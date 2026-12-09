import { PanelRightIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useSiteWorkspace } from '@/data/use-session-ui';

export function usePanelCommand( siteId?: string ) {
	const workspace = useSiteWorkspace( siteId );
	if ( ! workspace ) return undefined;

	return {
		name: 'panel',
		displayName: __( 'Toggle panel' ),
		description: __( 'Show or hide the side panel.' ),
		icon: PanelRightIcon,
		run: workspace.toggle,
	};
}

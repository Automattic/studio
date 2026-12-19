import { IconButton, Tooltip, TooltipTrigger, TooltipContent } from '@studio/ds';
import { WorkspaceNavigationIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useContext } from 'react';
import {
	SidebarHeaderActionContext,
	useSidebarCollapsed,
	useSidebarOpen,
	useSidebarHover,
	useToggleSidebar,
} from '@/data/use-sidebar-collapsed';
import styles from './style.module.css';

function SidebarToggle() {
	const collapsed = ! useSidebarOpen();
	const toggleSidebar = useToggleSidebar();
	const hover = useSidebarHover();
	const label = collapsed ? __( 'Show sidebar' ) : __( 'Hide sidebar' );
	return (
		<span className={ styles.root }>
			<Tooltip>
				<TooltipTrigger
					render={
						<IconButton
							highlightOnToggle={ false }
							label={ label }
							icon={ <WorkspaceNavigationIcon glyph="panel" /> }
							tooltip={ false }
							aria-expanded={ ! collapsed }
							data-sidebar-toggle
							onClick={ toggleSidebar }
						/>
					}
				/>
				{ ! hover.peek && <TooltipContent side="bottom">{ label }</TooltipContent> }
			</Tooltip>
		</span>
	);
}

export function HeaderSidebarToggle() {
	const collapsed = useSidebarCollapsed();
	const action = useContext( SidebarHeaderActionContext );
	return (
		<span
			className={ styles.headerSlot }
			data-sidebar-header-slot
			data-collapsed={ collapsed || undefined }
		>
			<SidebarToggle />
			{ collapsed ? action : null }
		</span>
	);
}

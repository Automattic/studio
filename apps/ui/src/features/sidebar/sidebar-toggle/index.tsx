import { SidebarIconButton, Tooltip, TooltipTrigger, TooltipContent } from '@studio/ds';
import { WorkspaceNavigationIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useContext } from 'react';
import {
	SidebarHeaderActionContext,
	useSidebarFlyout,
	useSidebarOpen,
	useToggleSidebar,
} from '@/data/use-sidebar-collapsed';
import styles from './style.module.css';

function SidebarToggle() {
	const collapsed = ! useSidebarOpen();
	const toggleSidebar = useToggleSidebar();
	const peek = useSidebarFlyout() === 'hover';
	const label = collapsed ? __( 'Show sidebar' ) : __( 'Hide sidebar' );
	return (
		<span className={ styles.root }>
			<Tooltip>
				<TooltipTrigger
					render={
						<SidebarIconButton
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
				{ ! peek && <TooltipContent side="bottom">{ label }</TooltipContent> }
			</Tooltip>
		</span>
	);
}

export function HeaderSidebarToggle() {
	const action = useContext( SidebarHeaderActionContext );
	return (
		<span className={ styles.headerSlot } data-sidebar-header-slot>
			<SidebarToggle />
			{ action }
		</span>
	);
}

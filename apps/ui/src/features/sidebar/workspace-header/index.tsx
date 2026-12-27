import { clsx } from 'clsx';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useSidebarCollapsed, useToggleSidebar } from '@/data/use-sidebar-collapsed';
import { HeaderSidebarToggle } from '../sidebar-toggle';
import styles from './style.module.css';

export function WorkspaceHeader() {
	const toggleSidebar = useToggleSidebar();
	const sidebarCollapsed = useSidebarCollapsed();
	const reserveTrafficLightSpace = useTrafficLightSpace().start;
	return (
		<header
			data-sidebar-flyout-header
			className={ clsx(
				styles.header,
				sidebarCollapsed && reserveTrafficLightSpace && styles.headerSidebarCollapsed
			) }
		>
			{ toggleSidebar && <HeaderSidebarToggle /> }
		</header>
	);
}

import { clsx } from 'clsx';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import { HeaderSidebarToggle } from '@/features/sidebar';
import styles from './style.module.css';
import type { ReactNode } from 'react';

// The band above the live sites views, with the sidebar toggle in reach.
export function LiveSitesHeader( { children }: { children?: ReactNode } ) {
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
			<HeaderSidebarToggle />
			{ children }
		</header>
	);
}

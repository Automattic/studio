import { SidebarGroupHeader, Skeleton } from '@studio/ds';
import { useMediaQuery, useStoredFlag } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import {
	getStoredResizablePanelWidth,
	getViewportWidth,
	PANEL_SPLIT_MIN_WIDTH,
	SIDEBAR_COLLAPSED_STORAGE_KEY,
	SIDEBAR_PANEL_CONFIG,
	SIDEBAR_PANEL_STORAGE_KEY,
} from '@/data/resizable-panels';
import { SiteListSkeleton } from '@/features/sidebar';
import styles from './startup-screen.module.css';

export function StartupScreen( { message }: { message?: string } ) {
	const width = getStoredResizablePanelWidth(
		SIDEBAR_PANEL_STORAGE_KEY,
		SIDEBAR_PANEL_CONFIG,
		getViewportWidth()
	);
	const [ collapsed ] = useStoredFlag( SIDEBAR_COLLAPSED_STORAGE_KEY, false );
	const fitsSidebar = useMediaQuery( `(min-width: ${ width + PANEL_SPLIT_MIN_WIDTH }px)` );
	return (
		<div
			className={ styles.root }
			role="status"
			aria-label={ message ?? __( 'Loading WordPress Studio…' ) }
		>
			{ fitsSidebar && ! collapsed && (
				<div className={ styles.sidebar } style={ { width } } aria-hidden="true">
					<SidebarGroupHeader>
						<Skeleton className={ styles.sectionLabel } />
					</SidebarGroupHeader>
					<SiteListSkeleton />
				</div>
			) }
			{ message && <p className={ styles.message }>{ message }</p> }
		</div>
	);
}

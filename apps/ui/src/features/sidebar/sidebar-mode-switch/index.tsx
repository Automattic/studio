import { Tabs, TabsList, TabsScopeIndicator, TabsTrigger } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useLiveMode } from '@/data/queries/use-live-sites';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import styles from './style.module.css';
import type { SidebarMode } from '@studio/common/lib/user-settings/preferences';

// Switches the sidebar between the local sites and the remote ones a chat works on directly.
export function SidebarModeSwitch() {
	const { available, live } = useLiveMode();
	const { save } = useSidebarPreferences();
	if ( ! available ) return null;
	return (
		<Tabs
			className={ styles.root }
			value={ live ? 'live' : 'local' }
			onValueChange={ ( sidebarMode: SidebarMode ) => save( { sidebarMode } ) }
		>
			<TabsList variant="scope" aria-label={ __( 'Sites to show' ) } className={ styles.list }>
				<TabsTrigger value="local" className={ styles.trigger }>
					{ __( 'Local' ) }
				</TabsTrigger>
				<TabsTrigger value="live" className={ styles.trigger }>
					{ __( 'Live' ) }
				</TabsTrigger>
				<TabsScopeIndicator />
			</TabsList>
		</Tabs>
	);
}

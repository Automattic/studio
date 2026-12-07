import { __ } from '@wordpress/i18n';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { SettingsGroup, SettingsRow, SettingsToggle } from './rows';

export function SidebarSettings() {
	const { showRecentChats, autoCollapseSites, save } = useSidebarPreferences();
	const recentTitle = __( 'Show recent chats' );
	const collapseTitle = __( 'Keep one site expanded at a time' );

	return (
		<SettingsGroup title={ __( 'Sidebar' ) }>
			<SettingsRow title={ recentTitle }>
				<SettingsToggle
					label={ recentTitle }
					checked={ showRecentChats }
					onChange={ ( next ) => save( { showRecentChats: next } ) }
				/>
			</SettingsRow>
			<SettingsRow title={ collapseTitle }>
				<SettingsToggle
					label={ collapseTitle }
					checked={ autoCollapseSites }
					onChange={ ( next ) => save( { autoCollapseSites: next } ) }
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}

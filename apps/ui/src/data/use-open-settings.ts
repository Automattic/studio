import { useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';
import { setProviderIntent } from '@/data/account-analytics';
import { useConnector } from '@/data/core';
import type { SettingsSectionId } from '@/data/settings-sections';

// Opens the settings dialog over the current screen, focusing the control of
// the setting titled `focus` when given. While it is open, it moves the open
// dialog instead, so the app menu's Settings never stacks a second entry.
export function useOpenSettings() {
	const navigate = useNavigate();
	const router = useRouter();
	const connector = useConnector();
	return useCallback(
		(
			section: SettingsSectionId = 'general',
			siteId?: string,
			focus?: string,
			accountIntent?: { intent: 'build' | 'annotate'; scope?: string }
		) => {
			setProviderIntent(
				connector,
				section === 'ai' || section === 'providers' ? accountIntent : undefined
			);
			const search = router.state.location.search as { settings?: unknown };
			void navigate( {
				to: '.',
				state: true,
				replace: !! search.settings,
				search: ( previous: Record< string, unknown > ) => ( {
					...previous,
					settings: section,
					settingsSite: siteId,
					settingsFocus: focus,
				} ),
			} );
		},
		[ navigate, router, connector ]
	);
}

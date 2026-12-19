import { useNavigate, useRouter } from '@tanstack/react-router';
import { createContext, useCallback } from 'react';
import { setProviderIntent } from '@/data/account-analytics';
import { useConnector } from '@/data/core';
import type { SettingsSectionId } from '@/data/settings-sections';

export const KEYBOARD_SETTINGS_SHORTCUT_KEY = '/';
export const OpenSettingsContext = createContext< ReturnType< typeof useOpenSettings > | null >(
	null
);

type OpenSettingsOptions =
	| { intent: 'build' | 'annotate'; scope?: string }
	| { portRecovery: number | true };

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
			options?: OpenSettingsOptions
		) => {
			setProviderIntent(
				connector,
				options && 'intent' in options && ( section === 'ai' || section === 'providers' )
					? options
					: undefined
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
					settingsPortRecovery:
						options && 'portRecovery' in options ? options.portRecovery : undefined,
				} ),
			} );
		},
		[ navigate, router, connector ]
	);
}

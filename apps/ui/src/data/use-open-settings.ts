import { useNavigate } from '@tanstack/react-router';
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
// the setting titled `focus` when given.
export function useOpenSettings() {
	const navigate = useNavigate();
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
			void navigate( {
				to: '.',
				state: true,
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
		[ navigate, connector ]
	);
}

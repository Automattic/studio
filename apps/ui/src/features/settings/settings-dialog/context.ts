import { createContext, useContext } from 'react';
import type { ProviderId } from '@studio/providers';

export type SiteSettingsSectionId = 'site' | 'development';

// Lets settings forms put actions in the dialog header and report unsaved changes.
export const SettingsDialogContext = createContext< {
	actions: HTMLElement | null;
	setSiteDirty: ( dirty: boolean ) => void;
	setSkillDirty: ( dirty: boolean ) => void;
	settle: () => void;
} >( { actions: null, setSiteDirty: () => {}, setSkillDirty: () => {}, settle: () => {} } );

export function useSettingsDialog() {
	return useContext( SettingsDialogContext );
}

// Set around Studio settings, whose titled rows offer a copy-link button.
export const SettingsLinkContext = createContext( false );

export const ProviderSignInContext = createContext<
	( provider: ProviderId, method: string, onConnected?: () => void ) => void
>( () => {} );

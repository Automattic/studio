import { createContext, useContext, useEffect, useEffectEvent } from 'react';
import type { ProviderId } from '@studio/providers';

export type SiteSettingsSectionId = 'site' | 'development';

// A screen inside a section: the dialog's header shows its title and leads back from it.
export type SettingsSubpage = { title: string; onBack: () => void };

// Lets settings forms use the dialog header and report unsaved changes.
export const SettingsDialogContext = createContext< {
	actions: HTMLElement | null;
	setSubpage: ( subpage: SettingsSubpage | null ) => void;
	setSiteDirty: ( dirty: boolean ) => void;
	setSkillDirty: ( dirty: boolean ) => void;
	settle: () => void;
} >( {
	actions: null,
	setSubpage: () => {},
	setSiteDirty: () => {},
	setSkillDirty: () => {},
	settle: () => {},
} );

export function useSettingsDialog() {
	return useContext( SettingsDialogContext );
}

export function useSettingsSubpage( title: string, onBack: () => void ) {
	const { setSubpage } = useSettingsDialog();
	const back = useEffectEvent( onBack );
	useEffect( () => {
		setSubpage( { title, onBack: () => back() } );
		return () => setSubpage( null );
	}, [ title, setSubpage ] );
}

// Set around Studio settings, whose titled rows offer a copy-link button.
export const SettingsLinkContext = createContext( false );

export const ProviderSignInContext = createContext<
	( provider: ProviderId, method: string, onConnected?: () => void ) => void
>( () => {} );

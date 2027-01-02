import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

type AddSiteEntry = 'welcome' | 'auto_open' | 'start_here' | 'sidebar' | 'other';

declare module '@tanstack/react-router' {
	interface HistoryState {
		addSiteEntry?: AddSiteEntry;
	}
}

export type AddSiteSection = 'create' | 'blank' | 'connect' | 'upload' | 'import';

export function isAddSiteSection( value: unknown ): value is AddSiteSection {
	return (
		value === 'create' ||
		value === 'blank' ||
		value === 'connect' ||
		value === 'upload' ||
		value === 'import'
	);
}

// Opens the Add site dialog over the current screen. `pin` pins the new site.
export function useOpenAddSite() {
	const navigate = useNavigate();
	return useCallback(
		(
			section: AddSiteSection = 'create',
			{
				pin,
				sidebarSection,
				entryPoint = 'other',
			}: {
				pin?: boolean;
				sidebarSection?: string;
				entryPoint?: AddSiteEntry;
			} = {}
		) =>
			void navigate( {
				to: '.',
				state: ( previous ) => ( { ...previous, addSiteEntry: entryPoint } ),
				search: ( previous: Record< string, unknown > ) => ( {
					...previous,
					addSite: section,
					pin: pin || undefined,
					sidebarSection,
				} ),
			} ),
		[ navigate ]
	);
}

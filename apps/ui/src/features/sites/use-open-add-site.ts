import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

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
			{ pin, sidebarSection }: { pin?: boolean; sidebarSection?: string } = {}
		) =>
			void navigate( {
				to: '.',
				state: true,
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

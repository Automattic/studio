import {
	DEFAULT_COLOR_TINT,
	DEFAULT_COLOR_SCHEME,
	INTERFACE_PREFERENCE_DEFAULTS,
} from '@studio/common/lib/user-settings/preferences';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { resetPanelLayout } from '@/data/resizable-panels';
import { useSidebarView } from '@/data/use-sidebar-view';
import { useSaveUserPreferences } from './use-user-preferences';

export function useResetInterface() {
	const { setFilters, setSessionSort } = useSidebarView();
	const { sidebarSectionSort } = useConnector().capabilities;
	const save = useSaveUserPreferences();
	const reset = () => {
		if ( save.isPending ) return;
		save.mutate(
			{
				...INTERFACE_PREFERENCE_DEFAULTS,
				sidebarGroupOrder: [],
				...( sidebarSectionSort && { sidebarSectionChange: { type: 'resetSorts' as const } } ),
			},
			{
				onSuccess: () => {
					resetPanelLayout();
					setFilters( {} );
					setSessionSort( undefined );
					toast.success( __( 'Interface reset.' ) );
				},
				onError: ( error ) =>
					toast.error( __( 'Couldn’t reset interface' ), { description: error.message } ),
			}
		);
	};
	return { reset, isError: save.isError };
}

export function useResetAppearance() {
	const save = useSaveUserPreferences();
	const reset = () => {
		if ( save.isPending ) return;
		save.mutate(
			{ ...DEFAULT_COLOR_TINT, colorScheme: DEFAULT_COLOR_SCHEME },
			{
				onSuccess: () => toast.success( __( 'Appearance reset.' ) ),
				onError: ( error ) =>
					toast.error( __( 'Couldn’t reset appearance' ), { description: error.message } ),
			}
		);
	};
	return { reset, isError: save.isError };
}

import { getDefaultSidebarChatSort } from '@studio/common/lib/user-settings/preferences';
import { useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useCallback } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import {
	USER_PREFERENCES_QUERY_KEY,
	useSaveUserPreferences,
	useUserPreferences,
} from '@/data/queries/use-user-preferences';
import type { UserPreferences, WritableUserPreferences } from '@/data/core';

type SidebarPreferences = Partial<
	Pick<
		WritableUserPreferences,
		| 'sidebarSectionChange'
		| 'sidebarPinToAdd'
		| 'sidebarGroupOrder'
		| 'sidebarLiveSiteSort'
		| 'sidebarLiveSiteOrder'
		| 'sidebarPins'
		| 'sidebarChatOrder'
		| 'sidebarPinnedSort'
		| 'sidebarSiteSort'
		| 'sidebarChatSort'
		| 'sidebarMode'
		| 'showRecentChats'
		| 'autoCollapseSites'
	>
>;

const NO_PINS: string[] = [];
const NO_ORDER: Record< string, string[] > = {};

// Chats the user dragged keep their place; newer ones go on top.
export function orderChats< T extends { id: string } >( chats: T[], order: string[] | undefined ) {
	if ( ! order ) {
		return chats;
	}
	const positions = new Map( order.map( ( id, index ) => [ id, index ] ) );
	return [ ...chats ].sort(
		( a, b ) => ( positions.get( a.id ) ?? -1 ) - ( positions.get( b.id ) ?? -1 )
	);
}

export const sitePinKey = ( siteId: string ) => `site:${ siteId }`;
export const chatPinKey = ( sessionId: string ) => `chat:${ sessionId }`;

// The sidebar's preferences, kept in the config file so both Studio apps share them.
export function useSidebarPreferences( live = false ) {
	const queryClient = useQueryClient();
	const { mutateAsync } = useSaveUserPreferences();
	const preferences = useUserPreferences().data;

	const saveAsync = useCallback(
		( patch: SidebarPreferences, failure: string = __( 'Couldn’t save the sidebar' ) ) => {
			const { sidebarGroupOrder, sidebarSectionChange, ...rest } = patch;
			return mutateAsync(
				live
					? {
							...rest,
							...( sidebarGroupOrder && { sidebarLiveGroupOrder: sidebarGroupOrder } ),
							...( sidebarSectionChange &&
								sidebarSectionChange.type !== 'reorderSite' && {
									sidebarLiveSectionChange: sidebarSectionChange,
								} ),
					  }
					: patch
			).then(
				() => true,
				( error ) => {
					toast.error( failure, { description: errorMessage( error ) } );
					return false;
				}
			);
		},
		[ live, mutateAsync ]
	);
	const save = ( patch: SidebarPreferences, failure?: string ) => {
		void saveAsync( patch, failure );
	};

	return {
		saveAsync,
		moveSitesToSection: ( siteIds: string[], sectionId?: string ) =>
			save( { sidebarSectionChange: { type: 'moveSites', siteIds, sectionId } } ),
		pinSite: ( siteId: string ) => {
			const key = sitePinKey( siteId );
			const pins =
				queryClient.getQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY )?.sidebarPins ??
				[];
			save( { sidebarPinToAdd: key, sidebarPins: [ ...new Set( [ ...pins, key ] ) ] } );
		},
		customSections: live ? preferences?.sidebarLiveSections : preferences?.sidebarSections,
		liveSiteSort:
			preferences?.sidebarLiveSiteSort ??
			( preferences?.sidebarLiveSiteOrder?.length ? 'manual' : 'name' ),
		liveSiteOrder: preferences?.sidebarLiveSiteOrder,
		groupOrder: live ? preferences?.sidebarLiveGroupOrder : preferences?.sidebarGroupOrder,
		pins: preferences?.sidebarPins ?? NO_PINS,
		chatOrder: preferences?.sidebarChatOrder ?? NO_ORDER,
		pinnedSort: preferences?.sidebarPinnedSort ?? 'type',
		siteSort: preferences?.sidebarSiteSort ?? 'manual',
		chatSort:
			preferences?.sidebarChatSort ??
			getDefaultSidebarChatSort( preferences?.sidebarChatOrder ?? NO_ORDER ),
		showRecentChats: preferences?.showRecentChats !== false,
		autoCollapseSites: preferences?.autoCollapseSites !== false,
		save,
	};
}

export function useSidebarPins() {
	const { pins, save } = useSidebarPreferences();
	const setPins = ( sidebarPins: string[] ) => save( { sidebarPins } );

	return {
		pins,
		setPins,
		isPinned: ( key: string ) => pins.includes( key ),
		// New pins go to the bottom of the group.
		togglePin: ( key: string ) =>
			setPins( pins.includes( key ) ? pins.filter( ( pin ) => pin !== key ) : [ ...pins, key ] ),
	};
}

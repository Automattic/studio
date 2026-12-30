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
		| 'sidebarPins'
		| 'sidebarSiteNameChange'
		| 'sidebarChatOrder'
		| 'sidebarPinnedSort'
		| 'sidebarSiteSort'
		| 'sidebarChatSort'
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
export function useSidebarPreferences() {
	const { mutateAsync } = useSaveUserPreferences();
	const preferences = useUserPreferences().data;

	const saveAsync = useCallback(
		( patch: SidebarPreferences, failure: string = __( 'Couldn’t save the sidebar' ) ) => {
			return mutateAsync( patch ).then(
				() => true,
				( error ) => {
					toast.error( failure, { description: errorMessage( error ) } );
					return false;
				}
			);
		},
		[ mutateAsync ]
	);
	const save = ( patch: SidebarPreferences, failure?: string ) => {
		void saveAsync( patch, failure );
	};

	return {
		saveForForm: ( patch: SidebarPreferences ) => mutateAsync( patch ),
		saveAsync,
		moveSitesToSection: ( siteIds: string[], sectionId?: string ) =>
			save( { sidebarSectionChange: { type: 'moveSites', siteIds, sectionId } } ),
		pinSite: ( siteId: string ) => save( { sidebarPinToAdd: sitePinKey( siteId ) } ),
		customSections: preferences?.sidebarSections,
		groupOrder: preferences?.sidebarGroupOrder,
		siteNames: preferences?.sidebarSiteNames,
		siteOrder: preferences?.sidebarSiteOrder,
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

export function useForgetSidebarChats() {
	const client = useQueryClient();
	const { save } = useSidebarPreferences();
	return ( siteId: string, ids: Set< string > ) => {
		const current = client.getQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY );
		const pins = current?.sidebarPins ?? [];
		const order = current?.sidebarChatOrder?.[ siteId ] ?? [];
		const removedPins = new Set( [ ...ids ].map( chatPinKey ) );
		const sidebarPins = pins.filter( ( pin ) => ! removedPins.has( pin ) );
		const remaining = order.filter( ( id ) => ! ids.has( id ) );
		const patch: SidebarPreferences = {};
		if ( sidebarPins.length !== pins.length ) patch.sidebarPins = sidebarPins;
		if ( remaining.length !== order.length ) {
			patch.sidebarChatOrder = { ...current?.sidebarChatOrder, [ siteId ]: remaining };
		}
		if ( Object.keys( patch ).length ) save( patch );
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

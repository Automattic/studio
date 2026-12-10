import { createContext, useContext, useMemo, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { SidebarSiteSort } from '@studio/common/lib/user-settings/preferences';

export type SiteFilter = 'all' | 'local' | 'live';
export type SiteFilters = Partial< Record< string, SiteFilter > >;

type SidebarView = {
	filters: SiteFilters;
	setFilters: Dispatch< SetStateAction< SiteFilters > >;
	sessionSort: SidebarSiteSort | undefined;
	setSessionSort: Dispatch< SetStateAction< SidebarSiteSort | undefined > >;
};

const SidebarViewContext = createContext< SidebarView | null >( null );

export function SidebarViewProvider( { children }: { children: ReactNode } ) {
	const [ filters, setFilters ] = useState< SiteFilters >( {} );
	const [ sessionSort, setSessionSort ] = useState< SidebarSiteSort >();
	const value = useMemo(
		() => ( { filters, setFilters, sessionSort, setSessionSort } ),
		[ filters, sessionSort ]
	);
	return <SidebarViewContext.Provider value={ value }>{ children }</SidebarViewContext.Provider>;
}

export function useSidebarView() {
	const view = useContext( SidebarViewContext );
	if ( ! view ) throw new Error( 'The sidebar view provider is missing.' );
	return view;
}

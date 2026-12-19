import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createStoredValue } from '@/lib/stored-map';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { SidebarSiteSort } from '@studio/common/lib/user-settings/preferences';

export type SiteFilter = 'all' | 'local' | 'live' | 'preview';
export type SiteFilters = Partial< Record< string, SiteFilter > >;

type SidebarView = {
	filters: SiteFilters;
	setFilters: Dispatch< SetStateAction< SiteFilters > >;
	sessionSort: SidebarSiteSort | undefined;
	setSessionSort: Dispatch< SetStateAction< SidebarSiteSort | undefined > >;
};

const SidebarViewContext = createContext< SidebarView | null >( null );
const storedFilters = createStoredValue< SiteFilters >( 'studio-ui-site-filters' );

export function SidebarViewProvider( { children }: { children: ReactNode } ) {
	const [ filters, setFilters ] = useState< SiteFilters >( () =>
		Object.fromEntries(
			Object.entries( storedFilters.get() ?? {} ).filter(
				( [ , filter ] ) => filter === 'local' || filter === 'live' || filter === 'preview'
			)
		)
	);
	const [ sessionSort, setSessionSort ] = useState< SidebarSiteSort >();
	useEffect( () => {
		if ( Object.keys( filters ).length ) storedFilters.set( filters );
		else storedFilters.delete();
	}, [ filters ] );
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

import { createRoute, Navigate, redirect, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { rememberKnowledgeScreen } from '@/data/last-visited';
import { isLiveSiteId, useLiveSites } from '@/data/queries/use-live-sites';
import { userPreferencesQuery, useUserPreferences } from '@/data/queries/use-user-preferences';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { KnowledgeScreen } from '@/features/knowledge';
import { dashboardLayoutRoute } from '../layout-dashboard';
import type { RootSearch } from '../layout-root';

type KnowledgeSearch = { site?: string; page?: number };

function KnowledgeWorkspace( { search }: { search: RootSearch & KnowledgeSearch } ) {
	const { site, page } = search;
	const navigate = useNavigate();
	const { data: sites } = useLiveSites( site ? undefined : [] );
	const liveSite = sites.find( ( item ) => item.id === site );
	const source = site
		? { id: site, name: liveSite ? getRemoteSiteName( liveSite ) : site }
		: undefined;
	useEffect( () => rememberKnowledgeScreen( { site, page } ), [ site, page ] );
	return (
		<KnowledgeScreen
			key={ site ?? 'local' }
			source={ source }
			canChange={ ! site }
			page={ page }
			openPage={ ( next, replace ) => {
				void navigate( { to: '/workspace/knowledge', search: { ...search, page: next }, replace } );
			} }
		/>
	);
}

export const knowledgeRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/workspace/knowledge',
	validateSearch: ( search: Record< string, unknown > ): KnowledgeSearch => ( {
		site: typeof search.site === 'string' && isLiveSiteId( search.site ) ? search.site : undefined,
		page:
			typeof search.page === 'number' && Number.isSafeInteger( search.page ) && search.page > 0
				? search.page
				: undefined,
	} ),
	beforeLoad: async ( { context: { queryClient, connector }, search } ) => {
		const preferences = await queryClient
			.ensureQueryData( userPreferencesQuery( connector ) )
			.catch( () => undefined );
		if (
			! preferences?.multiplayer ||
			( ! search.site && connector.capabilities.localMachine === false )
		)
			throw redirect( { to: '/leave', search: true, replace: true } );
	},
	component: function KnowledgeRoute() {
		const { data } = useUserPreferences();
		const search = knowledgeRoute.useSearch();
		return data?.multiplayer ? (
			<KnowledgeWorkspace search={ search } />
		) : (
			<Navigate to="/leave" search replace />
		);
	},
} );

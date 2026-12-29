import { createRoute, Navigate, redirect, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { rememberKnowledgeScreen } from '@/data/last-visited';
import { userPreferencesQuery, useUserPreferences } from '@/data/queries/use-user-preferences';
import { KnowledgeScreen } from '@/features/knowledge';
import { dashboardLayoutRoute } from '../layout-dashboard';
import type { RootSearch } from '../layout-root';

function KnowledgeWorkspace( { search }: { search: RootSearch & { page?: number } } ) {
	const { page } = search;
	const navigate = useNavigate();
	useEffect( () => rememberKnowledgeScreen( page ), [ page ] );
	return (
		<KnowledgeScreen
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
	validateSearch: ( search: Record< string, unknown > ): { page?: number } => ( {
		page:
			typeof search.page === 'number' && Number.isSafeInteger( search.page ) && search.page > 0
				? search.page
				: undefined,
	} ),
	beforeLoad: async ( { context: { queryClient, connector } } ) => {
		const preferences = await queryClient
			.ensureQueryData( userPreferencesQuery( connector ) )
			.catch( () => undefined );
		if ( ! preferences?.multiplayer || connector.capabilities.localMachine === false )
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

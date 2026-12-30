import { createRoute, Navigate, redirect } from '@tanstack/react-router';
import { useEffect } from 'react';
import { rememberSitesScreen } from '@/data/last-visited';
import { userPreferencesQuery, useUserPreferences } from '@/data/queries/use-user-preferences';
import { SitesScreen } from '@/features/sidebar';
import { dashboardLayoutRoute } from '../layout-dashboard';

function SitesWorkspace() {
	useEffect( rememberSitesScreen, [] );
	return <SitesScreen />;
}

export const sitesRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/workspace/sites',
	beforeLoad: async ( { context: { queryClient, connector } } ) => {
		const preferences = await queryClient
			.ensureQueryData( userPreferencesQuery( connector ) )
			.catch( () => undefined );
		if ( ! preferences?.multiplayer )
			throw redirect( { to: '/leave', search: true, replace: true } );
	},
	component: function SitesRoute() {
		const { data } = useUserPreferences();
		return data?.multiplayer ? <SitesWorkspace /> : <Navigate to="/leave" search replace />;
	},
} );

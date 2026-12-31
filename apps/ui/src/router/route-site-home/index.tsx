import { createRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { fetchLiveSite, isLiveSiteId, useSiteExists } from '@/data/queries/use-live-sites';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { dashboardLayoutRoute } from '../layout-dashboard';
import type { RouterContext } from '../layout-root';
import type { SiteDetails } from '@/data/core';

// Leaves a site page whose site went away.
function useLeaveDeletedSite( siteId: string ) {
	const navigate = useNavigate();
	const siteExists = useSiteExists( siteId ) ?? true;
	useEffect( () => {
		if ( ! siteExists ) {
			void navigate( { to: '/leave', search: true } );
		}
	}, [ siteExists, navigate ] );
}

export async function assertSiteExists( siteId: string, context: RouterContext ) {
	if ( isLiveSiteId( siteId ) ) {
		const site = await fetchLiveSite( context.queryClient, context.connector, siteId );
		if ( ! site ) throw redirect( { to: '/' } );
		return site;
	}
	const cachedSites = context.queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY );
	const sites = cachedSites?.some( ( site ) => site.id === siteId )
		? cachedSites
		: ( await context.queryClient.fetchQuery( {
				queryKey: SITES_QUERY_KEY,
				queryFn: () => context.connector.getSites(),
		  } ) ) ?? [];
	if ( ! sites.some( ( site: SiteDetails ) => site.id === siteId ) ) {
		throw redirect( { to: '/' } );
	}
}

// The site without chat: its preview fills the workspace (see the dashboard
// layout). Home for people who use Studio without Studio Code.
function SiteHome() {
	useLeaveDeletedSite( siteHomeRoute.useParams().siteId );
	return null;
}

export const siteHomeRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites/$siteId',
	beforeLoad: ( { params, context } ) => assertSiteExists( params.siteId, context ),
	// Keeps the workspace shell, its sidebar loading, while sites load.
	pendingComponent: () => null,
	pendingMs: 0,
	pendingMinMs: 0,
	component: SiteHome,
} );

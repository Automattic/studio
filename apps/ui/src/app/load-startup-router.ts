import { readLastVisited } from '@/data/last-visited';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { consumeSiteSetupLink } from '@/features/sites';
import { createAppRouter } from '@/router/router';
import type { Connector, SiteDetails } from '@/data/core';
import type { RouterContext } from '@/router/layout-root';
import type { QueryClient } from '@tanstack/react-query';
import type { RouterHistory } from '@tanstack/react-router';

export async function loadStartupRouter(
	connector: Connector,
	queryClient: QueryClient,
	history?: RouterHistory
) {
	if ( ! history && window.location.protocol !== 'file:' ) consumeSiteSetupLink();
	const context: RouterContext = { connector, queryClient };
	const router = createAppRouter( context, history );
	const lastSiteId = readLastVisited().siteId;
	const cachedSites = queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY );
	const resumeFromCache =
		connector.capabilities.localMachine &&
		router.history.location.pathname === '/' &&
		lastSiteId &&
		! isLiveSiteId( lastSiteId ) &&
		cachedSites &&
		cachedSites.some( ( site ) => site.id === lastSiteId && ! site.running );

	// A running preview needs its current server address. For a stopped site,
	// the workspace can open while its mounted site query refreshes the list.
	const sites = resumeFromCache
		? Promise.resolve( cachedSites )
		: queryClient.fetchQuery( {
				queryKey: SITES_QUERY_KEY,
				queryFn: () => connector.getSites(),
		  } );
	const sessions = queryClient.fetchQuery( {
		queryKey: SESSIONS_QUERY_KEY,
		queryFn: () => connector.getSessions(),
	} );
	context.startupLists = { sites, sessions };
	await Promise.allSettled( [ sites, sessions, router.load() ] );
	delete context.startupLists;
	return router;
}

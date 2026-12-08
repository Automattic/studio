import { createRouter, type RouterHistory } from '@tanstack/react-router';
import { createPackagedRouterHistory } from '@/app/router-history';
import { dashboardLayoutRoute } from './layout-dashboard';
import { rootRoute } from './layout-root';
import { indexRoute } from './route-index';
import { liveSiteRoute, liveSitesRoute } from './route-live-sites';
import { newSessionRoute } from './route-new-session';
import { noSitesRoute } from './route-no-sites';
import { sessionDetailRoute } from './route-session-detail';
import { siteHomeRoute } from './route-site-home';
import type { RouterContext } from './layout-root';

const routeTree = rootRoute.addChildren( [
	indexRoute,
	dashboardLayoutRoute.addChildren( [
		liveSitesRoute,
		liveSiteRoute,
		newSessionRoute,
		noSitesRoute,
		sessionDetailRoute,
		siteHomeRoute,
	] ),
] );

export function createAppRouter( context: RouterContext, history?: RouterHistory ) {
	return createRouter( {
		routeTree,
		context,
		defaultPreload: 'intent',
		history: history ?? createPackagedRouterHistory(),
	} );
}

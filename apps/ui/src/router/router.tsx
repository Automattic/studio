import { createRouter, type RouterHistory } from '@tanstack/react-router';
import { createPackagedRouterHistory } from '@/app/router-history';
import { dashboardLayoutRoute } from './layout-dashboard';
import { rootRoute } from './layout-root';
import { indexRoute, leaveRoute } from './route-index';
import { newSessionRoute } from './route-new-session';
import { noSitesRoute } from './route-no-sites';
import { sessionDetailRoute } from './route-session-detail';
import { siteConversationRoute } from './route-site-conversation';
import { knowledgeRoute } from './route-knowledge';
import { sitesRoute } from './route-sites';
import { siteHomeRoute } from './route-site-home';
import type { RouterContext } from './layout-root';

const routeTree = rootRoute.addChildren( [
	indexRoute,
	dashboardLayoutRoute.addChildren( [
		leaveRoute,
		newSessionRoute,
		noSitesRoute,
		sitesRoute,
		knowledgeRoute,
		sessionDetailRoute,
		siteConversationRoute,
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

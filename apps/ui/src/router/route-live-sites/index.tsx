import { createRoute } from '@tanstack/react-router';
import { LiveSitesPage, LiveSiteWorkspace } from '@/features/live-sites';
import { dashboardLayoutRoute } from '../layout-dashboard';

// Experimental: WordPress.com sites worked on live through their own agent.
export const liveSitesRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/live-sites',
	component: LiveSitesPage,
} );

function LiveSite() {
	const { blogId } = liveSiteRoute.useParams();
	return <LiveSiteWorkspace blogId={ Number( blogId ) } />;
}

export const liveSiteRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/live-sites/$blogId',
	component: LiveSite,
} );

import { createRoute } from '@tanstack/react-router';
import { LiveSiteWorkspace } from '@/features/live-sites';
import { dashboardLayoutRoute } from '../layout-dashboard';

function LiveSite() {
	const { blogId } = liveSiteRoute.useParams();
	return <LiveSiteWorkspace blogId={ Number( blogId ) } />;
}

// Experimental: a WordPress.com site worked on live through its own agent.
export const liveSiteRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/live-sites/$blogId',
	component: LiveSite,
} );

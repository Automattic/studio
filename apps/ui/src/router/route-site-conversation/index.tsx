import { createRoute } from '@tanstack/react-router';
import { SiteConversationView } from '@/features/chats';
import { HeaderSidebarToggle } from '@/features/sidebar';
import { dashboardLayoutRoute } from '../layout-dashboard';
import { assertSiteExists } from '../route-site-home';

function SiteConversationDetail() {
	const { siteId, conversationId } = siteConversationRoute.useParams();
	return (
		<SiteConversationView
			siteId={ siteId }
			conversationId={ conversationId }
			headerStart={ <HeaderSidebarToggle /> }
		/>
	);
}

// A conversation a live site's agent recorded on the site, read-only.
export const siteConversationRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites/$siteId/conversations/$conversationId',
	beforeLoad: ( { params, context } ) => assertSiteExists( params.siteId, context ),
	component: SiteConversationDetail,
} );

import { createRoute, Navigate } from '@tanstack/react-router';
import { SiteConversationView } from '@/features/chats';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { HeaderSidebarToggle } from '@/features/sidebar';
import { dashboardLayoutRoute } from '../layout-dashboard';
import { assertSiteExists } from '../route-site-home';

function SiteConversationDetail() {
	const { siteId, conversationId } = siteConversationRoute.useParams();
	const { data: preferences } = useUserPreferences();
	// These conversations are only in multiplayer mode, which can be turned off while one is open.
	if ( preferences && ! preferences.multiplayer ) {
		return <Navigate to="/sites/$siteId/new" params={ { siteId } } replace />;
	}
	return (
		<SiteConversationView
			key={ `${ siteId }/${ conversationId }` }
			siteId={ siteId }
			conversationId={ conversationId }
			headerStart={ <HeaderSidebarToggle /> }
		/>
	);
}

export const siteConversationRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites/$siteId/conversations/$conversationId',
	beforeLoad: ( { params, context } ) => assertSiteExists( params.siteId, context ),
	component: SiteConversationDetail,
} );

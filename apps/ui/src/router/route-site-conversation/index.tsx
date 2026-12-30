import { createRoute, Navigate } from '@tanstack/react-router';
import { useContext } from 'react';
import { SiteConversationView } from '@/features/chats';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { HeaderSidebarToggle } from '@/features/sidebar';
import { ConversationHeaderContext, dashboardLayoutRoute } from '../layout-dashboard';

function SiteConversationDetail() {
	const { siteId, conversationId } = siteConversationRoute.useParams();
	const { data: preferences } = useUserPreferences();
	const { breadcrumb, end, chatHidden } = useContext( ConversationHeaderContext );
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
			hideHeader={ !! preferences?.multiplayer }
			headerBreadcrumbTarget={ breadcrumb }
			headerEndTarget={ end }
			paused={ chatHidden }
		/>
	);
}

export const siteConversationRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites/$siteId/conversations/$conversationId',
	component: SiteConversationDetail,
} );

import { createRoute, redirect } from '@tanstack/react-router';
import { canStartSiteChat } from '@/data/use-open-site';
import { dashboardLayoutRoute } from '../layout-dashboard';
import { assertSiteExists } from '../route-site-home';

export const newSessionRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites/$siteId/new',
	beforeLoad: async ( { params, context } ) => {
		const site = await assertSiteExists( params.siteId, context );
		if ( site && ! canStartSiteChat( site ) ) {
			throw redirect( { to: '/sites/$siteId', params } );
		}
	},
	component: () => null,
} );

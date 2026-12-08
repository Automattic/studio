import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { sortSites } from '@studio/common/lib/sort-sites';
import { createRoute, redirect } from '@tanstack/react-router';
import { StartupScreen } from '@/app/startup-screen';
import { fetchLiveSite, isLiveSiteId } from '@/data/queries/use-live-sites';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import { readLastVisited, resumeChat } from '@/features/sidebar';
import { rootRoute, type RouterContext } from '../layout-root';

async function findLastLiveSite( { queryClient, connector }: RouterContext, siteId: string ) {
	const preferences = await queryClient
		.fetchQuery( {
			queryKey: USER_PREFERENCES_QUERY_KEY,
			queryFn: () => connector.getUserPreferences(),
		} )
		.catch( () => null );
	return preferences?.sidebarMode === 'live'
		? fetchLiveSite( queryClient, connector, siteId )
		: undefined;
}

export const indexRoute = createRoute( {
	getParentRoute: () => rootRoute,
	path: '/',
	// Keep the opening screen until the initial destination is known.
	pendingComponent: StartupScreen,
	pendingMs: 0,
	pendingMinMs: 0,
	// Redirects carry the root search along, so Settings or Add site opened from
	// the shell isn't closed by them.
	beforeLoad: async ( { context, search } ) => {
		const lastVisited = readLastVisited();
		// Live mode returns to the live site last visited.
		const liveSite = isLiveSiteId( lastVisited.siteId )
			? await findLastLiveSite( context, lastVisited.siteId! )
			: undefined;

		const sites = liveSite
			? [ liveSite ]
			: await context.queryClient
					.fetchQuery( {
						queryKey: SITES_QUERY_KEY,
						queryFn: () => context.connector.getSites(),
					} )
					.catch( () => null );
		// The empty workspace welcomes a first launch, or offers to load the sites again.
		if ( ! sites?.length ) {
			throw redirect( { to: '/sites', search } );
		}

		// Return the user to their last visited site (recorded by the dashboard
		// layout), validating against live data so a stale id from a deleted
		// site falls through to the sidebar's top site — not the raw fetch
		// order. `sortSites` sorts in place, so sort a copy.
		const targetSite =
			( lastVisited.siteId && sites.find( ( site ) => site.id === lastVisited.siteId ) ) ||
			sortSites( [ ...sites ] )[ 0 ];

		const sessions = await context.queryClient.fetchQuery( {
			queryKey: SESSIONS_QUERY_KEY,
			queryFn: () => context.connector.getSessions(),
		} );

		// Sessions arrive sorted newest-first, so without a chat to return to
		// the site opens its most recently updated active one.
		const topSession = resumeChat(
			targetSite.id,
			sessions.filter(
				( session ) =>
					!! session.firstPrompt &&
					! session.archived &&
					aiSessionBelongsToSite( session, targetSite )
			)
		);
		if ( topSession ) {
			throw redirect( {
				to: '/sessions/$sessionId',
				params: { sessionId: topSession.id },
				search,
			} );
		}

		// No conversations yet: open the site with its unsent draft.
		throw redirect( { to: '/sites/$siteId/new', params: { siteId: targetSite.id }, search } );
	},
} );

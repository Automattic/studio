import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { sortSites } from '@studio/common/lib/sort-sites';
import { createRoute, redirect } from '@tanstack/react-router';
import { StartupScreen } from '@/app/startup-screen';
import {
	fetchLiveSite,
	fetchWorkspaceLiveSites,
	isLiveSiteId,
} from '@/data/queries/use-live-sites';
import { hasDefaultChannel } from '@/data/queries/use-organization-channels';
import { primeSessionQueryData, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { userPreferencesQuery } from '@/data/queries/use-user-preferences';
import { readLastVisited, resumeChat } from '@/features/sidebar';
import { DashboardLayout, dashboardLayoutRoute } from '../layout-dashboard';
import { NoSites } from '../route-no-sites';
import { rootRoute, type RootSearch, type RouterContext } from '../layout-root';

export const indexRoute = createRoute( {
	getParentRoute: () => rootRoute,
	component: () => (
		<DashboardLayout>
			<NoSites />
		</DashboardLayout>
	),
	path: '/',
	// Keep the opening screen until the initial destination is known.
	pendingComponent: StartupScreen,
	pendingMs: 0,
	pendingMinMs: 0,
	// Redirects carry the root search along, so Settings or Add site opened from
	// the shell isn't closed by them.
	beforeLoad: ( { context, search } ) => {
		const hosted = context.connector.capabilities.localMachine === false;
		if ( hosted && ( 'prompt' in search || 'resume' in search ) ) return;
		return openLastVisited( { context, search, stayWhenEmpty: hosted } );
	},
} );

// Where the app opens: the last visited site or chat, else the first site, else the empty workspace.
async function openLastVisited( {
	context,
	search,
	stayWhenEmpty,
}: {
	context: RouterContext;
	search: RootSearch;
	stayWhenEmpty?: boolean;
} ): Promise< void > {
	const lastVisited = readLastVisited();
	const { queryClient, connector } = context;
	const multiplayer = (
		await queryClient.ensureQueryData( userPreferencesQuery( connector ) ).catch( () => undefined )
	)?.multiplayer;
	if (
		lastVisited.knowledgeScreen &&
		multiplayer &&
		( lastVisited.knowledgeScreen.site || connector.capabilities.localMachine !== false )
	) {
		throw redirect( {
			to: '/workspace/knowledge',
			search: { ...search, ...lastVisited.knowledgeScreen },
		} );
	}
	if ( lastVisited.sitesScreen && multiplayer ) {
		throw redirect( { to: '/workspace/sites', search } );
	}
	const liveSite =
		lastVisited.siteId && isLiveSiteId( lastVisited.siteId )
			? await fetchLiveSite( queryClient, connector, lastVisited.siteId )
			: undefined;

	const localSites = liveSite
		? []
		: await (
				context.startupLists?.sites ??
				context.queryClient.fetchQuery( {
					queryKey: SITES_QUERY_KEY,
					queryFn: () => context.connector.getSites(),
				} )
		  ).catch( () => null );
	const sites = liveSite
		? [ liveSite ]
		: localSites?.length
		? localSites
		: await fetchWorkspaceLiveSites( queryClient, connector ).catch( () => [] );
	const openGeneral = async ( site?: ( typeof sites )[ number ] ) => {
		const summary = await connector.createSession(
			site?.liveRemote ? undefined : site?.id,
			site?.liveRemote ? { id: site.id, name: site.name, url: site.url ?? '' } : undefined,
			undefined,
			true
		);
		primeSessionQueryData( queryClient, summary );
		throw redirect( { to: '/sessions/$sessionId', params: { sessionId: summary.id }, search } );
	};
	// The empty workspace welcomes a first launch, or offers to load the sites again.
	if ( ! sites.length ) {
		if ( stayWhenEmpty ) return;
		throw redirect( { to: '/sites', search } );
	}

	// Return the user to their last visited site (recorded by the dashboard
	// layout), falling back to sidebar order. `sortSites` sorts in place.
	const targetSite =
		( lastVisited.siteId && sites.find( ( site ) => site.id === lastVisited.siteId ) ) ||
		sortSites( [ ...sites ] )[ 0 ];

	const sessions = await ( context.startupLists?.sessions ??
		context.queryClient.fetchQuery( {
			queryKey: SESSIONS_QUERY_KEY,
			queryFn: () => context.connector.getSessions(),
		} ) );

	if ( multiplayer ) {
		const remembered = sessions.find(
			( chat ) =>
				chat.id === lastVisited.chats?.[ targetSite.id ] &&
				! chat.archived &&
				aiSessionBelongsToSite( chat, targetSite )
		);
		if ( remembered )
			throw redirect( {
				to: '/sessions/$sessionId',
				params: { sessionId: remembered.id },
				search,
			} );
		if ( connector.capabilities.localMachine && hasDefaultChannel( targetSite ) )
			return openGeneral( targetSite );
		if ( targetSite.liveRemote )
			throw redirect( { to: '/sites/$siteId', params: { siteId: targetSite.id }, search } );
	}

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
}

// Leaves a site or chat that went away. Under the workspace layout, so the workspace stays
// while the next one is found.
export const leaveRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/leave',
	beforeLoad: openLastVisited,
} );

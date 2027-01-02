import {
	formatRemoteSite,
	getProvider,
	getProviderSites,
	parseRemoteSite,
	SITES_PROVIDER_IDS,
	type SitesProviderId,
} from '@studio/providers';
import { wpcomSiteDashboard } from '@studio/providers/wpcom';
import { useQueries, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useConnector } from '@/data/core';
import { AUTH_USER_QUERY_KEY } from '@/data/queries/use-auth-user';
import { AI_SETTINGS_QUERY_KEY } from '@/data/queries/use-ai-settings';
import {
	accountSitesQuery,
	accountSitesQueryKey,
	connectedHostingProviders,
	useConnectedHostingProviders,
} from '@/data/queries/use-remote-sites';
import { useSites } from '@/data/queries/use-sites';
import type { AccountSite } from '@studio/common/lib/remote-sites';
import type { Connector, SiteDetails } from '@/data/core';

export function getLiveSiteDomain( site: Pick< SiteDetails, 'url' > ) {
	return site.url && URL.canParse( site.url ) ? new URL( site.url ).hostname : '';
}

// The providers whose sites the agent works on directly, which live mode lists.
const LIVE_PROVIDER_IDS = SITES_PROVIDER_IDS.filter( ( id ) => !! getProviderSites( id ).live );

// A remote site in live mode stands in for a local site: its id is `<provider>:<id>`, which no
// local site's UUID looks like, and it is always running, at its own address.
export function isLiveSiteId( id: string | undefined ): boolean {
	return !! id?.includes( ':' );
}

function toLiveSites( provider: SitesProviderId, sites: AccountSite[] | undefined ): SiteDetails[] {
	const { live, liveIssue, agentsOnly } = getProviderSites( provider );
	return ( sites ?? [] )
		.filter( ( site ) => site.inSidebar !== false && live?.( site ) )
		.map( ( site ) => ( {
			id: formatRemoteSite( provider, site.id ),
			name: site.name,
			liveIssue: liveIssue?.( site ),
			liveRemote: { provider, site },
			liveCreatedAt: 'createdAt' in site ? site.createdAt : undefined,
			wpcomDashboardUrl:
				provider === 'wpcom' && 'isPressable' in site ? wpcomSiteDashboard( site )?.url : undefined,
			liveVisibility:
				'visibility' in site &&
				( site.visibility === 'public' ||
					site.visibility === 'coming-soon' ||
					site.visibility === 'private' )
					? site.visibility
					: undefined,
			agents: site.agents,
			hasChannels: site.hasChannels,
			agentsOnly: agentsOnly?.( site ),
			url: site.url,
			path: '',
			port: 0,
			running: true,
			phpVersion: '',
		} ) );
}

const liveProviders = LIVE_PROVIDER_IDS.map( ( provider ) => ( {
	provider,
	select: ( data: AccountSite[] ) => toLiveSites( provider, data ),
} ) );

function combineLiveSites( results: UseQueryResult< SiteDetails[] >[] ) {
	return {
		data: results.flatMap( ( result ) => result.data ?? [] ),
		isPending: results.some( ( result ) => result.isLoading ),
		isError: results.some( ( result ) => result.isError ),
		retryFailed: () =>
			Promise.all(
				results.filter( ( result ) => result.isError ).map( ( result ) => result.refetch() )
			),
	};
}

export function useLiveSites( providers: SitesProviderId[] = LIVE_PROVIDER_IDS ) {
	const connector = useConnector();
	const { connected, isPending } = useConnectedHostingProviders( providers );
	const sites = useQueries( {
		queries: liveProviders
			.filter( ( { provider } ) => connected.includes( provider ) )
			.map( ( { provider, select } ) => ( {
				...accountSitesQuery( connector, provider ),
				// The empty sidebar remounts readers when loading ends. Retrying on
				// each mount would restart loading before the user can choose Retry.
				retryOnMount: false,
				select,
			} ) ),
		combine: combineLiveSites,
	} );
	return {
		...sites,
		isPending: isPending || sites.isPending,
		signedIn: isPending ? undefined : connected.length > 0,
	};
}

export async function fetchWorkspaceLiveSites( queryClient: QueryClient, connector: Connector ) {
	const [ user, settings ] = await Promise.all( [
		queryClient
			.fetchQuery( {
				queryKey: AUTH_USER_QUERY_KEY,
				queryFn: () => connector.getAuthUser(),
			} )
			.catch( () => null ),
		queryClient
			.fetchQuery( {
				queryKey: AI_SETTINGS_QUERY_KEY,
				queryFn: () => connector.getAiSettings(),
				meta: { persist: false },
			} )
			.catch( () => undefined ),
	] );
	const connected = connectedHostingProviders( LIVE_PROVIDER_IDS, !! user, settings );
	const lists = await Promise.all(
		connected.map( async ( provider ) => {
			const sites = await queryClient
				.fetchQuery( accountSitesQuery( connector, provider ) )
				.catch( () => undefined );
			return toLiveSites( provider, sites );
		} )
	);
	return lists.flat();
}

// The account list still contains the site after removal. SSH lists only saved sites.
export async function updateSidebarSite(
	queryClient: QueryClient,
	provider: SitesProviderId,
	id: string | number,
	inSidebar: boolean
) {
	const queryKey = accountSitesQueryKey( provider );
	if ( ! getProvider( provider ).account ) {
		await queryClient.invalidateQueries( { queryKey } );
		return;
	}
	await queryClient.cancelQueries( { queryKey } );
	queryClient.setQueryData< AccountSite[] >(
		queryKey,
		( sites ) => sites?.map( ( site ) => ( site.id === id ? { ...site, inSidebar } : site ) )
	);
}

// The live site with that id, read through the account's cached sites.
export async function fetchLiveSite(
	queryClient: QueryClient,
	connector: Connector,
	id: string
): Promise< SiteDetails | undefined > {
	const { provider } = parseRemoteSite( id );
	if ( ! LIVE_PROVIDER_IDS.includes( provider ) ) return undefined;
	const sites = await queryClient
		.fetchQuery( accountSitesQuery( connector, provider ) )
		.catch( () => undefined );
	return toLiveSites( provider, sites ).find( ( site ) => site.id === id );
}

// The local sites, and the live ones, for finding the site a route or a chat works on.
export function useWorkspaceSiteLists() {
	return { local: useSites(), live: useLiveSites() };
}

export function useWorkspaceSites(): SiteDetails[] | undefined {
	const {
		local: { data: local },
		live: { data: live },
	} = useWorkspaceSiteLists();
	return useMemo(
		() => ( local || live?.length ? [ ...( local ?? [] ), ...( live ?? [] ) ] : undefined ),
		[ local, live ]
	);
}

// Whether the site exists, once the list that holds it loaded: a live site's account sites load
// apart from the local sites.
export function useSiteExists( siteId: string | undefined ): boolean | undefined {
	const { data: local } = useSites();
	const remote = isLiveSiteId( siteId );
	const live = useLiveSites( remote ? [ parseRemoteSite( siteId ).provider ] : [] );
	if ( ! remote ) return local?.some( ( site ) => site.id === siteId );
	if ( live.data.some( ( site ) => site.id === siteId ) ) return true;
	return live.isPending || live.isError ? undefined : false;
}

/** The live sites that have bots of their own. */
export function useLiveBotSites(): SiteDetails[] {
	return (
		useWorkspaceSites()?.filter( ( { id, agents } ) => isLiveSiteId( id ) && agents?.length ) ?? []
	);
}

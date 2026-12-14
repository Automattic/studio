import {
	formatRemoteSite,
	getProvider,
	getProviderSites,
	parseRemoteSite,
	SITES_PROVIDER_IDS,
	type ProviderSites,
	type SitesProviderId,
} from '@studio/providers';
import { wpcomSiteDashboard } from '@studio/providers/wpcom';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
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
import { LIVE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import type { Connector, SiteDetails } from '@/data/core';

export function getLiveSiteDomain( site: Pick< SiteDetails, 'url' > ) {
	return site.url && URL.canParse( site.url ) ? new URL( site.url ).hostname : '';
}

// The providers whose sites the agent works on directly, which live mode lists.
const LIVE_PROVIDER_IDS = SITES_PROVIDER_IDS.filter( ( id ) => !! getProviderSites( id ).live );

const NO_SITES: SiteDetails[] = [];

// A remote site in live mode stands in for a local site: its id is `<provider>:<id>`, which no
// local site's UUID looks like, and it is always running, at its own address.
export function isLiveSiteId( id: string | undefined ): boolean {
	return !! id?.includes( ':' );
}

function toLiveSites< Id extends SitesProviderId >(
	provider: Id,
	sites: ProviderSites[ Id ][] | undefined
): SiteDetails[] {
	const { live, liveIssue } = getProviderSites( provider );
	return ( sites ?? [] )
		.filter( ( site ) => live?.( site ) )
		.map( ( site ) => ( {
			id: formatRemoteSite( provider, site.id ),
			name: site.name,
			liveIssue: liveIssue?.( site ),
			liveRemote: { provider, site },
			livePreview: 'preview' in site ? ( site.preview as SiteDetails[ 'livePreview' ] ) : undefined,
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
			url: site.url,
			path: '',
			port: 0,
			running: true,
			phpVersion: '',
		} ) );
}

function liveSitesQuery(
	queryClient: QueryClient,
	connector: Connector,
	connected: SitesProviderId[]
) {
	return {
		queryKey: [ ...LIVE_SITES_QUERY_KEY, ...connected ],
		queryFn: async () =>
			(
				await Promise.all(
					connected.map( async ( provider ) =>
						toLiveSites(
							provider,
							await queryClient.fetchQuery( accountSitesQuery( connector, provider ) )
						)
					)
				)
			).flat(),
	};
}

export function useLiveSites() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { connected, isPending } = useConnectedHostingProviders( LIVE_PROVIDER_IDS );
	const supported = connector.capabilities.remoteChats;
	const query = useQuery( {
		...liveSitesQuery( queryClient, connector, connected ),
		enabled: supported && connected.length > 0,
	} );
	return {
		data: ! supported || ( ! isPending && ! connected.length ) ? NO_SITES : query.data,
		isPending: supported && ( isPending || query.isLoading ),
		isError: supported && query.isError,
		signedIn: isPending ? undefined : connected.length > 0,
	};
}

export async function fetchWorkspaceLiveSites( queryClient: QueryClient, connector: Connector ) {
	if ( ! connector.capabilities.remoteChats ) return NO_SITES;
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
	return connected.length
		? queryClient.fetchQuery( liveSitesQuery( queryClient, connector, connected ) )
		: NO_SITES;
}

// After the user added a site of a provider without an account to live mode, or removed one.
export async function invalidateAddedSites( queryClient: QueryClient, provider: SitesProviderId ) {
	if ( getProvider( provider ).account ) return;
	await Promise.all( [
		queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( provider ) } ),
		queryClient.invalidateQueries( { queryKey: LIVE_SITES_QUERY_KEY } ),
	] );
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
	const { data: live } = useLiveSites();
	const sites = isLiveSiteId( siteId ) ? live : local;
	return sites && sites.some( ( site ) => site.id === siteId );
}

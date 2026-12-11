import {
	formatRemoteSite,
	getProvider,
	getProviderSites,
	parseRemoteSite,
	SITES_PROVIDER_IDS,
	type ProviderSites,
	type SitesProviderId,
} from '@studio/providers';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useConnector } from '@/data/core';
import {
	accountSitesQuery,
	accountSitesQueryKey,
	useConnectedHostingProviders,
} from '@/data/queries/use-remote-sites';
import { useSites } from '@/data/queries/use-sites';
import { LIVE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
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
			liveCreatedAt: 'createdAt' in site ? site.createdAt : undefined,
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

// The sites live mode lists, from the accounts of the providers it lists. It reads each account's
// sites through the query the publish panel reads too, which invalidating account sites refreshes.
export function useLiveSites() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { connected, isPending } = useConnectedHostingProviders( LIVE_PROVIDER_IDS );
	const query = useQuery( {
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
		enabled: connector.capabilities.remoteChats && connected.length > 0,
	} );
	const signedIn = isPending ? undefined : connected.length > 0;
	return {
		data: signedIn === false ? NO_SITES : query.data,
		isLoading: query.isLoading,
		signedIn,
	};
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
export function useWorkspaceSites(): SiteDetails[] | undefined {
	const { data: local } = useSites();
	const { data: live } = useLiveSites();
	return useMemo( () => local && [ ...local, ...( live ?? [] ) ], [ local, live ] );
}

// Whether the site exists, once the list that holds it loaded: a live site's account sites load
// apart from the local sites.
export function useSiteExists( siteId: string | undefined ): boolean | undefined {
	const { data: local } = useSites();
	const { data: live } = useLiveSites();
	const sites = isLiveSiteId( siteId ) ? live : local;
	return sites && sites.some( ( site ) => site.id === siteId );
}

// Whether live mode is there to switch to, which needs a host that makes remote chats and an
// account with live sites, and whether the sidebar is in it. While the sites load, a sidebar in live
// mode stays there.
export function useLiveMode() {
	const { remoteChats } = useConnector().capabilities;
	const { data: preferences } = useUserPreferences();
	const { data: sites, signedIn } = useLiveSites();
	const available = remoteChats && ( sites ? sites.length > 0 : signedIn !== false );
	return {
		available: available && !! sites,
		live: available && preferences?.sidebarMode === 'live',
	};
}

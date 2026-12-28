import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { SiteBotPolicy, SiteMemberAction, SiteMembers } from '@studio/providers';

const membersKey = ( siteId: string | undefined, conversation: string, channel?: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'members',
	conversation,
	...( channel ? [ channel ] : [] ),
];

/** The people a message in a live site's conversation can mention, once the site says who they are. */
export function useSitePeople(
	site: SiteDetails | undefined,
	conversation: string,
	enabled: boolean
) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const { data } = useQuery( {
		queryKey: membersKey( site?.id, conversation ),
		queryFn: async () =>
			( await connector.runSitesAction( remote!.provider, 'members', {
				site: String( remote!.site.id ),
				conversation,
			} ) ) as SiteMembers,
		enabled: enabled && !! remote,
		staleTime: 5 * 60_000,
		retry: false,
		meta: { persist: false },
	} );
	return data?.members.filter( ( member ) => member.type === 'person' );
}

export function useSiteOrganizationMembers( site: SiteDetails ) {
	const connector = useConnector();
	const remote = site.liveRemote!;
	return useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'organizationMembers' ],
		queryFn: async () =>
			( await connector.runSitesAction( remote.provider, 'organizationMembers', {
				site: String( remote.site.id ),
			} ) ) as SiteMembers,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
}

/** The people and bots in a conversation a live site keeps, and when each bot answers. */
export function useSiteMembers( site: SiteDetails, conversation: string, channel?: string ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = membersKey( site.id, conversation, channel );
	const remote = site.liveRemote!;
	const run = ( action: SiteMemberAction, input: Record< string, string > = {} ) =>
		connector.runSitesAction( remote.provider, action, {
			site: String( remote.site.id ),
			conversation,
			...( channel && { channel } ),
			...input,
		} );

	const members = useQuery( {
		queryKey,
		queryFn: async () => ( await run( 'members' ) ) as SiteMembers,
		// Someone else can change these, so read them again each time they're shown.
		staleTime: 0,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	const save = async ( policies: Record< string, SiteBotPolicy | null > ) => {
		try {
			for ( const [ bot, policy ] of Object.entries( policies ) ) {
				await run( 'updateMember', { bot, policy: JSON.stringify( policy ) } );
			}
		} finally {
			void queryClient.invalidateQueries( {
				queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'members' ],
			} );
		}
	};
	return { members, save };
}

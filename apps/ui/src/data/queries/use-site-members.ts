import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { SiteBotPolicy, SiteMemberAction, SiteMembers } from '@studio/providers';

/** The people and bots in a conversation a live site keeps, and when each bot answers. */
export function useSiteMembers(
	site: SiteDetails,
	conversation: string,
	{ onSaveError }: { onSaveError: ( error: Error ) => void }
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'members', conversation ];
	const remote = site.liveRemote!;
	const run = ( action: SiteMemberAction, input: Record< string, string > = {} ) =>
		connector.runSitesAction( remote.provider, action, {
			site: String( remote.site.id ),
			conversation,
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
	const save = useMutation( {
		mutationFn: async ( policies: Record< string, SiteBotPolicy > ) => {
			for ( const [ bot, policy ] of Object.entries( policies ) ) {
				await run( 'updateMember', { bot, policy: JSON.stringify( policy ) } );
			}
		},
		onError: ( error ) => {
			onSaveError( error );
			void queryClient.invalidateQueries( { queryKey } );
		},
	} );
	return { members, save };
}

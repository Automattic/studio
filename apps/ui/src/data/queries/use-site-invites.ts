import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { ALL_SITE_AGENTS } from '@studio/providers';
import type { SiteDetails } from '@/data/core';
import type {
	CreatedSiteInvite,
	SiteInviteAction,
	SiteInviteChannel,
	SiteInvites,
} from '@studio/providers';

const siteInvitesQueryKey = ( siteId: string ) => [ 'site-invites', siteId ] as const;

export interface NewSiteInvite {
	// A channel on the site, or the name of one to create.
	channel: number | { name: string };
	agents: string[] | typeof ALL_SITE_AGENTS;
	// Empty for a link anyone can use.
	email: string;
	canEdit: boolean;
}

/** The invites to a live site's channels and agents, which the site keeps. */
export function useSiteInvites(
	site: SiteDetails,
	callbacks: {
		onCreated: ( created: CreatedSiteInvite ) => void;
		onCreateError: ( error: Error ) => void;
		onCancelError: ( error: Error ) => void;
	}
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const queryKey = siteInvitesQueryKey( site.id );
	const remote = site.liveRemote!;
	const run = ( action: SiteInviteAction, input: Record< string, string > = {} ) =>
		connector.runSitesAction( remote.provider, action, {
			site: String( remote.site.id ),
			...input,
		} );
	const refresh = () => queryClient.invalidateQueries( { queryKey } );

	const invites = useQuery( {
		queryKey,
		queryFn: async () => ( await run( 'invites' ) ) as SiteInvites,
		retry: false,
		meta: { persist: false },
	} );
	const createChannel = async ( name: string, agents: string[] ) => {
		const channel = ( await run( 'createInviteChannel', {
			name,
			agents: agents.join( ',' ),
		} ) ) as SiteInviteChannel;
		// Listed at once, so a retry after a failed invite uses it instead of making another.
		queryClient.setQueryData< SiteInvites >(
			queryKey,
			( current ) => current && { ...current, channels: [ ...current.channels, channel ] }
		);
		return channel.id;
	};
	const create = useMutation( {
		mutationFn: async ( {
			invite: { channel, agents, email, canEdit },
			onChannel,
		}: {
			invite: NewSiteInvite;
			onChannel: ( id: number ) => void;
		} ) => {
			let id = channel;
			if ( typeof id !== 'number' ) {
				const all = queryClient.getQueryData< SiteInvites >( queryKey )?.agents ?? [];
				id = await createChannel(
					id.name,
					agents === ALL_SITE_AGENTS ? all.map( ( agent ) => agent.id ) : agents
				);
				onChannel( id );
			}
			return ( await run( 'createInvite', {
				channel: String( id ),
				agents: agents === ALL_SITE_AGENTS ? agents : agents.join( ',' ),
				email,
				role: email && canEdit ? 'editor' : '',
			} ) ) as CreatedSiteInvite;
		},
		onSuccess: ( created ) => {
			void refresh();
			callbacks.onCreated( created );
		},
		onError: callbacks.onCreateError,
	} );
	const cancel = useMutation( {
		mutationFn: ( invite: number ) => run( 'cancelInvite', { invite: String( invite ) } ),
		onError: callbacks.onCancelError,
		onSettled: refresh,
	} );
	return { invites, create, cancel };
}

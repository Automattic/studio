import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type {
	SiteBotAccess,
	SiteBotPolicy,
	SiteMember,
	SiteMemberAction,
	SiteMembers,
} from '@studio/providers';

const membersKey = ( siteId: string | undefined, conversation?: string, channel?: string ) => [
	...SITE_CONVERSATIONS_QUERY_KEY,
	siteId,
	'members',
	conversation,
	...( channel ? [ channel ] : [] ),
];

export function useSiteMemberAction( site: SiteDetails ) {
	const connector = useConnector();
	const remote = site.liveRemote!;
	return ( action: SiteMemberAction, input: Record< string, string > ) =>
		connector.runSitesAction( remote.provider, action, {
			site: String( remote.site.id ),
			...input,
		} );
}

export const directViewer = ( viewer: string | null | undefined, members: SiteMembers ) =>
	viewer?.startsWith( 'user:' ) &&
	members.members.some( ( member ) => member.inherited === false && memberKey( member ) === viewer )
		? viewer
		: undefined;

export const memberKey = ( { type, id }: Pick< SiteMember, 'type' | 'id' > ) =>
	`${ type === 'bot' ? 'agent' : 'user' }:${ id }`;

/** Members for mentions and transcript avatars, without opening the member list. */
export function useSiteConversationMembers(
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
	return data?.members;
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

export function useSiteBotAccess( site: SiteDetails, agent: string ) {
	const run = useSiteMemberAction( site );
	const client = useQueryClient();
	const prefix = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ];
	const queryKey = [ ...prefix, 'botAccess', agent ];
	const access = useQuery( {
		queryKey,
		queryFn: async () => ( await run( 'listAgentUsers', { agent } ) ) as SiteBotAccess,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	const refresh = () =>
		Promise.all( [
			client.invalidateQueries( { queryKey } ),
			client.invalidateQueries( { queryKey: [ ...prefix, 'members' ] } ),
		] );
	const grant = ( user_id: string ) => run( 'grantAgentAccess', { agent, user_id } );
	const revoke = async ( user_id: string ) => {
		await run( 'revokeAgentAccess', { agent, user_id } );
		await refresh();
	};
	return { access, grant, revoke, refresh };
}

/**
 * The people and bots in a conversation a live site keeps, and when each bot answers. `channel` is
 * the one whose main conversation this is, and `parentChannel` the one this is a thread of.
 * A channel can also be read and updated before it has a conversation.
 */
export function useSiteMembers(
	site: SiteDetails,
	conversation?: string,
	channel?: string,
	parentChannel?: string,
	viewer?: string | null
) {
	const memberAction = useSiteMemberAction( site );
	const queryClient = useQueryClient();
	const queryKey = membersKey( site.id, conversation, channel );
	const run = ( action: SiteMemberAction, input: Record< string, string > = {} ) =>
		memberAction( action, {
			...( conversation && { conversation } ),
			...( channel && { channel } ),
			...input,
		} );

	const members = useQuery( {
		queryKey,
		queryFn: async () => {
			const data = ( await run( 'members' ) ) as SiteMembers;
			// The composer reads who can talk to each bot from its own copy.
			if ( channel && conversation ) {
				void queryClient.invalidateQueries( {
					queryKey: membersKey( site.id, conversation ),
					exact: true,
				} );
			}
			return data;
		},
		// Someone else can change these, so read them again each time they're shown.
		staleTime: 0,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	// Someone added to a thread who is in its channel too stays in the thread when removed from it.
	const { data: inChannel, isError: channelUnreadable } = useQuery( {
		queryKey: membersKey( site.id, conversation, parentChannel ),
		// With the conversation too, a refusal would answer with the thread's members instead.
		queryFn: async () =>
			( await memberAction( 'members', { channel: parentChannel! } ) ) as SiteMembers,
		enabled:
			!! parentChannel &&
			!! members.data?.canUpdate &&
			members.data.members.some( ( { inherited } ) => inherited === false ),
		staleTime: 0,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	const channelMembers = inChannel && new Set( inChannel.members.map( memberKey ) );
	const canRemove = ( member: SiteMember ) =>
		member.inherited === false &&
		( ! parentChannel ||
			channelUnreadable ||
			channelMembers?.has( memberKey( member ) ) === false );

	// Changes who can read the conversation, so everything shown from it is read again.
	const refresh = () =>
		queryClient.invalidateQueries( { queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ] } );
	const add = async ( added: SiteMember[], bots: SiteMember[] ) => {
		const failed: { member: SiteMember; error: unknown }[] = [];
		const denied: { member: SiteMember; bots: SiteMember[] }[] = [];
		for ( const member of added ) {
			try {
				await run( 'addMember', { member: memberKey( member ) } );
			} catch ( error ) {
				failed.push( { member, error } );
				continue;
			}
			if ( member.type !== 'person' ) continue;
			const deniedBots = [];
			for ( const bot of bots ) {
				try {
					await run( 'grantAgentAccess', { agent: bot.id, user_id: member.id } );
				} catch {
					deniedBots.push( bot );
				}
			}
			if ( deniedBots.length ) denied.push( { member, bots: deniedBots } );
		}
		await refresh();
		return { failed, denied };
	};
	/** Whether the user can still see the conversation: they may have removed themselves. */
	const remove = async ( member: SiteMember ) => {
		await run( 'removeMember', { member: memberKey( member ) } );
		const visible =
			( viewer ? memberKey( member ) !== viewer : member.type === 'bot' ) ||
			( await run( 'members' ).then(
				() => true,
				() => false
			) );
		if ( visible ) await refresh();
		return visible;
	};
	const save = async (
		policies: Record< string, SiteBotPolicy | null >,
		onSaved?: ( bot: string ) => void
	) => {
		try {
			for ( const [ bot, policy ] of Object.entries( policies ) ) {
				await run( 'updateMember', { bot, policy: JSON.stringify( policy ) } );
				onSaved?.( bot );
			}
		} finally {
			void queryClient.invalidateQueries( {
				queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'members' ],
			} );
		}
	};
	return { members, save, add, remove, refresh, canRemove };
}

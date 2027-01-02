import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { MembersDialog } from './members';
import type { OrganizationBot } from '@/data/core';
import type { ComponentProps } from 'react';

export function LocalMembersDialog( {
	session,
	site,
	channel,
	general,
	bots,
	botsError,
	onCreate,
	...dialog
}: Pick<
	ComponentProps< typeof MembersDialog >,
	'channelName' | 'thread' | 'member' | 'onClose' | 'returnFocus' | 'botsOnly' | 'renderBotSettings'
> & {
	session?: string;
	site?: string;
	bots?: OrganizationBot[];
	botsError?: Error | null;
} & (
		| { channel: string; general?: never; onCreate?: never }
		| { channel?: never; general: true; onCreate?: never }
		| { channel?: never; general?: never; onCreate: ( id: string ) => void }
	) ) {
	const connector = useConnector();
	const { data: user } = useAuthUser();
	const queryClient = useQueryClient();
	const input = channel ? { channel } : general ? { general, site } : { session, site };
	const { data: policies, error } = useQuery( {
		queryKey: [ 'organization-chat-members', input ],
		queryFn: () => connector.getOrganizationChatMembers!( input ),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
	return (
		<MembersDialog
			{ ...dialog }
			local
			members={ {
				error: error ?? botsError,
				data: policies &&
					bots && {
						canUpdate: true,
						members: [
							{
								type: 'person',
								id: String( user?.id ?? 'local' ),
								name: user?.displayName || __( 'You' ),
							},
							...bots.flatMap( ( { id, name, icon } ) =>
								policies[ id ]
									? [ { type: 'bot' as const, id, name, avatar: icon, ...policies[ id ] } ]
									: []
							),
						],
					},
			} }
			onSave={ async ( changes, onSaved ) => {
				if ( channel || general ) {
					await connector.getOrganizationChatMembers!( { ...input, changes } );
					Object.keys( changes ).forEach( ( bot ) => onSaved?.( bot ) );
					void queryClient.invalidateQueries( { queryKey: [ 'organization-chat-members' ] } );
					return;
				}
				let id = session;
				if ( ! id ) {
					id = ( await connector.createSession( site ) ).id;
					onCreate?.( id );
				}
				await connector.getOrganizationChatMembers!( { session: id, site, changes } );
				void queryClient.invalidateQueries( {
					queryKey: [ 'organization-chat-members' ],
				} );
			} }
		/>
	);
}

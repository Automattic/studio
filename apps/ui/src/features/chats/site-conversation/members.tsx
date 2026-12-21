import {
	Button,
	Popover,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@studio/ds';
import { useState } from 'react';
import styles from './style.module.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import type { SiteAgent, SiteResponsePolicy } from '@studio/providers';

export function useSiteMembers( siteId: string, contextId: string | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'site-conversations', siteId, contextId, 'members' ],
		queryFn: () => connector.listSiteConversationMembers!( siteId, contextId! ),
		enabled:
			!! contextId &&
			!! connector.capabilities.siteConversations &&
			!! connector.listSiteConversationMembers,
		retry: false,
		meta: { persist: false },
	} );
}

function policies(): Record< SiteResponsePolicy, string > {
	return {
		always: __( 'Always' ),
		mentioned: __( 'When mentioned' ),
		never: __( 'Never' ),
		judge: __( 'Judge' ),
	};
}

export function SiteMembers( {
	siteId,
	contextId,
	agents,
	readOnly = false,
}: {
	siteId: string;
	contextId: string;
	agents?: SiteAgent[];
	readOnly?: boolean;
} ) {
	const connector = useConnector();
	const client = useQueryClient();
	const query = useSiteMembers( siteId, contextId );
	const key = [ 'site-conversations', siteId, contextId, 'members' ];
	const [ readOnlyContext, setReadOnlyContext ] = useState< string >();
	const update = useMutation( {
		mutationFn: ( { member, policy }: { member: string; policy: SiteResponsePolicy } ) =>
			connector.updateSiteConversationMember!( siteId, contextId, member, policy ),
		onSuccess: ( writable ) => {
			if ( writable ) return client.invalidateQueries( { queryKey: key } );
			setReadOnlyContext( contextId );
		},
		onError: ( error ) =>
			toast.error( __( 'Couldn’t update the response policy' ), { description: error.message } ),
	} );
	const members = query.data?.members.filter( ( { member } ) => member.startsWith( 'agent:' ) );
	if ( ! members?.length ) return null;
	const labels = policies();
	return (
		<Popover.Root>
			<Popover.Trigger render={ <Button variant="outline" className={ styles.memberTrigger } /> }>
				{ __( 'Members' ) }
			</Popover.Trigger>
			<Popover.Popup align="end" aria-label={ __( 'Chat members' ) }>
				<ul className={ styles.members }>
					{ members.map( ( { member, policy } ) => {
						const id = member.slice( 6 );
						const name = agents?.find( ( agent ) => agent.id === id )?.name ?? id;
						return (
							<li key={ member }>
								{ name }
								{ ' — ' }
								{ ! readOnly &&
								contextId !== readOnlyContext &&
								query.data?.writable &&
								connector.updateSiteConversationMember ? (
									<Select
										value={ policy ?? 'mentioned' }
										disabled={ update.isPending }
										onValueChange={ ( value ) => {
											if ( value ) update.mutate( { member, policy: value } );
										} }
									>
										<SelectTrigger aria-label={ sprintf( __( 'Response policy for %s' ), name ) }>
											<SelectValue>{ labels[ policy ?? 'mentioned' ] }</SelectValue>
										</SelectTrigger>
										<SelectContent>
											{ Object.entries( labels ).map( ( [ value, label ] ) => (
												<SelectItem key={ value } value={ value }>
													{ label }
												</SelectItem>
											) ) }
										</SelectContent>
									</Select>
								) : (
									labels[ policy ?? 'mentioned' ]
								) }
							</li>
						);
					} ) }
				</ul>
			</Popover.Popup>
		</Popover.Root>
	);
}

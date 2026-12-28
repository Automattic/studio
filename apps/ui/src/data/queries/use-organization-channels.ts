import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SESSIONS_QUERY_KEY, useConnector } from '@/data/core';
import { primeSessionQueryData } from './use-sessions';
import type { OrganizationChannelChange } from '@studio/common/sites/organization-channels';

const key = [ 'organization-channels' ];

export function useOrganizationChannels( enabled: boolean ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: key,
		queryFn: () => connector.getOrganizationChannels!(),
		enabled: enabled && !! connector.getOrganizationChannels,
	} );
}

export function useChangeOrganizationChannel() {
	const connector = useConnector();
	const client = useQueryClient();
	return async ( change: OrganizationChannelChange ) => {
		const result = await connector.changeOrganizationChannel!( change );
		await client.cancelQueries( { queryKey: key } );
		client.setQueryData( key, result.channels );
		if ( change.action === 'delete' )
			await client.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY } );
		return result;
	};
}

export function useNewOrganizationThread() {
	const connector = useConnector();
	const client = useQueryClient();
	return async ( channelId: string ) => {
		const summary = await connector.createSession( undefined, undefined, channelId );
		primeSessionQueryData( client, summary );
		void client.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY } );
		return summary.id;
	};
}

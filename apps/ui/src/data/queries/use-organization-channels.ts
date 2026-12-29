import { useCallback } from 'react';
import { __ } from '@wordpress/i18n';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import type { AiSessionSummary, SiteDetails } from '@/data/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SESSIONS_QUERY_KEY, useConnector } from '@/data/core';
import { AUTOMATIONS_QUERY_KEY } from './use-organization-bots';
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
		try {
			const result = await connector.changeOrganizationChannel!( change );
			await client.cancelQueries( { queryKey: key } );
			client.setQueryData( key, result.channels );
			return result;
		} finally {
			// Its chats and automations can have changed even if it failed.
			if ( change.action === 'delete' )
				void client.invalidateQueries( { queryKey: AUTOMATIONS_QUERY_KEY } );
			if ( change.action !== 'create' )
				await client.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY } );
		}
	};
}

export function hasDefaultChannel( site?: SiteDetails ) {
	return ! site?.liveRemote || ( ! site.hasChannels && ! site.agents?.length && ! site.agentsOnly );
}

export function defaultChannelName( channels?: { name: string }[] ) {
	return channels?.some( ( { name } ) => name.trim().toLowerCase() === 'general' )
		? __( 'General (default)' )
		: __( 'General' );
}

export function isDefaultChannelChat(
	session: AiSessionSummary,
	sites: SiteDetails[] | undefined,
	siteId?: string
) {
	return (
		! session.channelId &&
		( session.isChannelMain
			? session.ownerSiteId === siteId
			: findAiSessionOwnerSite( sites, session )?.id === siteId )
	);
}

export function useOpenOrganizationChat() {
	const connector = useConnector();
	const client = useQueryClient();
	return useCallback(
		async ( channelId: string | undefined, isChannelMain: boolean, site?: SiteDetails ) => {
			const summary = await connector.createSession(
				site?.liveRemote ? undefined : site?.id,
				site?.liveRemote ? { id: site.id, name: site.name, url: site.url ?? '' } : undefined,
				channelId,
				isChannelMain
			);
			primeSessionQueryData( client, summary );
			void client.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY } );
			return summary.id;
		},
		[ connector, client ]
	);
}

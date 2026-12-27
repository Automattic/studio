import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useConnector } from '@/data/core';
import { useSessions } from '@/data/queries/use-sessions';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { createStoredMap } from '@/lib/stored-map';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversation, SiteConversationSummary, SiteDetails } from '@/data/core';
import type { SiteConversationMessage } from '@studio/providers';

const LIST_REFRESH_MS = 30_000;
// A site that can't be read is asked less often: over SSH, each try can sign in again.
const LIST_REFRESH_AFTER_ERROR_MS = 5 * 60_000;
const CONVERSATION_REFRESH_MS = 5_000;
const SENDING_REFRESH_MS = 2_000;

// When the latest message seen in each conversation was written.
const seen = createStoredMap< string >( 'studio-ui-site-conversation-seen:' );
// Per site, when the newest conversation was updated the first time they were listed. A conversation
// never opened is unread only if it is newer.
const baseline = createStoredMap< string >( 'studio-ui-site-conversations-baseline:' );
const seenKey = ( siteId: string, conversationId: string ) => `${ siteId }/${ conversationId }`;
const time = ( date: string | undefined ) => ( date && Date.parse( date ) ) || 0;

export function isSiteConversationUnread(
	siteId: string,
	{ id, updatedAt }: SiteConversationSummary
): boolean {
	const seenAt = seen.get( seenKey( siteId, id ) ) ?? baseline.get( siteId );
	return seenAt !== undefined && time( updatedAt ) > time( seenAt );
}

function siteAgents( site: SiteDetails | undefined, multiplayer?: boolean ) {
	const remote = site?.liveRemote;
	const agentIds = site?.agents?.map( ( agent ) => agent.id ) ?? [];
	return multiplayer && remote && agentIds.length
		? { provider: remote.provider, id: remote.site.id, agentIds }
		: undefined;
}

function useAgents( site: SiteDetails | undefined ) {
	return siteAgents( site, useUserPreferences().data?.multiplayer );
}

export function useChannelConversations( sites: SiteDetails[], showing: boolean ) {
	const connector = useConnector();
	const { data: sessions } = useSessions();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const results = useQueries( {
		queries: sites.map( ( site ) => {
			const agents = siteAgents( site, multiplayer );
			return queryOptions( {
				queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'list', agents?.agentIds ],
				queryFn: async () => {
					const { provider, id, agentIds } = agents!;
					// The user may be allowed to chat with only some of the agents.
					const results = await Promise.allSettled(
						agentIds.map( ( agentId ) => connector.listSiteConversations( provider, id, agentId ) )
					);
					const lists = results.filter( ( result ) => result.status === 'fulfilled' );
					if ( ! lists.length ) {
						throw results.find( ( result ) => result.status === 'rejected' )?.reason;
					}
					const conversations = lists
						.flatMap( ( { value } ) => value )
						.sort( ( a, b ) => time( b.updatedAt ) - time( a.updatedAt ) );
					if ( baseline.get( site.id ) === undefined ) {
						baseline.set( site.id, conversations[ 0 ]?.updatedAt ?? '' );
					}
					return conversations;
				},
				enabled: showing && !! agents && !! sessions,
				refetchInterval: ( { state } ) =>
					! showing
						? false
						: state.status === 'error'
						? LIST_REFRESH_AFTER_ERROR_MS
						: LIST_REFRESH_MS,
				retry: false,
				meta: { persist: false },
			} );
		} ),
	} );
	const studioIds = new Set( sessions?.map( ( session ) => session.id ) );
	return results.flatMap( ( { data }, index ) => {
		// Several agents can list the same conversation.
		const listed = new Set( studioIds );
		return ( data ?? [] ).flatMap( ( conversation ) => {
			if ( listed.has( conversation.id ) ) return [];
			listed.add( conversation.id );
			return [ { siteId: sites[ index ].id, conversation } ];
		} );
	} );
}

// The agents that can take part in the site's conversations. A site that doesn't list them has the
// ones Studio already knows.
export function useConversationAgents( site: SiteDetails | undefined ) {
	const connector = useConnector();
	const agents = useAgents( site );
	const { data } = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id, 'agents' ],
		queryFn: () => connector.listConversationAgents( agents!.provider, agents!.id ),
		enabled: !! agents,
		staleTime: LIST_REFRESH_AFTER_ERROR_MS,
		retry: false,
		meta: { persist: false },
	} );
	return data?.length ? data : site?.agents;
}

// An open conversation, followed as messages arrive.
export function useSiteConversation( site: SiteDetails | undefined, conversationId: string ) {
	const connector = useConnector();
	const agents = useAgents( site );
	const query = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site?.id, 'conversation', conversationId ],
		// Any agent the user may chat with can read it.
		queryFn: async () => {
			const { provider, id, agentIds } = agents!;
			let lastError: unknown;
			for ( const agentId of agentIds ) {
				try {
					const conversation = await connector.getSiteConversation(
						provider,
						id,
						agentId,
						conversationId
					);
					return { ...conversation, agentId };
				} catch ( error ) {
					lastError = error;
				}
			}
			throw lastError;
		},
		enabled: !! agents,
		// After an error, only keep trying behind messages that already show.
		refetchInterval: ( { state } ) => {
			if ( state.status !== 'error' ) return CONVERSATION_REFRESH_MS;
			return state.data ? LIST_REFRESH_MS : false;
		},
		retry: false,
		meta: { persist: false },
	} );
	const siteId = site?.id;
	const { data } = query;
	useEffect( () => {
		if ( siteId && data ) {
			seen.set( seenKey( siteId, conversationId ), data.updatedAt ?? '' );
		}
	}, [ siteId, conversationId, data ] );
	return query;
}

export interface SendingMessage {
	id: string;
	text: string;
	// Whether the conversation has it, so only the answers are still to come.
	arrived: boolean;
}

// Sends messages to an open conversation, and tracks the ones the site hasn't finished answering.
export function useSendToSiteConversation(
	site: SiteDetails | undefined,
	{ data, refetch }: ReturnType< typeof useSiteConversation >
) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const [ sending, setSending ] = useState< { id: string; text: string; known: Set< string > }[] >(
		[]
	);
	const isSending = sending.length > 0;
	useEffect( () => {
		if ( ! isSending ) return;
		const timer = setInterval( () => void refetch(), SENDING_REFRESH_MS );
		return () => clearInterval( timer );
	}, [ isSending, refetch ] );

	return {
		sending: sending.map(
			( { id, text, known } ): SendingMessage => ( {
				id,
				text,
				arrived: hasMessage( data, text, known ),
			} )
		),
		// Rejects with whether the conversation has the message anyway.
		async send( id: string, message: SiteConversationMessage ) {
			if ( ! remote || ! data ) return;
			const known = new Set( data.messages.map( ( { id } ) => id ) );
			setSending( ( current ) => [ ...current, { id, text: message.text, known } ] );
			try {
				await connector.sendSiteConversationMessage(
					remote.provider,
					remote.site.id,
					data.agentId,
					data.id,
					message
				);
				await refetch();
			} catch ( cause ) {
				const { data: latest } = await refetch();
				throw new SendError( cause, hasMessage( latest, message.text, known ), async () => {
					const { data: now } = await refetch( { throwOnError: true } );
					return hasMessage( now, message.text, known );
				} );
			} finally {
				setSending( ( current ) => current.filter( ( item ) => item.id !== id ) );
			}
		},
	};
}

export class SendError extends Error {
	constructor(
		cause: unknown,
		readonly arrived: boolean,
		// Asks the site again, before the message is sent a second time.
		readonly checkArrived: () => Promise< boolean >
	) {
		super( getErrorMessage( cause ) );
	}
}

const hasMessage = (
	conversation: SiteConversation | undefined,
	text: string,
	known: Set< string >
) =>
	!! conversation?.messages.some(
		( message ) =>
			message.role === 'user' && ! known.has( message.id ) && message.text.trim() === text.trim()
	);

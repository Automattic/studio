import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel } from '@studio/providers';
import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { toast } from '@/data/app-messages';
import {
	useConnector,
	type SiteDetails,
	type AiSessionSummary,
	type SiteConversation,
} from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { Composer } from '@/features/composer';
import { getAgentMentions, agentMentionPattern } from '@/lib/agent-mention';
import { SessionFrame } from '../session-view/session-frame';
import { useAnchoredScroll } from '../session-view/use-anchored-scroll';
import { useMarkChatRead } from '../session-view/use-mark-chat-read';
import { SessionHeader } from '../session-view/session-header';
import { AssistantText, UserTurn } from '../session-view/conversation/message';
import sessionStyles from '../session-view/style.module.css';
import styles from './style.module.css';
import { SiteMembers, useSiteMembers } from './members';

type Message = SiteConversation[ 'messages' ][ number ];
type Accepted = {
	id: string;
	text: string;
	before: string[];
	queued: boolean;
	pending: boolean;
	remaining: string[];
	pollUntil: number;
};

const HISTORY_POLL_WINDOW = 10 * 60_000;

function reconcile( messages: Message[], accepted: Accepted[] ) {
	const unmatched = [ ...accepted ];
	const queued = new Set< string >();
	const settled = new Set< string >();
	let pending = false;
	let polling = false;
	const now = Date.now();
	for ( const [ index, message ] of messages.entries() ) {
		if ( message.role !== 'user' ) continue;
		const match = unmatched.findIndex(
			( item ) => ! item.before.includes( message.id ) && item.text === message.content
		);
		if ( match < 0 ) continue;
		const [ item ] = unmatched.splice( match, 1 );
		const replies = messages.slice( index + 1 ).filter( ( reply ) => reply.role === 'assistant' );
		const stillPending =
			item.pending &&
			( item.remaining.length
				? item.remaining.some( ( slug ) => ! replies.some( ( reply ) => reply.agent === slug ) )
				: ! replies.length );
		const stillQueued = item.queued && ! replies.length;
		if ( stillQueued ) queued.add( message.id );
		pending ||= now < item.pollUntil && stillPending;
		polling ||= now < item.pollUntil && ( stillPending || stillQueued );
		if ( ! stillPending && ! stillQueued ) settled.add( item.id );
	}
	return {
		unmatched,
		queued,
		settled,
		pending: pending || unmatched.some( ( item ) => item.pending && now < item.pollUntil ),
		polling: polling || unmatched.some( ( item ) => now < item.pollUntil ),
	};
}

export function RoutedConversation( {
	site,
	session,
	contextId: initialContext,
	headerStart,
	hideHeader,
	initialMessages = [],
}: {
	site: SiteDetails;
	session?: AiSessionSummary;
	contextId?: string;
	headerStart?: ReactNode;
	hideHeader?: boolean;
	initialMessages?: Message[];
} ) {
	const connector = useConnector();
	const client = useQueryClient();
	const router = useRouter();
	const [ contextId, setContextId ] = useState( initialContext ?? session?.id );
	const [ created, setCreated ] = useState( !! initialContext );
	const [ draftContext ] = useState( () => crypto.randomUUID() );
	const [ scrollNode, setScrollNode ] = useState< HTMLDivElement | null >( null );
	const key = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, contextId ];
	const acceptedKey = [ ...key, 'accepted' ];
	const { data: accepted = [] } = useQuery< Accepted[] >( {
		queryKey: acceptedKey,
		queryFn: () => client.getQueryData< Accepted[] >( acceptedKey ) ?? [],
		enabled: false,
		gcTime: 30 * 60_000,
		meta: { persist: false },
	} );
	const history = useQuery( {
		queryKey: key,
		queryFn: () => connector.getSiteConversation!( site.id, contextId! ),
		enabled: created && !! contextId && !! connector.getSiteConversation,
		refetchInterval: ( query ) =>
			reconcile( query.state.data?.messages ?? [], accepted ).polling ? 2000 : false,
		retry: false,
		meta: { persist: false },
	} );
	const members = useSiteMembers( site.id, created ? contextId : undefined );
	const agents = [ ...( site.agents ?? [] ) ];
	for ( const { member } of members.data?.members ?? [] ) {
		if ( ! member.startsWith( 'agent:' ) ) continue;
		const id = member.slice( 6 );
		if ( ! agents.some( ( agent ) => agent.id === id ) ) agents.push( { id, name: id } );
	}
	const messages = history.data?.messages ?? initialMessages;
	const { unmatched, queued, pending } = reconcile( messages, accepted );
	useMarkChatRead( session?.id, session, pending );
	useAnchoredScroll( {
		scrollNode,
		sessionId: contextId ?? draftContext,
		content: history.data ?? accepted,
		paused: false,
	} );
	useEffect( () => {
		if ( ! history.data ) return;
		const key = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, contextId, 'accepted' ];
		const current = client.getQueryData< Accepted[] >( key );
		if ( ! current?.length ) return;
		const { settled } = reconcile( history.data.messages, current );
		if ( settled.size )
			client.setQueryData(
				key,
				current.filter( ( item ) => ! settled.has( item.id ) )
			);
	}, [ client, contextId, history.data, site.id ] );
	const send: ComponentProps< typeof Composer >[ 'onSend' ] = async ( prompt, options ) => {
		const pathname = router.state.location.pathname;
		let remoteId: string;
		try {
			if ( options?.files?.length )
				throw new Error( __( 'Site chats support image attachments only.' ) );
			const id = crypto.randomUUID();
			const text = prompt.replace( agentMentionPattern, '@$1' );
			const input = {
				id,
				text,
				mentions: getAgentMentions( prompt ),
				images: options?.images?.map( ( { mimeType, dataBase64 } ) => ( {
					mimeType,
					data: dataBase64,
				} ) ),
			};
			const result = await connector.sendSiteConversationMessage!(
				site.id,
				contextId ?? draftContext,
				input
			);
			remoteId = result.contextId;
			const remoteKey = [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, remoteId ];
			client.setQueryData< Accepted[] >( [ ...remoteKey, 'accepted' ], ( previous = [] ) => [
				...previous,
				{
					id,
					text: text.trim(),
					before: messages.map( ( message ) => message.id ),
					queued: result.queued,
					pending: ! result.queued && result.pending && result.responders?.length !== 0,
					remaining: ( result.responders ?? [] )
						.filter( ( responder ) => [ 'queued', 'running' ].includes( responder.status ?? '' ) )
						.map( ( responder ) => responder.agent_slug ),
					pollUntil: Date.now() + HISTORY_POLL_WINDOW,
				},
			] );
			setContextId( remoteId );
			setCreated( true );
			void client.invalidateQueries( {
				queryKey: remoteKey,
				predicate: ( query ) => query.queryKey.at( -1 ) !== 'accepted',
			} );
			void client.invalidateQueries( {
				queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id ],
				exact: true,
			} );
		} catch ( error ) {
			toast.error( __( 'Couldn’t send the message' ), {
				description: error instanceof Error ? error.message : undefined,
			} );
			throw error;
		}
		if ( session && session.siteAgentContextId !== remoteId ) {
			void connector
				.updateSessionMetadata( session.id, { siteAgentContextId: remoteId } )
				.catch( () => {
					toast.error( __( 'Couldn’t save the site chat link' ) );
				} );
		} else if ( ! session && ! initialContext && pathname === router.state.location.pathname ) {
			void router.navigate( {
				to: '/sites/$siteId/conversations/$conversationId',
				params: { siteId: site.id, conversationId: remoteId },
			} );
		}
	};
	return (
		<SessionFrame
			session={ session }
			scrollRef={ setScrollNode }
			header={
				hideHeader ? undefined : (
					<SessionHeader
						start={ headerStart }
						site={ site }
						live
						end={
							created &&
							contextId && (
								<SiteMembers siteId={ site.id } contextId={ contextId } agents={ agents } />
							)
						}
					/>
				)
			}
			composer={
				<div className={ `${ sessionStyles.column } ${ sessionStyles.composerColumn }` }>
					<Composer
						busy={ false }
						model={ getDefaultAiModel( DEFAULT_PROVIDER_ID ) }
						environment="live"
						mentionAgents={ agents }
						draftKey={ session?.id ?? initialContext ?? `site:${ site.id }` }
						onSend={ send }
						onInterrupt={ async () => {} }
					/>
				</div>
			}
		>
			<div
				data-chat-transcript
				className={ `${ sessionStyles.column } ${ sessionStyles.conversationSpacing }` }
			>
				{ hideHeader && created && contextId && (
					<SiteMembers siteId={ site.id } contextId={ contextId } agents={ agents } />
				) }
				{ history.isError && (
					<div className={ sessionStyles.loadError } role="alert">
						<span>{ __( 'The site’s chat history could not load.' ) }</span>
						<Button variant="outline" onClick={ () => void history.refetch() }>
							{ __( 'Refresh' ) }
						</Button>
					</div>
				) }
				{ messages.map( ( message ) =>
					message.role === 'user' ? (
						<div key={ message.id } data-scroll-anchor>
							<UserTurn showActions entryId={ message.id } text={ message.content } />
							{ queued.has( message.id ) && (
								<small className={ styles.queued } role="status">
									{ __( 'Queued' ) }
								</small>
							) }
						</div>
					) : (
						<AssistantText
							key={ message.id }
							entryId={ message.id }
							text={ message.content }
							messageText={ message.content }
							copyText={ message.content }
							agentName={
								agents.find( ( agent ) => agent.id === message.agent )?.name ?? message.agent
							}
						/>
					)
				) }
				{ unmatched.map( ( item ) => (
					<div key={ item.id } data-scroll-anchor>
						<UserTurn showActions entryId={ item.id } text={ item.text } />
						{ item.queued && (
							<small className={ styles.queued } role="status">
								{ __( 'Queued' ) }
							</small>
						) }
					</div>
				) ) }
				{ pending && <small role="status">{ __( 'Waiting for a reply…' ) }</small> }
			</div>
		</SessionFrame>
	);
}

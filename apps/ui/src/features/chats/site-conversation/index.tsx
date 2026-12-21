import { Alert, AlertActions, AlertDescription, Button } from '@studio/ds';
import { CircleInfoIcon } from '@studio/ds/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { toast } from '@/data/app-messages';
import { SESSIONS_QUERY_KEY, useConnector } from '@/data/core';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { primeSessionQueryData } from '@/data/queries/use-sessions';
import { useSiteConversation } from '@/data/queries/use-site-conversations';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import conversationStyles from '@/features/chats/session-view/conversation/style.module.css';
import { SessionFrame } from '@/features/chats/session-view/session-frame';
import { SessionHeader } from '@/features/chats/session-view/session-header';
import sessionStyles from '@/features/chats/session-view/style.module.css';
import styles from './style.module.css';
import { SiteMembers } from './members';
import { RoutedConversation } from './routed-conversation';
import type { SiteConversation } from '@/data/core';
import type { ReactNode } from 'react';

type Message = SiteConversation[ 'messages' ][ number ];

// Consecutive messages from the same person, or from the agent, read as one group.
function groupMessages( messages: Message[] ) {
	const groups: Array< { key: string; role: Message[ 'role' ]; messages: Message[] } > = [];
	for ( const message of messages ) {
		const previous = groups[ groups.length - 1 ];
		if (
			previous &&
			previous.role === message.role &&
			previous.messages[ 0 ].author === message.author &&
			previous.messages[ 0 ].agent === message.agent
		) {
			previous.messages.push( message );
		} else {
			groups.push( { key: message.id, role: message.role, messages: [ message ] } );
		}
	}
	return groups;
}

export function SiteConversationView( {
	siteId,
	conversationId,
	headerStart,
}: {
	siteId: string;
	conversationId: string;
	headerStart?: ReactNode;
} ) {
	const site = useWorkspaceSites()?.find( ( candidate ) => candidate.id === siteId );
	const { data, error, isLoading, isFetching, refetch } = useSiteConversation(
		siteId,
		conversationId
	);
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const agentId = site?.liveRemote?.provider === 'wpcom' ? 'site-agent' : site?.agents?.[ 0 ]?.id;
	const canContinue = site && data && ! data.source && agentId;
	const continuation = useMutation( {
		mutationFn: async () => {
			if ( ! canContinue ) return;
			const contextId = data.id;
			const pathname = router.state.location.pathname;
			const existing = ( await connector.getSessions() ).find(
				( chat ) =>
					! chat.archived &&
					chat.ownerSiteId === site.id &&
					( chat.siteAgentContextId === contextId || chat.id === contextId )
			);
			const summary =
				existing ??
				( await connector.createSession( undefined, {
					id: site.id,
					name: site.name,
					url: site.url ?? '',
					siteAgent: { agentId },
					continuation: {
						contextId,
						title: data.title ?? __( 'Untitled conversation' ),
						messages: data.messages,
					},
				} ) );
			const chat = await connector.getSession( summary.id );
			primeSessionQueryData( queryClient, chat.summary );
			queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, summary.id ], chat );
			void queryClient.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY, exact: true } );
			if ( router.state.location.pathname === pathname ) {
				await router.navigate( { to: '/sessions/$sessionId', params: { sessionId: summary.id } } );
			}
		},
		onError: ( error ) =>
			toast.error( __( 'Couldn’t continue the conversation' ), {
				description: error.message,
			} ),
	} );
	if (
		canContinue &&
		connector.capabilities.siteConversations &&
		connector.sendSiteConversationMessage &&
		connector.getSiteConversation
	) {
		return (
			<RoutedConversation
				key={ `${ site.id }:${ data.id }` }
				site={ site }
				contextId={ data.id }
				initialMessages={ data.messages }
				headerStart={ headerStart }
			/>
		);
	}
	const header = (
		<SessionHeader
			start={ headerStart }
			site={ site }
			live
			end={
				data && (
					<SiteMembers siteId={ siteId } contextId={ data.id } agents={ site?.agents } readOnly />
				)
			}
		/>
	);

	return (
		<SessionFrame header={ header }>
			<div
				data-chat-transcript
				className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }
			>
				<Alert variant="info" role="note" className={ styles.notice }>
					{ ! canContinue && <CircleInfoIcon /> }
					{ ! canContinue && (
						<AlertDescription>
							{ data?.source
								? sprintf(
										/* translators: %s: where the conversation took place, such as Discord. */
										__(
											'A read-only conversation from %s, stored on the site by its agent. Reply where it took place.'
										),
										data.source
								  )
								: __( 'A read-only conversation, stored on the site by its agent.' ) }
						</AlertDescription>
					) }
					<AlertActions>
						{ canContinue && (
							<Button
								variant="accent"
								loading={ continuation.isPending }
								onClick={ () => continuation.mutate() }
							>
								{ __( 'Continue in WordPress Studio' ) }
							</Button>
						) }
						<Button variant="outline" loading={ isFetching } onClick={ () => void refetch() }>
							{ __( 'Refresh' ) }
						</Button>
					</AlertActions>
				</Alert>
				{ error && ! data ? (
					<div className={ sessionStyles.loadError } role="alert">
						<span>{ error.message || __( 'This conversation could not load.' ) }</span>
					</div>
				) : null }
				{ isLoading ? (
					<p className={ conversationStyles.marker } role="status">
						{ __( 'Loading conversation…' ) }
					</p>
				) : null }
				{ data ? (
					<div className={ conversationStyles.root }>
						{ groupMessages( data.messages ).map( ( group ) => (
							<div
								key={ group.key }
								className={ conversationStyles.speakerGroup }
								data-speaker={ group.role }
							>
								{ group.role === 'user' && group.messages[ 0 ].author ? (
									<span className={ styles.author }>{ group.messages[ 0 ].author }</span>
								) : null }
								{ group.messages.map( ( message ) =>
									message.role === 'user' ? (
										<UserTurn
											key={ message.id }
											entryId={ message.id }
											showActions
											text={ message.content }
										/>
									) : (
										<AssistantText
											key={ message.id }
											entryId={ message.id }
											text={ message.content }
											messageText={ message.content }
											agentName={
												site?.agents?.find( ( agent ) => agent.id === message.agent )?.name ||
												message.agent
											}
											copyText={ message.content }
										/>
									)
								) }
							</div>
						) ) }
					</div>
				) : null }
			</div>
		</SessionFrame>
	);
}

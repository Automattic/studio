import { Alert, AlertActions, AlertDescription, Button } from '@studio/ds';
import { CircleInfoIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useSiteConversation } from '@/data/queries/use-site-conversations';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import conversationStyles from '@/features/chats/session-view/conversation/style.module.css';
import { SessionFrame } from '@/features/chats/session-view/session-frame';
import { SessionHeader } from '@/features/chats/session-view/session-header';
import sessionStyles from '@/features/chats/session-view/style.module.css';
import styles from './style.module.css';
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
			previous.messages[ 0 ].author === message.author
		) {
			previous.messages.push( message );
		} else {
			groups.push( { key: message.id, role: message.role, messages: [ message ] } );
		}
	}
	return groups;
}

// A conversation the site's agent recorded on the site, such as a Discord thread, shown read-only.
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
	const header = <SessionHeader start={ headerStart } site={ site } live />;

	return (
		<SessionFrame header={ header }>
			<div
				data-chat-transcript
				className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }
			>
				<Alert variant="info" role="note" className={ styles.notice }>
					<CircleInfoIcon />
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
					<AlertActions>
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

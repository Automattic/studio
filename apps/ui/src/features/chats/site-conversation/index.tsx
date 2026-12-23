import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState, type ReactNode } from 'react';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useConversationAgents, useSiteConversation } from '@/data/queries/use-site-conversations';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import conversationStyles from '@/features/chats/session-view/conversation/style.module.css';
import { SessionFrame } from '@/features/chats/session-view/session-frame';
import { SessionHeader } from '@/features/chats/session-view/session-header';
import sessionStyles from '@/features/chats/session-view/style.module.css';
import { useAnchoredScroll } from '@/features/chats/session-view/use-anchored-scroll';
import styles from './style.module.css';
import type { SiteConversation } from '@/data/core';

type Message = SiteConversation[ 'messages' ][ number ];

// Consecutive messages from the same person or agent read as one group.
function groupMessages( messages: Message[] ) {
	const groups: Message[][] = [];
	for ( const message of messages ) {
		const first = groups.at( -1 )?.[ 0 ];
		if (
			first?.role === message.role &&
			first.author === message.author &&
			first.agent === message.agent
		) {
			groups.at( -1 )!.push( message );
		} else {
			groups.push( [ message ] );
		}
	}
	return groups;
}

// A conversation a live site's agent keeps on the site, to read and follow.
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
	const { data, isError, isFetching, refetch } = useSiteConversation( site, conversationId );
	const agents = useConversationAgents( site );
	const [ scrollNode, setScrollNode ] = useState< HTMLDivElement | null >( null );
	useAnchoredScroll( {
		scrollNode,
		sessionId: `${ siteId }/${ conversationId }`,
		content: data,
		paused: false,
	} );
	const agentName = ( id: string | undefined ) =>
		[ ...( agents ?? [] ), ...( site?.agents ?? [] ) ].find( ( agent ) => agent.id === id )?.name ||
		id;
	const error = isError ? (
		<div className={ sessionStyles.loadError } role="alert">
			<span>
				{ data
					? __( 'New messages could not load from the site.' )
					: __( 'This conversation could not load from the site.' ) }
			</span>
			<Button loading={ isFetching } onClick={ () => void refetch() }>
				{ __( 'Retry' ) }
			</Button>
		</div>
	) : null;

	return (
		<SessionFrame
			header={ <SessionHeader start={ headerStart } site={ site } live /> }
			scrollRef={ setScrollNode }
		>
			{ data ? (
				<div
					data-chat-transcript
					className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }
				>
					<div className={ conversationStyles.root }>
						{ groupMessages( data.messages ).map( ( [ first, ...rest ] ) => (
							<div
								key={ first.id }
								className={ conversationStyles.speakerGroup }
								data-speaker={ first.role }
							>
								{ first.role === 'user' && first.author ? (
									<span className={ styles.author }>{ first.author }</span>
								) : null }
								{ [ first, ...rest ].map( ( { id, role, text } ) =>
									role === 'user' ? (
										<UserTurn key={ id } entryId={ id } showActions text={ text } />
									) : (
										<AssistantText
											key={ id }
											entryId={ id }
											text={ text }
											messageText={ text }
											copyText={ text }
											agentName={ id === first.id ? agentName( first.agent ) : undefined }
										/>
									)
								) }
							</div>
						) ) }
					</div>
				</div>
			) : null }
			{ error }
		</SessionFrame>
	);
}

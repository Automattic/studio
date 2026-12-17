import { getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { BranchMarker } from './branch-marker';
import {
	getLocalMediaPath,
	getMediaAltText,
	getNewChatOffer,
	getSafeMediaUrl,
	type NewChatOffer,
	type StudioChatArtifactWidgetDraft,
} from '@studio/agent/protocol/chat-artifacts';
import {
	formatErrorMessage,
	isAiAccessRequiredError,
	isAiBlockedError,
	isOutOfCreditsError,
	isUsageCapError,
} from '@studio/agent/protocol/errors';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { formatUsageCapNotice } from '@studio/common/lib/studio-assistant-quota';
import { replaceEqualDeep } from '@tanstack/react-query';
import { Button } from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Fragment, memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSubmittedInputIds } from '@/data/agent-runs/store';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { ImageGallery, type GalleryImage } from './image-gallery';
import { AgentQuestionBatch } from '@/features/chats/session-view/conversation/agent-question';
import { ConfirmationCard } from '@/features/chats/session-view/conversation/confirmation-card';
import { canJoinBubbles } from '@/features/chats/session-view/conversation/joined';
import { NewChatOfferCard } from '@/features/chats/session-view/conversation/new-chat-offer';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import {
	StartingActivity,
	ToolUseRow,
	TurnActivityLine,
} from '@/features/chats/session-view/conversation/trace';
import {
	appendStreamingReply,
	entriesToTranscriptItems,
	getProgressMessage,
	getSender,
	getStreamingTail,
} from '@/features/chats/session-view/conversation/transcript-items';
import { AiAccessRequiredNotice, AiBlockedNotice } from '@/features/credits';
import styles from './style.module.css';
import type { QueuedPrompt, SendMessageOptions } from '@/data/agent-runs/store';
import type { LoadedAiSession, SessionEntry } from '@/data/core';
import type { TranscriptItem } from '@/features/chats/session-view/conversation/transcript-items';

type MessageReply = ( entryId: string, text: string ) => void;
const ChatArtifact = memo( function ChatArtifact( {
	widgets,
	artifactId,
	onStartChat,
}: {
	widgets: StudioChatArtifactWidgetDraft[];
	artifactId: string;
	onStartChat?: ( offer: NewChatOffer ) => Promise< void >;
} ) {
	const rows: ReactNode[] = [];
	let images: GalleryImage[] = [];
	function flush( index: number ) {
		if ( ! images.length ) return;
		const sourceId = artifactId + '-' + ( index - images.length );
		rows.push( <ImageGallery key={ sourceId } sourceId={ sourceId } images={ images } /> );
		images = [];
	}
	widgets.forEach( ( widget, index ) => {
		const offer = getNewChatOffer( widget );
		if ( offer ) {
			flush( index );
			rows.push( <NewChatOfferCard key={ index } offer={ offer } onStart={ onStartChat } /> );
		} else {
			images.push( {
				image: getLocalMediaPath( widget ),
				src: getSafeMediaUrl( widget ),
				label: getMediaAltText( widget, __( 'Image' ) ),
			} );
		}
	} );
	flush( widgets.length );
	return <div className={ styles.mediaArtifacts }>{ rows }</div>;
} );

// In-flow marker for a turn that ended in an error. The proxy's quota
// refusals get dedicated copy instead of the raw provider message: the
// monthly usage cap shows the reset date once the quota query resolves.
const TurnErrorMarker = memo( function TurnErrorMarker( { message }: { message: string } ) {
	const isUsageCap = isUsageCapError( message );
	const isAccessRequired = isAiAccessRequiredError( message );
	const { data: quota } = useStudioAssistantQuota( { enabled: isUsageCap || isAccessRequired } );

	// Out of credits says nothing here: the purchase card has already taken
	// the composer's place, and repeating it in the transcript is noise.
	if ( isOutOfCreditsError( message ) ) {
		return null;
	}
	let text: ReactNode;
	if ( isAiBlockedError( message ) ) {
		text = <AiBlockedNotice />;
	} else if ( isAccessRequired ) {
		text = <AiAccessRequiredNotice quota={ quota } />;
	} else if ( isUsageCap ) {
		text = formatUsageCapNotice( quota?.costResetDate );
	} else {
		text =
			formatErrorMessage( message ) ||
			__( 'Something went wrong and this turn was stopped. Please try again.' );
	}
	return (
		<div className={ styles.marker } role="alert">
			{ text }
		</div>
	);
} );

// Keeps the previous render's items wherever they are unchanged, so a
// streaming update re-renders only the rows it touched.
function useStableItems< T >( value: T ): T {
	const [ stable, setStable ] = useState( value );
	const next = replaceEqualDeep( stable, value );
	if ( next !== stable ) {
		setStable( next );
	}
	return next;
}

function useTranscriptItems( entries: SessionEntry[], running: boolean, startedAt: number | null ) {
	const streaming = running ? getStreamingTail( entries ) : undefined;
	const baseEntries = useStableItems( streaming ? entries.slice( 0, -1 ) : entries );
	const baseItems = useStableItems(
		useMemo(
			() => entriesToTranscriptItems( baseEntries, { running, startedAt } ),
			[ baseEntries, running, startedAt ]
		)
	);
	const items = useMemo(
		() =>
			streaming
				? appendStreamingReply( baseItems, streaming, baseEntries.length, startedAt )
				: baseItems,
		[ baseEntries.length, baseItems, startedAt, streaming ]
	);
	return { items, baseEntries };
}

function getFinalReplyKey( item: TranscriptItem | undefined ) {
	const reply = item?.kind === 'activity' && item.status !== 'running' ? item.items.at( -1 ) : item;
	return reply?.kind === 'assistant-text' && ! reply.streaming ? reply.key : undefined;
}

function getLastMessageKey( items: TranscriptItem[] ) {
	for ( let index = items.length - 1; index >= 0; index-- ) {
		const item = items[ index ];
		if ( item.kind === 'user-text' ) return item.key;
		if ( item.kind === 'assistant-text' || item.kind === 'activity' )
			return getFinalReplyKey( item );
	}
}

function useToday() {
	const [ today, setToday ] = useState( () => new Date() );
	useEffect( () => {
		const midnight = new Date( today );
		midnight.setHours( 24, 0, 0, 0 );
		const timer = window.setTimeout(
			() => setToday( new Date() ),
			midnight.getTime() - Date.now()
		);
		return () => window.clearTimeout( timer );
	}, [ today ] );
	return today;
}

const ChatTimestamp = memo( function ChatTimestamp( {
	timestamp,
	today,
	locale,
}: {
	timestamp: number;
	today: Date;
	locale?: string;
} ) {
	const date = new Date( timestamp );
	const yesterday = new Date( today );
	yesterday.setDate( today.getDate() - 1 );
	const day =
		date.toDateString() === today.toDateString()
			? __( 'Today' )
			: date.toDateString() === yesterday.toDateString()
			? __( 'Yesterday' )
			: date.toLocaleDateString( locale, {
					month: 'short',
					day: 'numeric',
					year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
			  } );
	return (
		<time className={ styles.divider } dateTime={ date.toISOString() }>
			{ /* translators: %1$s: day or date, %2$s: local time. */ }
			{ sprintf(
				__( '%1$s %2$s' ),
				day,
				date.toLocaleTimeString( locale, { timeStyle: 'short' } )
			) }
		</time>
	);
} );

function SubmittedMessage( {
	message,
	onOpenChat,
	onOpenReply,
}: {
	message: { id?: string; prompt: string } & SendMessageOptions;
	onOpenChat?: ( sessionId: string ) => void;
	onOpenReply?: ( reply: import('@studio/agent/protocol/reply-reference').ReplyReference ) => void;
} ) {
	return (
		<UserTurn
			onOpenChat={ onOpenChat }
			entryId={ message.id }
			showActions={ false }
			text={
				( message.displayMessage ?? message.prompt ) ||
				message.visualAnnotations
					?.map( ( note ) => note.comment )
					.filter( Boolean )
					.join( '\n' ) ||
				''
			}
			attachments={ buildChatAttachmentSummaries( message.images ?? [], message.files ?? [] ) }
			reply={ message.reply }
			onOpenReply={ onOpenReply }
		/>
	);
}

export function PendingTurn( {
	onOpenChat,
	...message
}: { prompt: string; onOpenChat?: ( sessionId: string ) => void } & SendMessageOptions ) {
	const [ submitted ] = useState( () => new Date() );
	const locale = useUserLocale();
	return (
		<div className={ styles.root }>
			<ChatTimestamp timestamp={ submitted.getTime() } today={ submitted } locale={ locale } />
			<SubmittedMessage message={ message } onOpenChat={ onOpenChat } />
			<StartingActivity label={ __( 'Working' ) } />
		</div>
	);
}

export const Conversation = memo( function Conversation( {
	data,
	isRunning,
	startedAt,
	pendingQuestions,
	pendingAnswers,
	freeFormQuestion,
	shownQuestion,
	onShowQuestion,
	onAnswerQuestion,
	onChooseFreeForm,
	onBranch,
	onOpenChat,
	branchTitle,
	revealMessage,
	onReply,
	onOpenReply,
	queuedPrompts,
	pendingSteers,
	sendingPrompt,
	onQuestionReply,
	onStartChat,
}: {
	data: LoadedAiSession;
	isRunning: boolean;
	startedAt: number | null;
	pendingQuestions: Set< string >;
	pendingAnswers: Record< string, string >;
	// Question whose "Something else" option is armed; its answer arrives from
	// the composer rather than from an option click.
	freeFormQuestion: string | null;
	// Question the open batch shows, after Next or Back; null follows the first
	// unanswered one.
	shownQuestion: string | null;
	onShowQuestion: ( question: string ) => void;
	onAnswerQuestion: ( question: string, label: string ) => void;
	onChooseFreeForm: ( question: string ) => void;
	onBranch?: ( entryId: string ) => void;
	onOpenChat?: ( sessionId: string ) => void;
	branchTitle?: string;
	revealMessage?: { entryId: string; request: number };
	onReply?: MessageReply;
	onOpenReply?: ( reply: { sessionId: string; entryId: string } ) => void;
	queuedPrompts?: readonly QueuedPrompt[];
	pendingSteers?: readonly QueuedPrompt[];
	sendingPrompt?: QueuedPrompt;
	onQuestionReply?: (
		entryId: string,
		question: string,
		answer: string,
		action: 'draft' | 'send'
	) => void;
	onStartChat?: ( offer: NewChatOffer ) => Promise< void >;
} ) {
	const entries = data.entries;
	const { items, baseEntries } = useTranscriptItems( entries, isRunning, startedAt );
	const submitted = sendingPrompt ? getSubmittedInputIds( entries ) : undefined;
	const today = useToday();
	const locale = useUserLocale();
	const showSendingPrompt = sendingPrompt && ! submitted?.has( sendingPrompt.id );
	const { questionReplies, replies } = useMemo( () => {
		const replies = new Map< string, { count: number; firstId: string } >();
		const answers = new Map< string, string >();
		for ( const { reply, prompt } of queuedPrompts ?? [] ) {
			if ( reply?.sessionId === data.summary.id ) answers.set( reply.entryId, prompt );
		}
		for ( const entry of baseEntries ) {
			if ( ! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) continue;
			const reply = entry.data?.reply;
			if ( reply?.sessionId === data.summary.id ) {
				const existing = replies.get( reply.entryId );
				if ( existing ) existing.count++;
				else replies.set( reply.entryId, { count: 1, firstId: entry.data?.inputId ?? entry.id } );
				if ( entry.data?.text ) answers.set( reply.entryId, entry.data.text );
			}
		}
		return { questionReplies: answers, replies };
	}, [ baseEntries, data.summary.id, queuedPrompts ] );
	const renderReplyCount = useCallback(
		( entryId?: string ) => {
			const reply = entryId && replies.get( entryId );
			if ( ! reply ) return null;
			const label = sprintf(
				/* translators: %d: number of direct replies to a message. */
				_n( '%d reply', '%d replies', reply.count ),
				reply.count
			);
			return (
				<div className={ styles.replyCount }>
					{ onOpenReply ? (
						<Button
							variant="inline-text"
							size="inline"
							onClick={ () =>
								onOpenReply( { sessionId: data.summary.id, entryId: reply.firstId } )
							}
						>
							{ label }
						</Button>
					) : (
						label
					) }
				</div>
			);
		},
		[ replies, onOpenReply, data.summary.id ]
	);
	const progressMessage = getProgressMessage( entries );
	const submittedSteers = pendingSteers?.length ? getSubmittedInputIds( entries ) : undefined;
	let lastAgentIndex = items.length - 1;
	while ( lastAgentIndex >= 0 && getSender( items[ lastAgentIndex ] ) !== 'assistant' ) {
		lastAgentIndex--;
	}
	const lastAgentItem = items[ lastAgentIndex ];
	const visibleActionsKey = getFinalReplyKey( lastAgentItem );

	const renderItems = useCallback(
		function renderRows(
			rows: TranscriptItem[],
			lastMessageKey: string | undefined,
			visibleRows = rows
		): ReactNode {
			return rows.map( ( item, rowIndex ) => {
				const index = rows === visibleRows ? rowIndex : visibleRows.indexOf( item );
				const joined = {
					joinedAbove: canJoinBubbles( visibleRows[ index - 1 ], item ),
					joinedBelow: canJoinBubbles( item, visibleRows[ index + 1 ] ),
				};
				switch ( item.kind ) {
					case 'branch-origin':
						return (
							<BranchMarker
								key={ item.key }
								title={ branchTitle }
								href={ `/sessions/${ encodeURIComponent( item.sessionId ) }` }
								onOpen={ onOpenChat ? () => onOpenChat( item.sessionId ) : undefined }
							/>
						);
					case 'user-text':
						return (
							<UserTurn
								onOpenChat={ onOpenChat }
								entryId={ item.entryId }
								showActions={ true }
								replyCount={ renderReplyCount( item.entryId ) }
								reply={ item.reply }
								onOpenReply={ onOpenReply }
								onReply={ onReply }
								key={ item.key }
								text={ item.text }
								attachments={ item.attachments }
								annotation={ item.annotation }
								checkpointError={ item.checkpointError }
								{ ...joined }
							/>
						);
					case 'assistant-text':
						return (
							<Fragment key={ item.key }>
								<AssistantText
									actionsVisible={ item.key === visibleActionsKey }
									checkpoint={ isRunning ? undefined : item.checkpoint }
									showActions={ true }
									entryId={ item.entryId }
									onBranch={
										item.key === lastMessageKey &&
										item.entryId &&
										onBranch &&
										item.copyText &&
										! item.streaming &&
										getCompletedTurnBoundary( baseEntries, item.entryId )
											? () => onBranch( item.entryId! )
											: undefined
									}
									onReply={ onReply }
									text={ item.text }
									messageText={ item.messageText }
									copyText={ item.copyText }
									streaming={ item.streaming }
									{ ...joined }
								/>
								{ item.copyText && renderReplyCount( item.entryId ) }
							</Fragment>
						);
					case 'tool-use':
						return (
							<ToolUseRow
								key={ item.key }
								name={ item.name }
								input={ item.input }
								result={ item.result }
								isRunning={ item.running ?? false }
							/>
						);
					case 'agent-question-batch': {
						const [ card ] = item.questions;
						return card.confirmation ? (
							<ConfirmationCard
								key={ item.key }
								question={ card }
								// An answered card stays read-only when a later card with the same
								// heading waits: answers travel keyed by the heading.
								isWaiting={
									! card.pickedLabel &&
									pendingQuestions.has( card.question ) &&
									! pendingAnswers[ card.question ]
								}
								pickedLabel={ card.pickedLabel ?? pendingAnswers[ card.question ] }
								onAnswer={ onAnswerQuestion }
								{ ...joined }
							/>
						) : (
							<AgentQuestionBatch
								key={ item.key }
								questions={ item.questions }
								pendingQuestions={ pendingQuestions }
								pendingAnswers={ pendingAnswers }
								freeFormQuestion={ freeFormQuestion }
								shownQuestion={ shownQuestion }
								onShowQuestion={ onShowQuestion }
								onAnswer={ onAnswerQuestion }
								onChooseFreeForm={ onChooseFreeForm }
								onReply={ onReply }
								onQuestionReply={ onQuestionReply }
								questionReplies={ questionReplies }
								renderReplyCount={ renderReplyCount }
								{ ...joined }
							/>
						);
					}
					case 'chat-artifact':
						return (
							<ChatArtifact
								artifactId={ item.artifactId }
								key={ item.key }
								widgets={ item.widgets }
								onStartChat={ onStartChat }
							/>
						);
					case 'activity':
						return (
							<TurnActivityLine
								key={ item.key }
								activity={ item }
								revealMessage={ revealMessage }
								waitingOnUser={ item.status === 'running' && pendingQuestions.size > 0 }
								progressMessage={ item.status === 'running' ? progressMessage : null }
								renderItems={ renderRows }
								lastMessageKey={ lastMessageKey }
								itemsClassName={ styles.activityItems }
							/>
						);
					case 'error-marker':
						return <TurnErrorMarker key={ item.key } message={ item.message } />;
				}
			} );
		},
		[
			baseEntries,
			branchTitle,
			freeFormQuestion,
			isRunning,
			onAnswerQuestion,
			onBranch,
			onChooseFreeForm,
			onOpenChat,
			onOpenReply,
			onReply,
			onQuestionReply,
			onShowQuestion,
			onStartChat,
			pendingAnswers,
			pendingQuestions,
			progressMessage,
			questionReplies,
			renderReplyCount,
			revealMessage,
			shownQuestion,
			visibleActionsKey,
		]
	);
	const groups: Array< {
		sender: ReturnType< typeof getSender >;
		items: TranscriptItem[];
		separatorAt?: number;
	} > = [];
	for ( const item of items ) {
		const sender = getSender( item );
		const previous = groups[ groups.length - 1 ];
		const separatorAt = item.kind === 'user-text' ? item.separatorAt : undefined;
		if ( previous?.sender === sender && separatorAt === undefined ) {
			previous.items.push( item );
		} else {
			groups.push( { sender, items: [ item ], separatorAt } );
		}
	}
	return (
		<div className={ styles.root } data-session-id={ data.summary.id }>
			{ groups.map( ( group ) => (
				<Fragment key={ group.items[ 0 ].key }>
					{ group.separatorAt !== undefined && (
						<ChatTimestamp timestamp={ group.separatorAt } today={ today } locale={ locale } />
					) }
					<div
						className={ group.sender === 'marker' ? styles.divider : styles.speakerGroup }
						data-speaker={ group.sender }
					>
						{ renderItems( group.items, getLastMessageKey( group.items ) ) }
					</div>
				</Fragment>
			) ) }
			{ showSendingPrompt ? (
				<SendingPrompt
					onOpenChat={ onOpenChat }
					sendingPrompt={ sendingPrompt }
					onOpenReply={ onOpenReply }
				/>
			) : null }
			{ pendingSteers?.map( ( item ) =>
				submittedSteers?.has( item.id ) ? null : (
					<SendingPrompt
						onOpenChat={ onOpenChat }
						key={ item.id }
						sendingPrompt={ item }
						onOpenReply={ onOpenReply }
					/>
				)
			) }
		</div>
	);
} );

function SendingPrompt( {
	onOpenChat,
	sendingPrompt,
	onOpenReply,
}: {
	sendingPrompt: QueuedPrompt;
	onOpenChat?: ( sessionId: string ) => void;
	onOpenReply?: ( reply: import('@studio/agent/protocol/reply-reference').ReplyReference ) => void;
} ) {
	return (
		<div className={ styles.speakerGroup } data-speaker="user">
			<SubmittedMessage
				message={ sendingPrompt }
				onOpenChat={ onOpenChat }
				onOpenReply={ onOpenReply }
			/>
			<span className={ styles.sendingStatus } role="status">
				{ __( 'Sending…' ) }
			</span>
		</div>
	);
}

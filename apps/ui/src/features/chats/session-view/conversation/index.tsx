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
import { IconButton } from '@studio/ds';
import { DownloadIcon } from '@studio/ds/icons';
import { replaceEqualDeep } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { getSubmittedInputIds } from '@/data/agent-runs/store';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE, saveImage } from '@/features/chats/save-image';
import { AgentQuestionBatch } from '@/features/chats/session-view/conversation/agent-question';
import { ConfirmationCard } from '@/features/chats/session-view/conversation/confirmation-card';
import { canJoinBubbles } from '@/features/chats/session-view/conversation/joined';
import { NewChatOfferCard } from '@/features/chats/session-view/conversation/new-chat-offer';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import { ToolUseRow, TurnActivityLine } from '@/features/chats/session-view/conversation/trace';
import {
	appendStreamingReply,
	entriesToTranscriptItems,
	getProgressMessage,
	getSender,
	getStreamingTail,
} from '@/features/chats/session-view/conversation/transcript-items';
import { AiAccessRequiredNotice, AiBlockedNotice } from '@/features/credits';
import styles from './style.module.css';
import type { PendingQuestion, QueuedPrompt } from '@/data/agent-runs/store';
import type { LoadedAiSession, SessionEntry } from '@/data/core';
import type { TranscriptItem } from '@/features/chats/session-view/conversation/transcript-items';

const noQuestions = new Set< string >();
const noAnswers = {};

const ChatArtifact = memo( function ChatArtifact( {
	widgets,
	onStartChat,
}: {
	widgets: StudioChatArtifactWidgetDraft[];
	onStartChat?: ( offer: NewChatOffer ) => Promise< void >;
} ) {
	return (
		<div className={ styles.mediaArtifacts }>
			{ widgets.map( ( widget, index ) => {
				const offer = getNewChatOffer( widget );
				return offer ? (
					<NewChatOfferCard key={ index } offer={ offer } onStart={ onStartChat } />
				) : (
					<MediaArtifactImage key={ `${ widget.type }:${ index }` } widget={ widget } />
				);
			} ) }
		</div>
	);
} );

function MediaArtifactImage( { widget }: { widget: StudioChatArtifactWidgetDraft } ) {
	const localPath = getLocalMediaPath( widget );
	const safeUrl = getSafeMediaUrl( widget );
	const localFileQuery = useLocalMediaDataUrl( localPath );

	const src = localPath ? localFileQuery.data ?? null : safeUrl;

	if ( src ) {
		const filename = src.startsWith( 'data:' ) ? getImageFilename( src, localPath ) : null;
		return (
			<div className={ styles.mediaArtifactImage }>
				<img
					src={ src }
					alt={ getMediaAltText( widget, __( 'Image' ) ) }
					{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
				/>
				{ filename ? (
					<IconButton
						className={ styles.saveImage }
						variant="outline"
						icon={ <DownloadIcon /> }
						label={ __( 'Save image' ) }
						onClick={ () => saveImage( src, filename ) }
					/>
				) : null }
			</div>
		);
	}
	return (
		<div className={ styles.marker } role="status">
			{ localFileQuery.isError || ! localPath
				? __( 'Image could not load' )
				: __( 'Loading image…' ) }
		</div>
	);
}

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

export const Conversation = memo( function Conversation( {
	data,
	isRunning,
	startedAt,
	pendingQuestions,
	pendingAnswers,
	sendingAnswers,
	questionRequestId,
	liveQuestions,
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
	sendingPrompt,
	onQuestionReply,
	onStartChat,
}: {
	data: LoadedAiSession;
	isRunning: boolean;
	startedAt: number | null;
	pendingQuestions: Set< string >;
	pendingAnswers: Record< string, string >;
	sendingAnswers?: boolean;
	questionRequestId?: string;
	liveQuestions?: PendingQuestion[];
	// The question being answered in the inline text field.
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
	onReply?: ( entryId: string, text: string ) => void;
	onOpenReply?: ( reply: import('@studio/agent/protocol/reply-reference').ReplyReference ) => void;
	queuedPrompts?: readonly QueuedPrompt[];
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
	const showSendingPrompt =
		sendingPrompt && ! getSubmittedInputIds( entries ).has( sendingPrompt.id );
	const questionReplies = useMemo( () => {
		const answers = new Map< string, string >();
		for ( const { reply, prompt } of queuedPrompts ?? [] ) {
			if ( reply?.sessionId === data.summary.id ) answers.set( reply.entryId, prompt );
		}
		for ( const entry of baseEntries ) {
			if ( ! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) continue;
			const reply = entry.data?.reply;
			if ( reply?.sessionId === data.summary.id && entry.data?.text ) {
				answers.set( reply.entryId, entry.data.text );
			}
		}
		return answers;
	}, [ baseEntries, data.summary.id, queuedPrompts ] );
	// A repeated heading must never reactivate a card from an earlier request.
	const activeBatches = useMemo( () => {
		const latest = new Map< string, string >();
		if ( pendingQuestions.size ) {
			for ( const row of items ) {
				for ( const item of row.kind === 'activity' ? row.items : [ row ] ) {
					if ( item.kind !== 'agent-question-batch' ) continue;
					for ( const q of item.questions ) {
						if ( ! pendingQuestions.has( q.question ) ) continue;
						// The active snapshot can arrive before the refreshed transcript.
						// Never arm stale options or approval details under a new request ID.
						const live =
							questionRequestId &&
							liveQuestions?.find( ( pending ) => pending.question === q.question );
						if (
							live &&
							( replaceEqualDeep( q.confirmation, live.confirmation ) !== q.confirmation ||
								replaceEqualDeep( q.options, live.options ) !== q.options ||
								!! q.multiSelect !== !! live.multiSelect )
						) {
							latest.delete( q.question );
							continue;
						}
						latest.set( q.question, item.key );
					}
				}
			}
		}
		return new Set( latest.values() );
	}, [ items, pendingQuestions, questionRequestId, liveQuestions ] );
	const progressMessage = getProgressMessage( entries );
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
								showActions={ item.key === lastMessageKey }
								reply={ item.reply }
								onOpenReply={ onOpenReply }
								onReply={
									item.entryId && onReply
										? () =>
												onReply(
													item.entryId!,
													item.text ||
														item.attachments?.map( ( a ) => a.name ).join( ', ' ) ||
														item.annotation?.elementLabel ||
														__( 'Attachment' )
												)
										: undefined
								}
								key={ item.key }
								text={ item.text }
								attachments={ item.attachments }
								annotation={ item.annotation }
								// A restore while the agent works would be followed by more of its edits.
								checkpoint={ isRunning ? undefined : item.checkpoint }
								checkpointError={ item.checkpointError }
								{ ...joined }
							/>
						);
					case 'assistant-text':
						return (
							<AssistantText
								actionsVisible={ item.key === visibleActionsKey }
								showActions={ item.key === lastMessageKey }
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
								onReply={
									item.entryId && onReply && item.copyText && ! item.streaming
										? () => onReply( item.entryId!, item.messageText )
										: undefined
								}
								key={ item.key }
								text={ item.text }
								messageText={ item.messageText }
								copyText={ item.copyText }
								streaming={ item.streaming }
								{ ...joined }
							/>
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
						const active = activeBatches.has( item.key );
						const key = active && questionRequestId ? item.key + ':' + questionRequestId : item.key;
						return card.confirmation ? (
							<ConfirmationCard
								key={ key }
								question={ card }
								sending={ sendingAnswers }
								// An answered card stays read-only when a later card with the same
								// heading waits: answers travel keyed by the heading.
								isWaiting={
									active &&
									! card.pickedLabel &&
									pendingQuestions.has( card.question ) &&
									! pendingAnswers[ card.question ]
								}
								pickedLabel={
									card.pickedLabel ?? ( active ? pendingAnswers[ card.question ] : undefined )
								}
								onAnswer={ onAnswerQuestion }
								{ ...joined }
							/>
						) : (
							<AgentQuestionBatch
								key={ key }
								questions={ item.questions }
								sending={ sendingAnswers }
								pendingQuestions={ active ? pendingQuestions : noQuestions }
								pendingAnswers={ active ? pendingAnswers : noAnswers }
								freeFormQuestion={ freeFormQuestion }
								shownQuestion={ shownQuestion }
								onShowQuestion={ onShowQuestion }
								onAnswer={ onAnswerQuestion }
								onChooseFreeForm={ onChooseFreeForm }
								onReply={ onReply }
								onQuestionReply={ onQuestionReply }
								questionReplies={ questionReplies }
								{ ...joined }
							/>
						);
					}
					case 'chat-artifact':
						return (
							<ChatArtifact key={ item.key } widgets={ item.widgets } onStartChat={ onStartChat } />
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
			activeBatches,
			questionRequestId,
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
			sendingAnswers,
			pendingQuestions,
			progressMessage,
			questionReplies,
			revealMessage,
			shownQuestion,
			visibleActionsKey,
		]
	);
	const groups: Array< { sender: ReturnType< typeof getSender >; items: TranscriptItem[] } > = [];
	for ( const item of items ) {
		const sender = getSender( item );
		const previous = groups[ groups.length - 1 ];
		if ( previous?.sender === sender ) {
			previous.items.push( item );
		} else {
			groups.push( { sender, items: [ item ] } );
		}
	}
	return (
		<div className={ styles.root } data-session-id={ data.summary.id }>
			{ groups.map( ( group ) => (
				<div
					key={ group.items[ 0 ].key }
					className={ styles.speakerGroup }
					data-speaker={ group.sender }
				>
					{ renderItems( group.items, getLastMessageKey( group.items ) ) }
				</div>
			) ) }
			{ showSendingPrompt ? (
				<div className={ styles.speakerGroup } data-speaker="user">
					<UserTurn
						onOpenChat={ onOpenChat }
						showActions={ false }
						text={
							( sendingPrompt.displayMessage ?? sendingPrompt.prompt ) ||
							sendingPrompt.visualAnnotations
								?.map( ( note ) => note.comment )
								.filter( Boolean )
								.join( '\n' ) ||
							''
						}
						attachments={ buildChatAttachmentSummaries(
							sendingPrompt.images ?? [],
							sendingPrompt.files ?? []
						) }
						reply={ sendingPrompt.reply }
						onOpenReply={ onOpenReply }
					/>
					<span className={ styles.sendingStatus } role="status">
						{ __( 'Sending…' ) }
					</span>
				</div>
			) : null }
		</div>
	);
} );

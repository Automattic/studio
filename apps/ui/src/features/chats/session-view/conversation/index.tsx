import { artifactRows } from './image-gallery/rows';
import { galleryHistory, GalleryHistoryContext } from './image-gallery/versions';
import { galleryId, imageReplyContent } from '@/data/image-reply';
import { getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { BranchMarker } from './branch-marker';
import {
	getNewChatOffer,
	isAdminLinkWidget,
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
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { Button, VisuallyHidden } from '@studio/ds';
import { normalizeProviderId } from '@studio/providers';
import { replaceEqualDeep } from '@tanstack/react-query';
import { WordPressIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { UserRoundIcon } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSubmittedInputIds } from '@/data/agent-runs/store';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { getProviderSettingId } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { GalleryEditActivity, GalleryEditStatus } from './image-gallery/edit-status';
import { ImageGallery } from './image-gallery';
import { AgentQuestionBatch } from '@/features/chats/session-view/conversation/agent-question';
import { ConfirmationCard } from '@/features/chats/session-view/conversation/confirmation-card';
import { canJoinBubbles } from '@/features/chats/session-view/conversation/joined';
import { NewChatOfferCard } from '@/features/chats/session-view/conversation/new-chat-offer';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import { MessageActions } from './message/message-menu';
import messageStyles from './message/style.module.css';
import {
	hasStandaloneStatus,
	StartingActivity,
	ToolUseRow,
	TurnActivityLine,
} from '@/features/chats/session-view/conversation/trace';
import {
	appendStreamingReply,
	entriesToTranscriptItems,
	getProgressMessage,
	getAnsweringBot,
	getSender,
	getStudioReplyKeys,
	getStreamingTail,
} from '@/features/chats/session-view/conversation/transcript-items';
import { AiAccessRequiredNotice, AiBlockedNotice } from '@/features/credits';
import { SavingCheckpoint } from './saving-checkpoint';
import styles from './style.module.css';
import type { PendingQuestion, QueuedPrompt, SendMessageOptions } from '@/data/agent-runs/store';
import type { LoadedAiSession, SessionEntry } from '@/data/core';
import type { ProviderId, SiteAgent } from '@studio/providers';
import type { TranscriptItem } from '@/features/chats/session-view/conversation/transcript-items';

// Three 28px actions and their gap fit beside an 81.66% bubble at this width.
const INLINE_ACTIONS_MIN_WIDTH = 504;

const noQuestions = new Set< string >();
const noAnswers = {};

type MessageReply = ( entryId: string, text: string, imageId?: string ) => void;
const ChatArtifact = memo( function ChatArtifact( {
	widgets,
	artifactId,
	onStartChat,
}: {
	widgets: StudioChatArtifactWidgetDraft[];
	artifactId: string;
	onStartChat?: ( offer: NewChatOffer ) => Promise< void >;
} ) {
	const rows = artifactRows( widgets ).map( ( row ) => {
		if ( 'images' in row ) {
			const sourceId = galleryId( artifactId, row.index );
			return <ImageGallery key={ sourceId } sourceId={ sourceId } images={ row.images } />;
		}
		const offer = getNewChatOffer( row.item );
		if ( offer ) {
			return <NewChatOfferCard key={ row.index } offer={ offer } onStart={ onStartChat } />;
		}
		return (
			isAdminLinkWidget( row.item ) && <AdminLinkArtifact key={ row.index } widget={ row.item } />
		);
	} );
	return <div className={ styles.mediaArtifacts }>{ rows }</div>;
} );

// The agent curated wp-admin and checked it. Opens as the Staff account when
// there is one, and as wp-admin itself when it's curated for everyone.
function AdminLinkArtifact( { widget }: { widget: StudioChatArtifactWidgetDraft } ) {
	const preview = useOptionalSessionPreviewUI();
	const isStaff = Boolean( widget.widgetProps.user );
	return (
		<div className={ styles.adminLinkArtifact }>
			<span>{ isStaff ? __( 'The staff admin is ready.' ) : __( 'wp-admin is ready.' ) }</span>
			<Button onClick={ () => preview?.navigate( String( widget.widgetProps.path ) ) }>
				{ isStaff ? (
					<UserRoundIcon data-icon="inline-start" />
				) : (
					<WordPressIcon data-icon="inline-start" />
				) }
				{ isStaff ? __( 'Open staff admin' ) : __( 'Open wp-admin' ) }
			</Button>
		</div>
	);
}

// Opens the connection of the provider that refused the turn, which a bot's own model may set.
function RefusedProviderAction( { provider }: { provider: ProviderId } ) {
	const openSettings = useOpenSettings();
	const { data: settings } = useAiSettings();
	const account = settings?.accounts[ provider ];
	const method = account?.connected ? account.method : undefined;
	return (
		<div className={ styles.markerAction }>
			<Button
				variant="outline"
				onClick={ () =>
					openSettings( 'providers', undefined, getProviderSettingId( provider, method ) )
				}
			>
				{ __( 'Open Settings' ) }
			</Button>
		</div>
	);
}

// In-flow marker for a turn that ended in an error. The proxy's quota
// refusals get dedicated copy instead of the raw provider message: the
// monthly usage cap shows the reset date once the quota query resolves.
const TurnErrorMarker = memo( function TurnErrorMarker( {
	message,
	refusedBy,
}: {
	message: string;
	refusedBy?: string;
} ) {
	const isUsageCap = isUsageCapError( message );
	const isAccessRequired = isAiAccessRequiredError( message );
	const { data: quota } = useStudioAssistantQuota( { enabled: isUsageCap || isAccessRequired } );
	const [ noticeText, setNoticeText ] = useState< string >();
	const refusedProvider = refusedBy ? normalizeProviderId( refusedBy ) : undefined;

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
		<div className={ messageStyles.assistantTurn }>
			<div
				className={ styles.marker }
				role="alert"
				ref={ ( node ) => {
					if ( node && typeof text !== 'string' ) setNoticeText( node.textContent );
				} }
			>
				{ text }
				{ refusedProvider && <RefusedProviderAction provider={ refusedProvider } /> }
			</div>
			<MessageActions text={ typeof text === 'string' ? text : noticeText } />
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

function useTranscriptItems(
	entries: SessionEntry[],
	running: boolean,
	startedAt: number | null,
	sessionId: string,
	showStudioAvatar: boolean
) {
	const streaming = running ? getStreamingTail( entries ) : undefined;
	const baseEntries = useStableItems( streaming ? entries.slice( 0, -1 ) : entries );
	const baseItems = useStableItems(
		useMemo(
			() => entriesToTranscriptItems( baseEntries, { running, startedAt, sessionId } ),
			[ baseEntries, running, startedAt, sessionId ]
		)
	);
	const items = useMemo(
		() =>
			streaming
				? appendStreamingReply(
						baseItems,
						streaming,
						baseEntries.length,
						startedAt,
						getAnsweringBot( baseEntries )
				  )
				: baseItems,
		[ baseEntries, baseItems, startedAt, streaming ]
	);
	const studioReplyKeys = useStableItems(
		useMemo( () => getStudioReplyKeys( items, showStudioAvatar ), [ items, showStudioAvatar ] )
	);
	const history = useMemo( () => galleryHistory( baseItems ), [ baseItems ] );
	return { items, baseEntries, history, studioReplyKeys };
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

const CHAT_BREAK_MS = 15 * 60_000;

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
	const { attachments, source, previews } = imageReplyContent( {
		text: message.prompt,
		source: 'prompt',
		reply: message.reply,
		visualAnnotations: message.visualAnnotations,
		attachments: buildChatAttachmentSummaries( message.images ?? [], message.files ?? [] ),
	} );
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
			attachments={ attachments }
			replyPreview={ previews?.values().next().value ?? source }
			reply={ message.reply }
			onOpenReply={ onOpenReply }
		/>
	);
}

export function PendingTurn( {
	onOpenChat,
	showStarting = true,
	...message
}: {
	prompt: string;
	onOpenChat?: ( sessionId: string ) => void;
	showStarting?: boolean;
} & SendMessageOptions ) {
	return (
		<div className={ styles.root }>
			<SubmittedMessage message={ message } onOpenChat={ onOpenChat } />
			{ showStarting && <StartingActivity label={ __( 'Working' ) } /> }
		</div>
	);
}

export const Conversation = memo( function Conversation( {
	data,
	siteAgents,
	showAvatars,
	showStudioAvatar = false,
	isRunning,
	startedAt,
	pendingQuestions,
	pendingAnswers,
	sendingAnswers,
	questionRequestId,
	liveQuestions,
	onAnswerQuestion,
	onAnswerQuestions,
	onBranch,
	onThreadReply,
	threadRow,
	origin,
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
	beforeMessage,
	trailingSteps,
}: {
	data: LoadedAiSession;
	siteAgents?: SiteAgent[];
	showAvatars?: boolean;
	showStudioAvatar?: boolean;
	isRunning: boolean;
	startedAt: number | null;
	pendingQuestions: Set< string >;
	pendingAnswers: Record< string, string >;
	sendingAnswers?: boolean;
	questionRequestId?: string;
	liveQuestions?: PendingQuestion[];
	onAnswerQuestion: ( question: string, label: string ) => void;
	onAnswerQuestions?: ( updates: Record< string, string > ) => Promise< boolean >;
	onBranch?: ( entryId: string ) => void;
	onThreadReply?: ( entryId: string ) => void;
	threadRow?: ( entryId: string ) => ReactNode;
	origin?: ReactNode;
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
	beforeMessage?: ( entryId: string ) => ReactNode;
	trailingSteps?: ReactNode;
} ) {
	const [ compactActions, setCompactActions ] = useState( false );
	const measureConversation = useCallback( ( node: HTMLDivElement | null ) => {
		if ( ! node ) return;
		const measure = () => {
			const width = node.clientWidth;
			if ( width ) setCompactActions( width < INLINE_ACTIONS_MIN_WIDTH );
		};
		measure();
		const observer = new ResizeObserver( measure );
		observer.observe( node );
		return () => observer.disconnect();
	}, [] );
	const entries = data.entries;
	const { items, baseEntries, history, studioReplyKeys } = useTranscriptItems(
		entries,
		isRunning,
		startedAt,
		data.summary.id,
		showStudioAvatar
	);
	const submitted = sendingPrompt ? getSubmittedInputIds( entries ) : undefined;
	const today = useToday();
	const locale = useUserLocale();
	const showSendingPrompt = sendingPrompt && ! submitted?.has( sendingPrompt.id );
	const pendingReplies = useMemo( () => {
		const replies = new Map< string, string >();
		if ( sendingPrompt?.reply?.sessionId === data.summary.id ) {
			replies.set( sendingPrompt.reply.entryId, sendingPrompt.prompt );
		}
		for ( const { reply, prompt } of queuedPrompts ?? [] ) {
			if ( reply?.sessionId === data.summary.id ) replies.set( reply.entryId, prompt );
		}
		return replies;
	}, [ data.summary.id, queuedPrompts, sendingPrompt ] );
	const questionReplies = useMemo( () => {
		const answers = new Map< string, string >();
		for ( const entry of baseEntries ) {
			if ( ! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) continue;
			const reply = entry.data?.reply;
			if ( reply?.sessionId === data.summary.id && entry.data?.text ) {
				answers.set( reply.entryId, entry.data.text );
			}
		}
		return new Map( [ ...answers, ...pendingReplies ] );
	}, [ baseEntries, data.summary.id, pendingReplies ] );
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
	const submittedSteers = pendingSteers?.length ? getSubmittedInputIds( entries ) : undefined;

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
				const entryId = 'entryId' in item ? item.entryId : undefined;
				const threadAction =
					entryId &&
					onThreadReply &&
					( item.kind === 'user-text' || ( item.kind === 'assistant-text' && ! item.streaming ) ) &&
					getCompletedTurnBoundary( baseEntries, entryId )
						? { open: false, inMenu: true, run: () => onThreadReply( entryId ) }
						: undefined;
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
					case 'user-text': {
						const turn = (
							<UserTurn
								onOpenChat={ onOpenChat }
								entryId={ item.entryId }
								threadAction={ threadAction }
								threadRow={ entryId ? threadRow?.( entryId ) : undefined }
								showActions={ true }
								compactActions={ compactActions }
								reply={ item.reply }
								onOpenReply={ onOpenReply }
								onReply={ onReply }
								key={ item.key }
								text={ item.text }
								automation={ item.automation }
								attachments={ item.attachments }
								replyPreview={ item.replyPreview }
								annotation={ item.annotation }
								checkpointError={ item.checkpointError }
								{ ...joined }
							/>
						);
						const steps = item.entryId && beforeMessage?.( item.entryId );
						return steps ? (
							<Fragment key={ item.key }>
								{ steps }
								{ turn }
							</Fragment>
						) : (
							turn
						);
					}
					case 'assistant-text': {
						const byStudio = studioReplyKeys.includes( item.key );
						const agent = byStudio
							? STUDIO_BOT
							: siteAgents?.find( ( { id } ) => id === item.agent );
						const reply = (
							<AssistantText
								key={ item.key }
								checkpoint={ isRunning ? undefined : item.checkpoint }
								showActions={ true }
								compactActions={ compactActions }
								entryId={ item.entryId }
								threadAction={ threadAction }
								threadRow={ entryId ? threadRow?.( entryId ) : undefined }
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
								agentId={ agent?.id }
								agentName={ agent?.name || ( item.agent && ( item.agentName || item.agent ) ) }
								agentIcon={ agent?.icon }
								showAvatar={ byStudio || showAvatars }
								copyText={ item.copyText }
								streaming={ item.streaming }
								{ ...joined }
							/>
						);
						const steps = item.copyText && item.entryId && beforeMessage?.( item.entryId );
						return steps ? (
							<Fragment key={ item.key }>
								{ steps }
								{ reply }
							</Fragment>
						) : (
							reply
						);
					}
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
								key={ card.endsTurn && card.entryId ? data.summary.id + ':' + card.entryId : key }
								sessionId={ data.summary.id }
								requestId={ active ? questionRequestId : undefined }
								onAnswerQuestions={ onAnswerQuestions }
								questions={ item.questions }
								sending={ sendingAnswers }
								pendingQuestions={ active ? pendingQuestions : noQuestions }
								pendingAnswers={ active ? pendingAnswers : noAnswers }
								onAnswer={ onAnswerQuestion }
								onReply={ onReply }
								onQuestionReply={ onQuestionReply }
								questionReplies={ card.endsTurn ? pendingReplies : questionReplies }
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
					case 'activity': {
						const props = {
							activity: item,
							revealMessage,
							waitingOnUser: item.status === 'running' && pendingQuestions.size > 0,
							progressMessage: item.status === 'running' ? progressMessage : null,
							renderItems: renderRows,
							lastMessageKey,
							itemsClassName: styles.activityItems,
						};
						return item.gallery ? (
							<GalleryEditActivity
								key={ item.key }
								{ ...props }
								gallery={ item.gallery }
								sessionId={ data.summary.id }
								disabled={ isRunning }
							/>
						) : (
							<TurnActivityLine key={ item.key } { ...props } />
						);
					}
					case 'gallery-update':
						return (
							<GalleryEditStatus
								key={ item.update.change?.id ?? item.key }
								sessionId={ data.summary.id }
								update={ item.update }
								undone={ item.undone.length > 0 }
								disabled={ isRunning }
							/>
						);
					case 'error-marker':
						return (
							<TurnErrorMarker
								key={ item.key }
								message={ item.message }
								refusedBy={ item.refusedBy }
							/>
						);
					case 'checkpoint-saving':
						return (
							<SavingCheckpoint key={ item.key } siteId={ item.siteId } first={ item.first } />
						);
				}
			} );
		},
		[
			baseEntries,
			activeBatches,
			questionRequestId,
			branchTitle,
			beforeMessage,
			compactActions,
			isRunning,
			onAnswerQuestion,
			onAnswerQuestions,
			onBranch,
			onThreadReply,
			threadRow,
			data.summary.id,
			onOpenChat,
			onOpenReply,
			onReply,
			onQuestionReply,
			onStartChat,
			pendingAnswers,
			sendingAnswers,
			pendingQuestions,
			progressMessage,
			pendingReplies,
			questionReplies,
			revealMessage,
			showAvatars,
			siteAgents,
			studioReplyKeys,
		]
	);
	const groups: Array< {
		sender: ReturnType< typeof getSender >;
		items: TranscriptItem[];
		separatorAt?: number;
	} > = [];
	let lastActivity: number | undefined;
	for ( const item of items ) {
		const sender = getSender( item );
		const previous = groups[ groups.length - 1 ];
		let separatorAt: number | undefined;
		if ( item.kind === 'activity' ) {
			// Measure idle time from the end of a run, even if it took a long time.
			lastActivity = item.endedAt ?? lastActivity;
			if ( ! item.gallery && ! item.items.length && ! hasStandaloneStatus( item.status ) ) continue;
		} else if (
			( item.kind === 'user-text' || item.kind === 'assistant-text' ) &&
			item.timestamp != null
		) {
			const { timestamp } = item;
			if (
				item.kind === 'user-text' &&
				previous &&
				lastActivity !== undefined &&
				timestamp - lastActivity >= CHAT_BREAK_MS
			) {
				separatorAt = timestamp;
			}
			lastActivity = timestamp;
		}
		if ( previous?.sender === sender && separatorAt === undefined ) {
			previous.items.push( item );
		} else {
			groups.push( { sender, items: [ item ], separatorAt } );
		}
	}
	return (
		<GalleryHistoryContext.Provider value={ history }>
			<div
				ref={ measureConversation }
				className={ styles.root }
				data-compact-actions={ compactActions || undefined }
				data-session-id={ data.summary.id }
			>
				{ origin }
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
				{ trailingSteps }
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
		</GalleryHistoryContext.Provider>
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
			<VisuallyHidden role="status">{ __( 'Sending…' ) }</VisuallyHidden>
		</div>
	);
}

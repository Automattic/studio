import type { GalleryDestination, GalleryUpdate } from '@studio/agent/protocol/gallery-edit';
import { __ } from '@wordpress/i18n';
import { imageReplyContent } from '@/data/image-reply';
import { getBranchOrigin } from '@studio/agent/protocol/branching';
import {
	isAdminLinkWidget,
	getNewChatOffer,
	isRenderableMediaWidget,
	isStudioChatArtifactData,
	stripMediaWidgetPayloadLines,
	type StudioChatArtifactWidgetDraft,
} from '@studio/agent/protocol/chat-artifacts';
import {
	isStudioCustomEntryOfType,
	type StudioBotTurnData,
	type StudioChatAttachmentSummary,
	type StudioCustomEntry,
} from '@studio/agent/protocol/sessions/entry-types';
import {
	formatQuestionAnswers,
	parseQuestionAnswers,
	resolveBatchedAnswerForQuestion,
} from '@studio/agent/protocol/sessions/question-answer';
import {
	SKIPPED_QUESTION,
	getToolResultDiff,
	getToolResultSkill,
	type NormalizedToolResult,
} from '@studio/agent/protocol/tools';
import { OPTIMISTIC_QUESTION_ID_PREFIX } from '@/data/agent-runs/store';
import { isStreamingReply } from '@/data/agent-runs/streaming-reply';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';

export interface AgentQuestionRenderItem {
	answerEntryId?: string;
	entryId?: string;
	key: string;
	question: string;
	// The question ended its turn: the user answers it with a message.
	endsTurn?: boolean;
	// The user went on with a message of their own, which the agent read as the answer.
	answeredInChat?: boolean;
	options: Array< { label: string; description: string; image?: string } >;
	multiSelect?: boolean;
	pickedLabel?: string;
	// Studio's confirmation card: `options` are approve then decline.
	confirmation?: { details: string[] };
}

type RenderItem =
	| { kind: 'branch-origin'; key: string; sessionId: string; entryId: string }
	| {
			kind: 'user-text';
			// The automation that sent it.
			automation?: string;
			timestamp: number | null;
			entryId?: string;
			reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
			key: string;
			text: string;
			attachments?: StudioChatAttachmentSummary[];
			replyPreview?: string;
			annotation?: StudioVisualAnnotationSummary;
			checkpointError?: string;
	  }
	| {
			kind: 'assistant-text';
			timestamp?: number | null;
			checkpoint?: { siteId: string; id: string };
			entryId?: string;
			key: string;
			text: string;
			messageText: string;
			agent?: string;
			// As the chat recorded the agent's name.
			agentName?: string;
			copyText?: string;
			streaming?: boolean;
	  }
	| {
			kind: 'tool-use';
			key: string;
			name: string;
			input?: Record< string, unknown >;
			result?: NormalizedToolResult;
			running?: boolean;
	  }
	| {
			kind: 'agent-question-batch';
			key: string;
			questions: AgentQuestionRenderItem[];
	  }
	| {
			kind: 'chat-artifact';
			artifactId: string;
			key: string;
			widgets: StudioChatArtifactWidgetDraft[];
	  }
	| { kind: 'gallery-update'; key: string; update: GalleryUpdate; undone: string[] }
	| { kind: 'progress'; key: string; text: string }
	| { kind: 'checkpoint-saving'; key: string; siteId: string; first: boolean }
	| { kind: 'error-marker'; key: string; message: string; refusedBy?: string };

// A turn’s collapsible activity and elapsed time.
export interface TurnActivity {
	kind: 'activity';
	gallery?: { destinations: GalleryDestination[]; undone: string[]; failed?: boolean };
	items: Exclude< RenderItem, { kind: 'progress' } >[];
	key: string;
	startedAt: number | null;
	endedAt: number | null;
	status: 'running' | 'success' | 'interrupted' | 'error';
}

export type TranscriptItem = Exclude< RenderItem, { kind: 'progress' } > | TurnActivity;

interface PiAssistantContentBlock {
	type: 'text' | 'toolCall' | 'thinking';
	text?: string;
	// Who wrote this text, when several of a site's agents answered.
	agent?: string;
	id?: string;
	name?: string;
	arguments?: Record< string, unknown >;
}

interface PiAssistantMessageLike {
	role: 'assistant';
	provider?: string;
	agent?: string;
	content: PiAssistantContentBlock[];
}

interface PiToolResultLike {
	role: 'toolResult';
	toolCallId: string;
	content?: Array< { type: string; text?: string } >;
	details?: unknown;
	isError?: boolean;
}

const HIDDEN_TOOL_ROWS = new Set( [
	'AskUserQuestion',
	'confirm_action',
	'present_design_options',
] );
const ANSI_STYLE_SEQUENCE = new RegExp( `${ String.fromCharCode( 27 ) }\\[[\\d;]*m`, 'g' );

function isPromptEntry( entry: SessionEntry ): entry is StudioCustomEntry< 'studio.user_prompt' > {
	return (
		isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
		( entry as StudioCustomEntry< 'studio.user_prompt' > ).data?.source === 'prompt'
	);
}

type Bot = NonNullable< StudioBotTurnData[ 'bot' ] >;

/** The bot whose turn it is, when it isn't Studio. */
export function getAnsweringBot( entries: SessionEntry[] ): Bot | undefined {
	return entries
		.filter( ( entry ) => isStudioCustomEntryOfType( entry, 'studio.bot_turn' ) )
		.at( -1 )?.data?.bot;
}

export function getStudioReplyKeys( items: TranscriptItem[], showStudioAvatar: boolean ): string[] {
	const replies = items.flatMap( ( item ) => {
		const reply = ( item.kind === 'activity' ? item.items : [ item ] ).find(
			( { kind } ) => kind === 'assistant-text'
		);
		return reply?.kind === 'assistant-text' ? [ reply ] : [];
	} );
	return showStudioAvatar || replies.some( ( { agent } ) => agent )
		? replies.filter( ( { agent } ) => ! agent ).map( ( { key } ) => key )
		: [];
}

function collectAssistantMessageItems(
	items: RenderItem[],
	entry: SessionEntry,
	entryIndex: number,
	resultsByToolCallId?: Map< string, NormalizedToolResult >,
	bot?: Bot
): void {
	const message = ( entry as { message?: unknown } ).message as PiAssistantMessageLike | undefined;
	if ( ! message || message.role !== 'assistant' || ! Array.isArray( message.content ) ) {
		return;
	}
	// A single assistant message can hold several text blocks split by tool
	// calls. Copy must yield the whole message, so join every text block and
	// hang one copy button off the last one rather than one per fragment.
	const textBlocks = message.content.filter(
		( block ) => block.type === 'text' && typeof block.text === 'string' && block.text.trim()
	);
	const fullMessageText = textBlocks
		.map( ( block ) => ( block.text as string ).trim() )
		.join( '\n\n' );
	const lastTextBlock = textBlocks[ textBlocks.length - 1 ];
	const streaming = isStreamingReply( entry );

	message.content.forEach( ( block, blockIndex ) => {
		if ( block.type === 'text' && typeof block.text === 'string' ) {
			const text = block.text.trim();
			if ( text ) {
				items.push( {
					kind: 'assistant-text',
					timestamp: block === lastTextBlock && ! streaming ? getTimestamp( entry ) : undefined,
					entryId: streaming || 'pendingPersistence' in entry ? undefined : entry.id,
					key: `${ entryIndex }:${ blockIndex }:text`,
					text,
					messageText: fullMessageText,
					agent:
						block.agent ??
						( block !== textBlocks[ 0 ]
							? undefined
							: bot?.id ??
							  ( message.provider === 'a2a' ? message.agent || 'site-agent' : undefined ) ),
					agentName: bot?.name,
					copyText: block === lastTextBlock ? fullMessageText : undefined,
					streaming: streaming || undefined,
				} );
			}
		} else if (
			block.type === 'toolCall' &&
			typeof block.id === 'string' &&
			typeof block.name === 'string' &&
			! HIDDEN_TOOL_ROWS.has( block.name )
		) {
			items.push( {
				kind: 'tool-use',
				key: `${ entryIndex }:${ blockIndex }:tool`,
				name: block.name,
				input: ( block.arguments as Record< string, unknown > ) ?? {},
				result: resultsByToolCallId?.get( block.id ),
			} );
		}
	} );
}

export function getStreamingTail( entries: SessionEntry[] ): SessionEntry | undefined {
	const tail = entries.at( -1 );
	if ( tail?.type !== 'message' || ! isStreamingReply( tail ) ) return;
	const message = tail.message as PiAssistantMessageLike | undefined;
	if (
		message?.role === 'assistant' &&
		Array.isArray( message.content ) &&
		message.content.every( ( block ) => block.type === 'text' )
	) {
		return tail;
	}
}

export function appendStreamingReply(
	items: TranscriptItem[],
	reply: SessionEntry,
	entryIndex: number,
	startedAt: number | null,
	bot?: Bot
): TranscriptItem[] {
	const rendered: RenderItem[] = [];
	collectAssistantMessageItems( rendered, reply, entryIndex, undefined, bot );
	const replyItems = rendered.filter( ( item ) => item.kind === 'assistant-text' );
	for ( let index = items.length - 1; index >= 0; index-- ) {
		const item = items[ index ];
		if ( item.kind === 'activity' && item.status === 'running' ) {
			if ( replyItems.length === 0 ) return items;
			const next = [ ...items ];
			next[ index ] = { ...item, items: [ ...item.items, ...replyItems ] };
			return next;
		}
	}
	// A reply can arrive immediately after a closed turn, before any other entries.
	return [
		...items,
		{
			kind: 'activity',
			key: `${ entryIndex }:activity`,
			status: 'running',
			startedAt,
			endedAt: null,
			items: replyItems,
		},
	];
}

// A queued reply and the saved transcript must show the same answers. Leave
// extra prose in chat if splitting it up would lose part of the message.
export function readQuestionAnswers( questions: AgentQuestionRenderItem[], text: string ) {
	const parsed = parseQuestionAnswers(
		text,
		questions.map( ( q ) => q.question )
	);
	const pairs = questions.flatMap( ( { question } ) =>
		parsed[ question ] ? [ { question, answer: parsed[ question ] } ] : []
	);
	if ( ! pairs.length || formatQuestionAnswers( pairs ) !== text ) return;
	return Object.fromEntries(
		questions.map( ( q ) => [ q.question, parsed[ q.question ] ?? SKIPPED_QUESTION ] )
	);
}

// Only fold a reply when its full contents can be shown with the original questions.
function foldQuestionReply(
	questions: AgentQuestionRenderItem[],
	entry: StudioCustomEntry< 'studio.user_prompt' >,
	sessionId: string
) {
	const data = entry.data;
	const target = questions.find( ( q ) => q.entryId && q.entryId === data?.reply?.entryId );
	if (
		! target ||
		target.confirmation ||
		! data?.text ||
		data.source !== 'prompt' ||
		data.reply?.sessionId !== sessionId ||
		data.attachments?.length ||
		data.visualAnnotations?.length ||
		data.checkpointError
	)
		return false;

	if (
		questions.length > 1 &&
		target === questions[ 0 ] &&
		questions.some( ( q ) => data.text.startsWith( q.question + ' → ' ) )
	) {
		const answers = readQuestionAnswers( questions, data.text );
		if ( ! answers ) return false;
		for ( const q of questions ) q.pickedLabel = answers[ q.question ];
	} else {
		target.pickedLabel = data.text;
	}
	target.answerEntryId = data.inputId ?? entry.id;
	return true;
}

export function entriesToRenderItems( entries: SessionEntry[], sessionId?: string ): RenderItem[] {
	// First pass: collect tool_call_id → tool_result pairings so each
	// `toolCall` row can render its output inline.
	const undone = new Set< string >();
	const resultsByToolCallId = new Map< string, NormalizedToolResult >();
	for ( const entry of entries ) {
		if ( isStudioCustomEntryOfType( entry, 'studio.gallery_undone' ) && entry.data?.id ) {
			undone.add( entry.data.id );
		}
		if ( entry.type !== 'message' ) continue;
		const message = ( entry as { message?: unknown } ).message as PiToolResultLike | undefined;
		if ( ! message || message.role !== 'toolResult' ) continue;
		const text = ( message.content ?? [] )
			.filter( ( b ) => b.type === 'text' && typeof b.text === 'string' )
			.map( ( b ) => b.text as string )
			.join( '\n' );
		resultsByToolCallId.set( message.toolCallId, {
			// Old transcripts embed media widget payload markers in screenshot
			// results; strip them from every tool's display text.
			text: stripMediaWidgetPayloadLines( text ).replace( ANSI_STYLE_SEQUENCE, '' ),
			isError: message.isError === true,
			diff: message.isError === true ? undefined : getToolResultDiff( message.details ),
			skill: message.isError === true ? undefined : getToolResultSkill( message.details ),
		} );
	}

	const items: RenderItem[] = [];
	const foldedReplies = new Set< SessionEntry >();
	const branchOrigin = getBranchOrigin( entries );
	// Whose replies these are, when they aren't Studio's.
	let bot: Bot | undefined;
	for ( let entryIndex = 0; entryIndex < entries.length; entryIndex += 1 ) {
		const entry = entries[ entryIndex ];
		if ( entry === branchOrigin && branchOrigin.data?.sessionId && branchOrigin.data.entryId ) {
			items.push( {
				kind: 'branch-origin',
				key: `${ entryIndex }:branch`,
				sessionId: branchOrigin.data.sessionId,
				entryId: branchOrigin.data.entryId,
			} );
			continue;
		}
		if ( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) {
			if ( foldedReplies.has( entry ) ) continue;
			const data = ( entry as StudioCustomEntry< 'studio.user_prompt' > ).data;
			if ( ! data || ( data.source !== 'prompt' && data.source !== 'steer' ) ) continue;
			const timestamp = getTimestamp( entry );
			const { attachments, source, previews } = imageReplyContent( data );
			if ( data.visualAnnotations?.length ) {
				// Each note shows its own images; the first bubble takes the rest.
				const noteImageIds = new Set(
					data.visualAnnotations.flatMap( ( annotation ) => annotation.imageIds ?? [] )
				);
				data.visualAnnotations.forEach( ( annotation, annotationIndex ) => {
					items.push( {
						kind: 'user-text',
						timestamp,
						entryId: annotationIndex
							? `${ data.inputId ?? entry.id }:annotation:${ annotationIndex }`
							: data.inputId ?? entry.id,
						reply: data.reply,
						key: `${ entryIndex }:annotation:${ annotationIndex }`,
						text: annotation.comment,
						replyPreview:
							annotation.imageIds?.map( ( id ) => previews?.get( id ) ).find( Boolean ) ?? source,
						attachments: attachments?.filter( ( attachment ) =>
							attachment.kind === 'image' && noteImageIds.has( attachment.id )
								? annotation.imageIds?.includes( attachment.id )
								: annotationIndex === 0
						),
						annotation,
						...( annotationIndex === 0 ? { checkpointError: data.checkpointError } : {} ),
					} );
				} );
				continue;
			}
			items.push( {
				kind: 'user-text',
				automation: data.automation?.name,
				timestamp,
				entryId: data.inputId ?? entry.id,
				reply: data.reply,
				key: `${ entryIndex }:user`,
				text: data.text,
				attachments,
				replyPreview: source,
				checkpointError: data.checkpointError,
			} );
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.bot_turn' ) ) {
			bot = entry.data?.bot;
			continue;
		}

		if ( entry.type === 'message' ) {
			collectAssistantMessageItems( items, entry, entryIndex, resultsByToolCallId, bot );
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.agent_question' ) ) {
			const batchStartIndex = entryIndex;
			const questions: AgentQuestionRenderItem[] = [];
			for (
				;
				entryIndex < entries.length &&
				isStudioCustomEntryOfType( entries[ entryIndex ], 'studio.agent_question' );
				entryIndex += 1
			) {
				const data = ( entries[ entryIndex ] as StudioCustomEntry< 'studio.agent_question' > ).data;
				if ( ! data ) {
					continue;
				}
				const entryId = entries[ entryIndex ].id;
				// Adjacent live requests can have identical questions.
				if (
					questions.length &&
					( data.confirmation ||
						questions[ 0 ].confirmation ||
						( entryId.startsWith( OPTIMISTIC_QUESTION_ID_PREFIX ) && entryId.endsWith( ':0' ) ) )
				) {
					break;
				}
				questions.push( {
					key: `${ entryIndex }:question`,
					entryId: entryId.startsWith( OPTIMISTIC_QUESTION_ID_PREFIX ) ? undefined : entryId,
					question: data.question,
					options: data.options,
					multiSelect: data.multiSelect,
					...( data.endsTurn ? { endsTurn: true } : {} ),
					pickedLabel: data.selectedLabel ?? resolveBatchedAnswerForQuestion( entries, entryIndex ),
					...( data.confirmation ? { confirmation: data.confirmation } : {} ),
				} );
			}
			entryIndex -= 1;
			if ( questions.length === 0 ) {
				continue;
			}
			if ( questions[ 0 ].endsTurn ) {
				for ( let i = entryIndex + 1; i < entries.length; i++ ) {
					const later = entries[ i ];
					if ( isStudioCustomEntryOfType( later, 'studio.agent_question' ) ) {
						for ( const q of questions ) q.answeredInChat = true;
						break;
					}
					if ( ! isStudioCustomEntryOfType( later, 'studio.user_prompt' ) ) continue;
					if ( sessionId && foldQuestionReply( questions, later, sessionId ) ) {
						foldedReplies.add( later );
					} else if ( ! questions.some( ( q ) => q.answerEntryId ) ) {
						for ( const q of questions ) q.answeredInChat = true;
						break;
					}
					if ( questions.length === 1 ) break;
				}
			}
			items.push( {
				kind: 'agent-question-batch',
				key: `${ batchStartIndex }:question-batch`,
				questions,
			} );
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.chat_artifact' ) ) {
			const data = ( entry as StudioCustomEntry< 'studio.chat_artifact' > ).data;
			// Guard against malformed persisted entries so one bad line can't
			// take down the whole transcript.
			if ( ! isStudioChatArtifactData( data ) ) {
				continue;
			}
			const widgets = data.widgets.filter(
				( widget ) =>
					isRenderableMediaWidget( widget ) ||
					isAdminLinkWidget( widget ) ||
					getNewChatOffer( widget )
			);
			if ( widgets.length > 0 ) {
				items.push( {
					kind: 'chat-artifact',
					key: `${ entryIndex }:chat-artifact`,
					artifactId: data.id,
					widgets,
				} );
			}
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.checkpoint_saving' ) ) {
			const data = ( entry as StudioCustomEntry< 'studio.checkpoint_saving' > ).data;
			if ( data?.siteId ) {
				items.push( {
					kind: 'checkpoint-saving',
					key: `${ entryIndex }:checkpoint`,
					siteId: data.siteId,
					first: data.first,
				} );
			}
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.tool_progress' ) ) {
			const text = ( entry as StudioCustomEntry< 'studio.tool_progress' > ).data?.message?.trim();
			if ( text ) {
				items.push( { kind: 'progress', key: `${ entryIndex }:progress`, text } );
			}
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
			const data = ( entry as StudioCustomEntry< 'studio.turn_closed' > ).data;
			if ( data?.galleryUpdate ) {
				const update = data.galleryUpdate;
				items.push( {
					kind: 'gallery-update',
					key: `${ entryIndex }:gallery-update`,
					update,
					undone: ( update.destinations ?? ( update.change ? [ update.change ] : [] ) )
						.map( ( change ) => change.id )
						.filter( ( id ) => undone.has( id ) ),
				} );
			}
			if ( data?.galleryImportFailed ) {
				items.push( {
					kind: 'error-marker',
					key: `${ entryIndex }:gallery-import`,
					message: __(
						'The edited image was saved in chat, but couldn’t be added to the Media Library.'
					),
				} );
			} else if ( data?.status === 'error' ) {
				items.push( {
					kind: 'error-marker',
					key: `${ entryIndex }:error`,
					message: ( data.errorMessage ?? '' ).replace( ANSI_STYLE_SEQUENCE, '' ),
					...( data.refusedBy && { refusedBy: data.refusedBy } ),
				} );
			}
			continue;
		}
	}

	return items;
}

function isAdminLinkArtifact( item: RenderItem ) {
	return item.kind === 'chat-artifact' && item.widgets.every( isAdminLinkWidget );
}

function getTimestamp( entry: SessionEntry | undefined ): number | null {
	const timestamp = entry ? Date.parse( entry.timestamp ) : NaN;
	return Number.isFinite( timestamp ) ? timestamp : null;
}

const entryIndexOf = ( item: RenderItem ) => Number.parseInt( item.key, 10 );

/**
 * Groups each turn beneath its elapsed-time header. Assistant messages, questions and
 * chat artifacts stay visible; only tool details collapse.
 */
export function entriesToTranscriptItems(
	entries: SessionEntry[],
	run: { running: boolean; startedAt: number | null; sessionId?: string } = {
		running: false,
		startedAt: null,
	}
): TranscriptItem[] {
	const items = entriesToRenderItems( entries, run.sessionId );
	const turns: Array< [ number, number ] > = [];
	let turnStart = 0;
	entries.forEach( ( entry, index ) => {
		if ( isPromptEntry( entry ) && index > turnStart ) {
			turns.push( [ turnStart, index ] );
			turnStart = index;
		}
		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
			turns.push( [ turnStart, index + 1 ] );
			turnStart = index + 1;
		}
	} );
	if ( turnStart < entries.length ) {
		turns.push( [ turnStart, entries.length ] );
	}

	// Items come in entry order and turns cover the entries end to end.
	let nextItem = 0;
	return turns.flatMap( ( [ start, end ], turnIndex ) => {
		const turnEntries = entries.slice( start, end );
		const turnItems: RenderItem[] = [];
		while ( nextItem < items.length && entryIndexOf( items[ nextItem ] ) < end ) {
			turnItems.push( items[ nextItem++ ] );
		}
		const prompt = turnEntries.find( isPromptEntry );
		const closed = turnEntries.find( ( entry ) =>
			isStudioCustomEntryOfType( entry, 'studio.turn_closed' )
		) as StudioCustomEntry< 'studio.turn_closed' > | undefined;
		const running = run.running && turnIndex === turns.length - 1 && ! closed;
		const worked = turnItems.some(
			( item ) => item.kind === 'tool-use' || item.kind === 'progress'
		);
		const visible = turnItems.flatMap( ( item ): Exclude< RenderItem, { kind: 'progress' } >[] => {
			if ( item.kind === 'progress' ) {
				return [];
			}
			if ( isAdminLinkArtifact( item ) ) {
				return [];
			}
			return [ item.kind === 'tool-use' && running ? { ...item, running } : item ];
		} );
		// Offered once, after the agent's closing message, because that's when it's ready.
		const adminLink = [ ...turnItems ].reverse().find( isAdminLinkArtifact );
		if ( adminLink && adminLink.kind !== 'progress' ) {
			visible.push( adminLink );
		}
		if (
			! worked &&
			! running &&
			! closed &&
			( ! prompt || ! visible.some( ( item ) => item.kind === 'assistant-text' ) )
		) {
			return visible;
		}
		const status = closed?.data?.status;
		const openingIndex = prompt ? start + turnEntries.indexOf( prompt ) : -1;
		const activityItems = visible.filter(
			( item ) =>
				( item.kind === 'user-text' && entryIndexOf( item ) !== openingIndex ) ||
				item.kind === 'tool-use' ||
				item.kind === 'agent-question-batch' ||
				item.kind === 'assistant-text' ||
				item.kind === 'chat-artifact'
		);
		const lastActivityItem = activityItems.at( -1 );
		if (
			lastActivityItem?.kind === 'assistant-text' &&
			prompt?.data?.checkpoint &&
			! running &&
			! lastActivityItem.streaming
		) {
			lastActivityItem.checkpoint = prompt.data.checkpoint;
		}
		const activityKeys = new Set( activityItems.map( ( item ) => item.key ) );
		const gallery = visible.find( ( item ) => item.kind === 'gallery-update' );
		if ( gallery?.update.destinations?.length ) activityKeys.add( gallery.key );
		const outside = visible.filter( ( item ) => ! activityKeys.has( item.key ) );
		const activity: TurnActivity = {
			kind: 'activity',
			items: activityItems,
			...( gallery?.update.destinations?.length && {
				gallery: {
					destinations: gallery.update.destinations,
					undone: gallery.undone,
					failed: gallery.update.failed,
				},
			} ),
			key: `${ start }:activity`,
			startedAt: ( running ? run.startedAt : null ) ?? getTimestamp( prompt ),
			endedAt: running ? null : getTimestamp( closed ?? turnEntries[ turnEntries.length - 1 ] ),
			status: running
				? 'running'
				: status === 'interrupted'
				? 'interrupted'
				: status === 'error' || status === 'max_turns'
				? 'error'
				: 'success',
		};
		const prompts = outside.filter( ( item ) => item.kind === 'user-text' );
		return [ ...prompts, activity, ...outside.filter( ( item ) => item.kind !== 'user-text' ) ];
	} );
}

// The running tool's latest progress, while it is the last thing in the transcript.
export function getProgressMessage( entries: SessionEntry[] ): string | null {
	const last = entries[ entries.length - 1 ];
	return last && isStudioCustomEntryOfType( last, 'studio.tool_progress' )
		? ( last as StudioCustomEntry< 'studio.tool_progress' > ).data?.message ?? null
		: null;
}

export function getSender( item: TranscriptItem | undefined ) {
	return item
		? item.kind === 'branch-origin'
			? 'marker'
			: item.kind === 'user-text'
			? 'user'
			: 'assistant'
		: undefined;
}

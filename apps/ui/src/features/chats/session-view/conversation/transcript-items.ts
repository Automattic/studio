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
	type StudioChatAttachmentSummary,
	type StudioCustomEntry,
} from '@studio/agent/protocol/sessions/entry-types';
import { resolveBatchedAnswerForQuestion } from '@studio/agent/protocol/sessions/question-answer';
import {
	getToolResultDiff,
	getToolResultSkill,
	type NormalizedToolResult,
} from '@studio/agent/protocol/tools';
import { OPTIMISTIC_QUESTION_ID_PREFIX } from '@/data/agent-runs/store';
import { isStreamingReply } from '@/data/agent-runs/streaming-reply';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';

export interface AgentQuestionRenderItem {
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
			separatorAt?: number;
			entryId?: string;
			reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
			key: string;
			text: string;
			attachments?: StudioChatAttachmentSummary[];
			annotation?: StudioVisualAnnotationSummary;
			checkpointError?: string;
	  }
	| {
			kind: 'assistant-text';
			checkpoint?: { siteId: string; id: string };
			entryId?: string;
			key: string;
			text: string;
			messageText: string;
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
	| { kind: 'progress'; key: string; text: string }
	| { kind: 'error-marker'; key: string; message: string };

// A turn’s collapsible activity and elapsed time.
export interface TurnActivity {
	kind: 'activity';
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
	id?: string;
	name?: string;
	arguments?: Record< string, unknown >;
}

interface PiAssistantMessageLike {
	role: 'assistant';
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

function collectAssistantMessageItems(
	items: RenderItem[],
	entry: SessionEntry,
	entryIndex: number,
	resultsByToolCallId?: Map< string, NormalizedToolResult >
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

	message.content.forEach( ( block, blockIndex ) => {
		if ( block.type === 'text' && typeof block.text === 'string' ) {
			const text = block.text.trim();
			if ( text ) {
				items.push( {
					kind: 'assistant-text',
					entryId:
						isStreamingReply( entry ) || 'pendingPersistence' in entry ? undefined : entry.id,
					key: `${ entryIndex }:${ blockIndex }:text`,
					text,
					messageText: fullMessageText,
					copyText: block === lastTextBlock ? fullMessageText : undefined,
					streaming: isStreamingReply( entry ) || undefined,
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
	startedAt: number | null
): TranscriptItem[] {
	const rendered: RenderItem[] = [];
	collectAssistantMessageItems( rendered, reply, entryIndex );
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

export function entriesToRenderItems( entries: SessionEntry[] ): RenderItem[] {
	// First pass: collect tool_call_id → tool_result pairings so each
	// `toolCall` row can render its output inline.
	const resultsByToolCallId = new Map< string, NormalizedToolResult >();
	for ( const entry of entries ) {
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
	const branchOrigin = getBranchOrigin( entries );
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
			const data = ( entry as StudioCustomEntry< 'studio.user_prompt' > ).data;
			if ( ! data || ( data.source !== 'prompt' && data.source !== 'steer' ) ) continue;
			if ( data.visualAnnotations?.length ) {
				// Each note shows its own images; the first bubble takes the rest.
				const noteImageIds = new Set(
					data.visualAnnotations.flatMap( ( annotation ) => annotation.imageIds ?? [] )
				);
				data.visualAnnotations.forEach( ( annotation, annotationIndex ) => {
					items.push( {
						kind: 'user-text',
						entryId: annotationIndex
							? `${ data.inputId ?? entry.id }:annotation:${ annotationIndex }`
							: data.inputId ?? entry.id,
						reply: data.reply,
						key: `${ entryIndex }:annotation:${ annotationIndex }`,
						text: annotation.comment,
						attachments: data.attachments?.filter( ( attachment ) =>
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
				entryId: data.inputId ?? entry.id,
				reply: data.reply,
				key: `${ entryIndex }:user`,
				text: data.text,
				attachments: data.attachments,
				checkpointError: data.checkpointError,
			} );
			continue;
		}

		if ( entry.type === 'message' ) {
			collectAssistantMessageItems( items, entry, entryIndex, resultsByToolCallId );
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
				// A confirmation card stands on its own, never in a batch of questions.
				if ( questions.length && ( data.confirmation || questions[ 0 ].confirmation ) ) {
					break;
				}
				const entryId = entries[ entryIndex ].id;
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
				const next = entries
					.slice( entryIndex + 1 )
					.find( ( later ) => isStudioCustomEntryOfType( later, 'studio.user_prompt' ) );
				const repliedTo = next?.data?.reply?.entryId;
				if ( next && ! questions.some( ( question ) => question.entryId === repliedTo ) ) {
					for ( const question of questions ) question.answeredInChat = true;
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

		if ( isStudioCustomEntryOfType( entry, 'studio.tool_progress' ) ) {
			const text = ( entry as StudioCustomEntry< 'studio.tool_progress' > ).data?.message?.trim();
			if ( text ) {
				items.push( { kind: 'progress', key: `${ entryIndex }:progress`, text } );
			}
			continue;
		}

		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) {
			const data = ( entry as StudioCustomEntry< 'studio.turn_closed' > ).data;
			if ( data?.status === 'error' ) {
				items.push( {
					kind: 'error-marker',
					key: `${ entryIndex }:error`,
					message: ( data.errorMessage ?? '' ).replace( ANSI_STYLE_SEQUENCE, '' ),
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
const CHAT_BREAK_MS = 15 * 60_000;

// A tool call confirms receipt until the agent replies visibly.
export function getReadReceipt( items: TranscriptItem[], entries: SessionEntry[] ) {
	let readAt: number | null = null;
	for ( let i = items.length - 1; i >= 0; i-- ) {
		const row = items[ i ];
		const parts = row.kind === 'activity' ? row.items : [ row ];
		for ( let j = parts.length - 1; j >= 0; j-- ) {
			const item = parts[ j ];
			if ( item.kind === 'branch-origin' ) return;
			if ( item.kind === 'user-text' ) {
				const sentAt = getTimestamp( entries[ entryIndexOf( item ) ] );
				if ( sentAt === null || readAt === null || readAt < sentAt ) return;
				return { key: item.key, readAt };
			}
			if (
				item.kind === 'assistant-text' ||
				item.kind === 'chat-artifact' ||
				item.kind === 'agent-question-batch'
			)
				return;
			if ( item.kind === 'tool-use' ) {
				readAt = getTimestamp( entries[ entryIndexOf( item ) ] );
			}
		}
	}
}

/**
 * Groups each turn beneath its elapsed-time header. Assistant messages, questions and
 * chat artifacts stay visible; only tool details collapse.
 */
export function entriesToTranscriptItems(
	entries: SessionEntry[],
	run: { running: boolean; startedAt: number | null } = { running: false, startedAt: null }
): TranscriptItem[] {
	const items = entriesToRenderItems( entries );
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
	let lastPrompt: number | null = null;
	let lastActivity: number | null = null;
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
		// A long run is not a break in the conversation. Count idle time from
		// its end, and keep a batch of notes under a single timestamp.
		const sentAt = getTimestamp( prompt );
		const first = turnItems[ 0 ];
		if ( sentAt !== null && first?.kind === 'user-text' ) {
			if (
				lastPrompt === null ||
				new Date( lastPrompt ).toDateString() !== new Date( sentAt ).toDateString() ||
				( lastActivity !== null && sentAt - lastActivity >= CHAT_BREAK_MS )
			) {
				first.separatorAt = sentAt;
			}
			lastPrompt = sentAt;
		}
		const last = turnItems.at( -1 );
		if ( last )
			lastActivity =
				getTimestamp( closed ) ?? getTimestamp( entries[ entryIndexOf( last ) ] ) ?? sentAt;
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
		const outside = visible.filter( ( item ) => ! activityKeys.has( item.key ) );
		const activity: TurnActivity = {
			kind: 'activity',
			items: activityItems,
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

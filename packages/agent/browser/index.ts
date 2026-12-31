import {
	Agent,
	type AgentEvent,
	type AgentMessage,
	type AgentTool,
} from '@earendil-works/pi-agent-core';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import { chatMediaContext } from '@studio/agent/core/chat-media';
import { prepareLiveGalleryEdit, type LiveGalleryEdit } from '@studio/agent/core/live-gallery-edit';
import { PendingWork, runWithPendingWork } from '@studio/agent/core/pending-work';
import { buildSystemPrompt, buildTurnContext } from '@studio/agent/core/system-prompt';
import { getPayloadLimitViolation } from '@studio/agent/core/tool-safety';
import { bindConversationTools, SITE_TOOL_DEFINITIONS } from '@studio/agent/core/tools';
import { getAgentEndFailure } from '@studio/agent/protocol/errors';
import {
	findLastAssistant,
	getEmptyStopContinuation,
	getLengthStopContinuation,
	getLengthStopError,
	isEmptyStop,
	isLengthStop,
	MAX_EMPTY_STOP_CONTINUES,
	MAX_LENGTH_STOP_CONTINUES,
	withLengthStopError,
} from '@studio/agent/protocol/session-events';
import { DEFAULT_THINKING_LEVEL } from '@studio/agent/protocol/thinking';
import { compactionSummaryMessage, createCompactor } from './compaction';
import { createFileTools } from './file-tools';
import { createStreamFn } from './models';
import type { Message } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { createCompleter } from '@studio/agent/core/completion';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AnyStudioAgentTool } from '@studio/agent/core/tools/define-tool';
import type { AskUserHandler, ShowQuestionsHandler, SiteInfo } from '@studio/agent/core/types';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { UserSkill } from '@studio/common/lib/user-skills';
import type { AgentClient, AiConnection, LiveSiteAccess, ThinkingLevel } from '@studio/providers';

export { undoGalleryEdit } from '@studio/agent/core/gallery-references';

const TURN_CONTEXT_TYPE = 'studio.turn_context';
const EMPTY_STOP_CONTINUE_TYPE = 'studio.empty_stop_continue';
const LENGTH_STOP_CONTINUE_TYPE = 'studio.length_stop_continue';
const NO_ACTIVE_SITE = '<studio-context>\nNo site is active.\n</studio-context>';

// An entry before the store gives it its id, parent and time.
type NewEntry =
	| { type: 'message'; message: AgentMessage }
	| { type: 'custom_message'; customType: string; content: string; display: boolean }
	| { type: 'compaction'; summary: string; firstKeptEntryId: string; tokensBefore: number };

// The agent's events, as the Node runtime emits them: `agent_end` says whether the turn goes on.
type BrowserAgentEvent = AgentEvent | ( AgentEvent & { willRetry: boolean } );

export interface BrowserAgentTurnConfig {
	// The conversation the turn belongs to, for the model proxy and Tracks.
	sessionId: string;
	prompt: string;
	images?: StudioChatImage[];
	liveGalleryEdit?: LiveGalleryEdit;
	// The conversation so far, as the session store keeps it, oldest first.
	entries: SessionEntry[];
	// Records an entry the turn adds to the conversation, and resolves with its id.
	append( entry: NewEntry ): Promise< string >;
	// The model to run on, as the provider serving it connects to it.
	ai: AiConnection;
	// The model that designs a site; the turn's own without one.
	designAi?: AiConnection;
	thinking?: ThinkingLevel;
	activeSite?: SiteInfo | null;
	userInstructions?: string;
	userSkills?: UserSkill[];
	autoMode?: boolean;
	// Where the user talks to Studio Code from (`@studio/agent/core/clients`).
	client?: AgentClient;
	onAskUser?: AskUserHandler;
	onShowQuestions?: ShowQuestionsHandler;
	onEvent( event: BrowserAgentEvent ): void;
}

export interface BrowserAgentTurnHandle {
	// Settles when the turn ends: with the model's failure, if it reported one.
	result: Promise< { failure?: string } >;
	interrupt(): void;
	steer( text: string, images?: StudioChatImage[] ): boolean;
}

// A message Studio adds to the conversation, which the store keeps as a `custom_message` entry
// and the model reads as the user's.
const customTypes = new WeakMap< object, string >();

// Only messages delivered in this turn own uploads. History and undelivered
// corrections must never publish images.
const uploads = new WeakMap< object, StudioChatImage[] >();

function userMessage( text: string, images: StudioChatImage[] = [] ): Message {
	const message: Message = {
		role: 'user',
		content: [
			{ type: 'text', text },
			...images.map( ( image ) => ( {
				type: 'image' as const,
				data: image.dataBase64,
				mimeType: image.mimeType,
			} ) ),
		],
		timestamp: Date.now(),
	};
	if ( images.length ) uploads.set( message, images );
	return message;
}

function customMessage( customType: string, content: string ): Message {
	const message: Message = {
		role: 'user',
		content: [ { type: 'text', text: content } ],
		timestamp: Date.now(),
	};
	customTypes.set( message, customType );
	return message;
}

function textOf( message: AgentMessage ): string {
	const { content } = message as { content: string | { type: string; text?: string }[] };
	return typeof content === 'string'
		? content
		: content.map( ( part ) => part.text ?? '' ).join( '' );
}

// The message as the apps see it: Studio's own additions carry their type, not the user's role.
function shown( message: AgentMessage ): AgentMessage {
	const customType = customTypes.get( message );
	return customType
		? ( {
				role: 'custom',
				customType,
				content: textOf( message ),
				display: false,
				timestamp: ( message as Message ).timestamp,
		  } as unknown as AgentMessage )
		: message;
}

function shownEvent( event: AgentEvent ): AgentEvent {
	if ( event.type === 'agent_end' ) {
		return { ...event, messages: event.messages.map( shown ) };
	}
	return 'message' in event && event.message
		? ( { ...event, message: shown( event.message ) } as AgentEvent )
		: event;
}

// The model's history with the id of the entry behind each message: everything since the latest
// compaction, after its summary. The prompt and tools lead each turn anew, so stored system
// messages are left out.
function historyFromEntries( entries: SessionEntry[] ): { messages: Message[]; ids: string[] } {
	const compactionIndex = entries.map( ( entry ) => entry.type ).lastIndexOf( 'compaction' );
	const compaction =
		compactionIndex < 0
			? undefined
			: ( entries[ compactionIndex ] as SessionEntry & {
					summary: string;
					firstKeptEntryId: string;
			  } );
	const firstKept = compaction
		? entries.findIndex( ( entry ) => entry.id === compaction.firstKeptEntryId )
		: 0;
	const messages: Message[] = compaction ? [ compactionSummaryMessage( compaction.summary ) ] : [];
	const ids: string[] = compaction ? [ compaction.id ] : [];
	for ( const entry of entries.slice( firstKept >= 0 ? firstKept : compactionIndex + 1 ) ) {
		if ( entry.type === 'message' && entry.message.role !== 'system' ) {
			messages.push( entry.message as Message );
			ids.push( entry.id );
		} else if ( entry.type === 'custom_message' ) {
			messages.push( customMessage( entry.customType, textOf( entry as never ) ) );
			ids.push( entry.id );
		}
	}
	return { messages, ids };
}

function lastTurnContext( messages: Message[] ): string | undefined {
	const stated = [ ...messages ]
		.reverse()
		.find( ( message ) => customTypes.get( message ) === TURN_CONTEXT_TYPE );
	return stated && textOf( stated );
}

// Whether the site preview shows a page from before a change the turn made.
interface PreviewState {
	stale: boolean;
}

// Runs a tool as the Node runtime does: within the payload limits, with the work other tools
// left running (see runWithPendingWork), and noting what the preview no longer shows.
function toAgentTool(
	tool: AnyStudioAgentTool,
	pendingWork: PendingWork,
	preview: PreviewState
): AgentTool {
	return {
		...( tool as unknown as AgentTool ),
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			const violation = getPayloadLimitViolation( tool.name, params );
			if ( violation ) {
				throw new Error( violation );
			}
			const result = await runWithPendingWork(
				{ settles: tool.settlesPendingWork, pendingWork },
				async () => ( {
					details: undefined,
					...( await tool.execute( toolCallId, params as never, signal, onUpdate ) ),
				} )
			);
			if ( tool.name === 'refresh_browser' ) {
				preview.stale = false;
			} else if ( ! tool.annotations?.readOnlyHint && ! tool.readsOnly?.( params as never ) ) {
				preview.stale = true;
			}
			return result;
		},
	};
}

async function runTurn(
	host: StudioAgentHost,
	pendingWork: PendingWork,
	config: BrowserAgentTurnConfig,
	live: LiveSiteAccess,
	onAgent: ( agent: Agent ) => void,
	isInterrupted: () => boolean
): Promise< { failure?: string } > {
	const { ai, designAi = ai } = config;
	const { model } = ai;
	const visionEnabled = model.input.includes( 'image' );
	const declinedActions = new Set< string >();
	const streamFn = createStreamFn( config.ai );
	const toolHost = {
		...host,
		completer: async () => createCompleter( designAi, createStreamFn( designAi ) ),
	};
	const tools = [
		...bindConversationTools( SITE_TOOL_DEFINITIONS, toolHost, {
			imageGeneration: Boolean( await host.imageGenerator?.() ),
			visionEnabled,
			onAskUser: config.onAskUser,
			declinedActions,
			onShowQuestions: config.onShowQuestions,
			autoMode: config.autoMode,
			unlaunchedPreview: config.activeSite?.unlaunchedPreview,
			tracks: getAiTracksIdentity( config.sessionId ),
			userSkills: config.userSkills,
			liveSite: live,
		} ),
		...createFileTools( live, host ),
	];
	const systemPrompt = buildSystemPrompt( {
		userInstructions: config.userInstructions,
		tools: tools.map( ( tool ) => ( { name: tool.name, promptSnippet: tool.promptSnippet } ) ),
		client: config.client,
	} );

	const history = historyFromEntries( config.entries );
	// The entry behind each of the agent's messages, after the system message that leads them.
	const ids = history.ids;
	const preview: PreviewState = { stale: false };
	const compactor = createCompactor( model, streamFn, async ( compaction, kept ) => {
		const firstKeptEntryId = ids[ ids.length - kept ];
		if ( firstKeptEntryId ) {
			await config.append( { type: 'compaction', ...compaction, firstKeptEntryId } );
		}
	} );
	const agent = new Agent( {
		initialState: {
			systemPrompt,
			model,
			thinkingLevel: config.thinking ?? DEFAULT_THINKING_LEVEL,
			tools: tools.map( ( tool ) => toAgentTool( tool, pendingWork, preview ) ),
			messages: history.messages,
		},
		streamFn,
		transformContext: compactor.transform,
		sessionId: config.sessionId,
	} );
	onAgent( agent );
	// Interrupted before the agent existed to abort.
	if ( isInterrupted() ) {
		return {};
	}

	let finalEvent: AgentEvent | undefined;
	let emptyStopContinues = 0;
	let continuation: string | undefined;
	let lengthStops = 0;
	let lengthStopContinues = 0;
	let continueAfterLengthStop = false;
	let lengthStopFailed = false;
	agent.subscribe( async ( event ) => {
		if ( event.type === 'message_start' && event.message.role === 'user' ) {
			declinedActions.clear();
			const images = uploads.get( event.message );
			if ( images && Array.isArray( event.message.content ) ) {
				uploads.delete( event.message );
				const media = await chatMediaContext( { host, liveSite: live }, config.activeSite, images );
				if ( media ) event.message.content.push( { type: 'text', text: media } );
			}
		}
		if ( event.type === 'message_end' && event.message.role === 'assistant' ) {
			if ( ! isLengthStop( event.message ) ) {
				lengthStops = 0;
				lengthStopContinues = 0;
			} else if ( ++lengthStops > MAX_LENGTH_STOP_CONTINUES ) {
				lengthStopFailed = true;
				agent.abort();
			}
		}
		if ( event.type === 'message_end' && event.message.role !== 'system' ) {
			const customType = customTypes.get( event.message );
			ids.push(
				await config.append(
					customType
						? {
								type: 'custom_message',
								customType,
								content: textOf( event.message ),
								display: false,
						  }
						: { type: 'message', message: event.message }
				)
			);
		}
		if ( event.type !== 'agent_end' ) {
			config.onEvent( shownEvent( event ) );
			return;
		}
		const lastAssistant = findLastAssistant( event.messages );
		if (
			lengthStopFailed ||
			( isLengthStop( lastAssistant ) && lengthStopContinues >= MAX_LENGTH_STOP_CONTINUES )
		) {
			const failed = withLengthStopError( event, getLengthStopError() );
			finalEvent = failed;
			config.onEvent( { ...shownEvent( failed ), willRetry: false } );
			return;
		}
		continueAfterLengthStop =
			! isInterrupted() &&
			lengthStopContinues < MAX_LENGTH_STOP_CONTINUES &&
			isLengthStop( lastAssistant );
		const willRetry =
			continueAfterLengthStop ||
			( ! isInterrupted() &&
				emptyStopContinues < MAX_EMPTY_STOP_CONTINUES &&
				isEmptyStop( lastAssistant ) );
		if ( continueAfterLengthStop ) {
			continuation = getLengthStopContinuation();
		} else if ( willRetry ) {
			continuation = getEmptyStopContinuation( lastAssistant );
		}
		finalEvent = event;
		config.onEvent( { ...shownEvent( event ), willRetry } );
	} );

	// The turn's context comes with its prompt when it differs from the one the conversation last
	// stated, also when compaction summed that one up.
	const stated = lastTurnContext( history.messages );
	// A site's own agent has its own tools and knows its site, so it gets only the user's words.
	const context = config.ai.stream
		? ''
		: buildTurnContext( {
				activeSite: config.activeSite,
				liveSite: { path: live.path, drafts: live.drafts },
		  } ) || ( stated ? NO_ACTIVE_SITE : '' );
	await agent.prompt( [
		...( context && context !== stated ? [ customMessage( TURN_CONTEXT_TYPE, context ) ] : [] ),
		userMessage( config.prompt, config.images ),
	] );
	while ( continuation && ! isInterrupted() && ! lengthStopFailed ) {
		const message = continuation;
		continuation = undefined;
		if ( continueAfterLengthStop ) {
			continueAfterLengthStop = false;
			lengthStopContinues++;
			await agent.prompt( customMessage( LENGTH_STOP_CONTINUE_TYPE, message ) );
			continue;
		}
		emptyStopContinues++;
		await agent.prompt( customMessage( EMPTY_STOP_CONTINUE_TYPE, message ) );
	}
	if ( lengthStopFailed && finalEvent?.type === 'agent_end' ) {
		finalEvent = withLengthStopError( finalEvent, getLengthStopError() );
	}
	await pendingWork.settle();
	if ( preview.stale ) {
		host.ui?.reloadPreview();
	}
	const failure = finalEvent ? getAgentEndFailure( finalEvent as never ) : null;
	return failure ? { failure: failure.message } : {};
}

// Work tools leave running reports with a later tool result, also in the
// conversation's next turn, so it is kept per conversation.
const pendingWorkBySession = new Map< string, PendingWork >();

/**
 * Studio Code where there is no Node, in a browser: the tools, skills and system prompt of
 * `createAgent`, with pi-agent-core's loop calling the model from the page, on a site the host
 * opens on its server. The app stores the conversation, in the entries the Node runtime writes,
 * and passes it in with each turn.
 */
export function createBrowserAgent( { host }: { host: StudioAgentHost } ) {
	return {
		runTurn( config: BrowserAgentTurnConfig ): BrowserAgentTurnHandle {
			const pendingWork = pendingWorkBySession.get( config.sessionId ) ?? new PendingWork();
			pendingWorkBySession.set( config.sessionId, pendingWork );
			let agent: Agent | undefined;
			let interrupted = false;
			const run = async () => {
				const remoteSite = config.activeSite?.remoteSite;
				const live = remoteSite ? await host.openLiveSite?.( remoteSite ) : undefined;
				if ( ! live ) {
					throw new Error( 'This chat has no site it can work on.' );
				}
				let photo: Awaited< ReturnType< typeof prepareLiveGalleryEdit > >;
				try {
					photo = await prepareLiveGalleryEdit(
						{ host, liveSite: live },
						config.images,
						config.liveGalleryEdit
					);
					const result = await runTurn(
						host,
						pendingWork,
						photo ? { ...config, prompt: config.prompt + '\n\n' + photo.prompt } : config,
						live,
						( created ) => ( agent = created ),
						() => interrupted
					);
					if ( ! interrupted && result.failure === undefined ) await photo?.finish();
					return result;
				} finally {
					await photo?.cleanup();
					await live.close().catch( () => undefined );
				}
			};
			return {
				result: run().finally( () => {
					if ( pendingWork.isIdle() ) {
						pendingWorkBySession.delete( config.sessionId );
					}
				} ),
				interrupt() {
					interrupted = true;
					agent?.abort();
				},
				steer( text, images = [] ) {
					if ( ! agent || interrupted ) {
						return false;
					}
					agent.steer( userMessage( text, images ) );
					return true;
				},
			};
		},
	};
}

export { setPlatform } from '@studio/agent/core/platform';
export { fromBase64, toBase64 } from '@studio/agent/core/bytes';
export { posixPath } from '@studio/agent/core/posix-path';
export { decodePageJobData, encodePageJobData } from '@studio/agent/core/page-jobs';
export type { StudioAgentHost } from '@studio/agent/core/host';
export type { AskUserQuestion, SiteInfo } from '@studio/agent/core/types';

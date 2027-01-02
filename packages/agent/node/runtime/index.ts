import '@studio/agent/node/platform';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { type AgentMessage, type AgentTool } from '@earendil-works/pi-agent-core';
import {
	isContextOverflow,
	type Credential,
	type CredentialInfo,
	type CredentialStore,
} from '@earendil-works/pi-ai';
import { MIN_ANSWER_TOKENS } from '@earendil-works/pi-ai/api/simple-options';
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate';
import {
	createAgentSession,
	createBashTool,
	createEditTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	createReadTool,
	createToolSearchExtension,
	createWriteTool,
	DefaultResourceLoader,
	ModelRuntime,
	SettingsManager,
	type AgentSession,
	type AgentSessionEvent,
	type SessionManager,
	type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { readSkillsForAgent } from '@studio/common/lib/global-skills';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import { type UserSkill } from '@studio/common/lib/user-skills';
import { readAgentAutoMode } from '@studio/common/lib/user-settings/user-preferences';
import { getSiteEmailDirectory } from '@studio/common/sites/site-email-path';
import { type TSchema } from 'typebox';
import { withDesignSystemPreview } from '@studio/agent/node/design-system-preview';
import { chatMediaContext } from '@studio/agent/core/chat-media';
import { prepareLiveGalleryEdit, type LiveGalleryEdit } from '@studio/agent/core/live-gallery-edit';
import { getFileToolPrompt } from '@studio/agent/core/file-tool-prompts';
import { readGlobalInstructions } from '@studio/agent/node/global-instructions';
import { createConnectionStream } from '@studio/agent/core/models';
import {
	getPendingWork,
	runWithPendingWork,
	type PendingWork,
} from '@studio/agent/core/pending-work';
import { createResultNotes } from '@studio/agent/node/result-notes';
import { withBlockMarkupReview } from '@studio/agent/core/block-markup-review';
import { createCallOrder, type CallOrder } from '@studio/agent/node/runtime/call-order';
import { aliasPythonInShell } from '@studio/agent/node/runtime/python-alias';
import { createLiveFileTools, serverPath } from '@studio/agent/node/runtime/live-file-tools';
import { findActiveSiteDesign, readSiteFacts } from '@studio/agent/node/site-facts';
import {
	buildSystemPrompt,
	buildTurnContext,
	type SiteBot,
	type ToolPromptContribution,
} from '@studio/agent/core/system-prompt';
import { applyToolPolicy } from '@studio/agent/core/tool-policy';
import { isUnpickedStudioTool } from '@studio/common/sites/bot-tools';
import { assertToolCallAllowed } from '@studio/agent/node/tool-safety';
import { resolveConversationTools } from '@studio/agent/node/tools';
import { createSiteBotTools } from '@studio/agent/node/tools/site-bot-tools';
import {
	findLastAssistant,
	getAgentEndTurnResult,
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
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AnyStudioAgentTool } from '@studio/agent/core/tools/define-tool';
import type { AskUserHandler, ShowQuestionsHandler, SiteInfo } from '@studio/agent/core/types';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { AgentClient, AiConnection, LiveSiteAccess, ThinkingLevel } from '@studio/providers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AgentToolAny = AgentTool< any >;
type ProviderConfigInput = Parameters< ModelRuntime[ 'registerProvider' ] >[ 1 ];

const EMPTY_STOP_CONTINUE_TYPE = 'studio.empty_stop_continue';
const LENGTH_STOP_CONTINUE_TYPE = 'studio.length_stop_continue';
const STUDIO_COMPACTION_SETTINGS = {
	enabled: true,
	reserveTokens: 16_384,
	keepRecentTokens: 20_000,
};

// What pi leaves out of the window for the reply: its safety margin, which it doesn't export, and
// the smallest reply.
const REPLY_TOKENS = 4096 + MIN_ANSWER_TOKENS;

/**
 * The compaction settings for an exact window, given the tokens the system prompt and tools take:
 * the conversation's share of what a request holds sets them where today's sizes don't fit, so
 * compaction starts once the conversation fills half its share, and keeps a quarter of it, so a
 * request after compacting still fits.
 */
function getCompactionSettings( contextWindow: number, baseTokens: number ) {
	const share = Math.max( 0, contextWindow - baseTokens - REPLY_TOKENS );
	return {
		...STUDIO_COMPACTION_SETTINGS,
		reserveTokens: Math.min(
			STUDIO_COMPACTION_SETTINGS.reserveTokens,
			Math.floor( share / 2 ) + REPLY_TOKENS
		),
		keepRecentTokens: Math.min(
			STUDIO_COMPACTION_SETTINGS.keepRecentTokens,
			Math.max( 1, Math.floor( share / 4 ) )
		),
	};
}

type AgentEndEvent = Extract< AgentSessionEvent, { type: 'agent_end' } >;

/**
 * On a connection whose window is exact, a turn that ends on a context overflow ends with the
 * connection's words, in place of pi's or the server's. pi ends a run on an overflow before it
 * compacts the conversation to retry it, so that end isn't final until the compaction is: a retry
 * ends the turn itself, a compaction that fails for another reason, such as a server that stopped
 * answering, ends the turn with that failure, and one the user stopped ends it as interrupted.
 */
function createOverflowEnding( ai: AiConnection ) {
	const words = ai.exactContextWindow?.overflowMessage;
	let pending: AgentEndEvent | undefined;
	let compacting = false;

	// The overflowed run's end, final: with `errorMessage`, or as interrupted without one.
	const end = ( event: AgentEndEvent, errorMessage?: string ): AgentEndEvent => {
		const last = findLastAssistant( event.messages );
		const ending =
			errorMessage === undefined
				? { stopReason: 'aborted' as const, errorMessage: undefined }
				: { errorMessage };
		return {
			...event,
			willRetry: false,
			messages: event.messages.map( ( message ) =>
				message === last ? { ...last, ...ending } : message
			),
		};
	};

	return {
		handle( event: AgentSessionEvent ): AgentSessionEvent[] {
			if ( ! words ) {
				return [ event ];
			}
			if ( event.type === 'agent_end' && ! event.willRetry ) {
				const last = findLastAssistant( event.messages );
				if ( last && isContextOverflow( last ) ) {
					pending = event;
					return [ { ...event, willRetry: true } ];
				}
			}
			if ( event.type === 'compaction_start' && event.reason === 'overflow' ) {
				compacting = true;
			}
			if ( event.type !== 'compaction_end' || event.reason !== 'overflow' || ! pending ) {
				return [ event ];
			}
			const overflowed = pending;
			const summaryFailed = compacting;
			compacting = false;
			pending = undefined;
			if ( event.willRetry ) {
				return [ event ];
			}
			if ( event.aborted ) {
				return [ event, end( overflowed ) ];
			}
			const last = findLastAssistant( overflowed.messages )!;
			const failure =
				summaryFailed &&
				event.errorMessage &&
				! isContextOverflow( { ...last, errorMessage: event.errorMessage } )
					? event.errorMessage
					: words;
			return [ { ...event, errorMessage: undefined }, end( overflowed, failure ) ];
		},
		/** The end of a turn pi left on an overflow without compacting it, or that was interrupted. */
		flush( interrupted: boolean ): AgentSessionEvent[] {
			const overflowed = pending;
			pending = undefined;
			return overflowed ? [ end( overflowed, interrupted ? undefined : words ) ] : [];
		},
	};
}

export interface StudioAgentTurnConfig {
	prompt: string;
	images?: StudioChatImage[];
	liveGalleryEdit?: LiveGalleryEdit;
	session: SessionManager;
	// The model to run on, as the provider serving it connects to it.
	ai: AiConnection;
	// How much the model thinks; without it, Studio's default.
	thinking?: ThinkingLevel;
	activeSite?: SiteInfo | null;
	// The bot that answers in Multiplayer mode.
	bot?: SiteBot;
	// Where the user talks to Studio Code from (`@studio/agent/core/clients`).
	client?: AgentClient;
	onAskUser?: AskUserHandler;
	// Shows AskUserQuestion's questions in the chat, which ends the turn; see `ConversationToolsOptions`.
	onShowQuestions?: ShowQuestionsHandler;
	// Nobody is there to answer `onAskUser` in this turn, which then only records what is asked.
	unattended?: boolean;
	onEvent: ( event: AgentSessionEvent ) => void;
	// The turn starts and stops signing in to the live site it works on, before the agent starts. A
	// turn that reuses a connection an earlier one left open doesn't.
	onConnecting?: ( connecting: boolean ) => void;
}

interface ResolvedStudioAgentTurnConfig extends StudioAgentTurnConfig {
	declinedActions: Set< string >;
	host: StudioAgentHost;
}

export interface StudioAgentTurnHandle {
	result: Promise< void >;
	interrupt(): Promise< void >;
	steer( text: string, images?: StudioChatImage[] ): Promise< boolean >;
	/** Whether `name` is one of the turn's registered tools, not a name the model made up. */
	hasTool( name: string ): boolean;
}

export function runStudioAgentTurn(
	host: StudioAgentHost,
	config: StudioAgentTurnConfig
): StudioAgentTurnHandle {
	const controller = new AbortController();
	let activeSession: AgentSession | undefined;
	const steering: StudioChatImage[][] = [];
	let resolveReady!: () => void;
	let ready = new Promise< void >( ( resolve ) => {
		resolveReady = resolve;
	} );
	const resolvedConfig: ResolvedStudioAgentTurnConfig = {
		...config,
		host,
		declinedActions: new Set(),
	};

	if ( ! fs.existsSync( host.sitesRoot ) ) {
		fs.mkdirSync( host.sitesRoot, { recursive: true } );
	}

	const result = runAgentSessionTurn( resolvedConfig, controller, steering, ( session ) => {
		activeSession = session;
		resolveReady();
	} );

	return {
		result,
		steer( text, images = [] ) {
			// Pi delivers queued user messages in submission order.
			const delivered = ready.then( async () => {
				if ( ! activeSession || controller.signal.aborted ) return false;
				steering.push( images );
				try {
					const status = await activeSession.steer(
						text,
						images.map( ( image ) => ( {
							type: 'image' as const,
							mimeType: image.mimeType,
							data: image.dataBase64,
						} ) )
					);
					if ( status === 'handled' ) {
						steering.pop();
						return false;
					}
				} catch ( error ) {
					steering.pop();
					throw error;
				}
				return true;
			} );
			ready = delivered.then(
				() => undefined,
				() => undefined
			);
			return delivered;
		},
		async interrupt() {
			controller.abort();
			await activeSession?.abort();
		},
		hasTool( name ) {
			return activeSession?.getAllTools().some( ( tool ) => tool.name === name ) ?? false;
		},
	};
}

// Synthesize a pi `agent_end` event with a single error assistant message.
// Used for failures the runtime catches before pi's own `agent_end` fires
// (abort during pre-flight, exceptions out of the agent loop). Downstream consumers read `stopReason`/`errorMessage` from
// the last assistant message — same path as a real run that errored.
function syntheticErrorAgentEnd(
	stopReason: 'error' | 'aborted',
	errorMessage: string
): AgentSessionEvent {
	return {
		type: 'agent_end',
		willRetry: false,
		messages: [
			{
				role: 'assistant',
				content: errorMessage ? [ { type: 'text', text: errorMessage } ] : [],
				api: 'anthropic-messages',
				provider: 'anthropic',
				model: '',
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason,
				errorMessage,
				timestamp: Date.now(),
			},
		],
	};
}

async function runAgentSessionTurn(
	config: ResolvedStudioAgentTurnConfig,
	controller: AbortController,
	steering: StudioChatImage[][],
	setActiveSession: ( session: AgentSession | undefined ) => void
): Promise< void > {
	let session: AgentSession | undefined;
	let unsubscribe: ( () => void ) | undefined;
	let unsubscribeMedia: ( () => void ) | undefined;
	let live: LiveSiteAccess | undefined;
	let photo: Awaited< ReturnType< typeof prepareLiveGalleryEdit > >;
	let succeeded = false;
	let lengthStopFailed = false;
	const preview: PreviewState = { stale: false };
	try {
		const remoteSite = config.activeSite?.remoteSite;
		if ( remoteSite && config.host.openLiveSite ) {
			let connecting = false;
			live = await config.host
				.openLiveSite( remoteSite, {
					onConnecting: () => {
						connecting = true;
						config.onConnecting?.( true );
					},
				} )
				.finally( () => connecting && config.onConnecting?.( false ) );
		}
		session = await createStudioAgentSession( config, live, preview );
		controller.signal.throwIfAborted();
		const context = { host: config.host, liveSite: live };
		photo = await prepareLiveGalleryEdit( context, config.images, config.liveGalleryEdit );
		// A local site's own agent gets the images themselves: importing them is Studio's agent's work.
		const importsMedia = !! remoteSite || ! config.ai.stream;
		const media = importsMedia
			? await chatMediaContext( context, config.activeSite, config.images )
			: '';
		// Pi awaits agent listeners before persisting a message and calling the model.
		// A queued correction may never reach message_start.
		let initial = true;
		unsubscribeMedia = session.agent.subscribe( async ( event ) => {
			if ( event.type !== 'message_start' || event.message.role !== 'user' ) return;
			if ( initial ) {
				initial = false;
				return;
			}
			const images = steering.shift();
			if ( ! importsMedia || ! images?.length ) return;
			const context = await chatMediaContext(
				{ host: config.host, liveSite: live },
				config.activeSite,
				images
			);
			if ( ! context ) return;
			if ( typeof event.message.content === 'string' ) event.message.content += context;
			else event.message.content.push( { type: 'text', text: context } );
		} );
		setActiveSession( session );
		let emptyStopContinues = 0;
		let continueAfterEmptyStop = false;
		let continuation = '';
		let lengthStops = 0;
		let lengthStopContinues = 0;
		let continueAfterLengthStop = false;
		const overflowEnding = createOverflowEnding( config.ai );
		unsubscribe = session.subscribe( ( event ) => {
			// A delivered steer can change the user's instructions mid-turn.
			if ( event.type === 'message_start' && event.message.role === 'user' ) {
				config.declinedActions.clear();
			}
			if ( event.type === 'message_end' && event.message.role === 'assistant' ) {
				if ( ! isLengthStop( event.message ) ) {
					lengthStops = 0;
					lengthStopContinues = 0;
				} else if ( ++lengthStops > MAX_LENGTH_STOP_CONTINUES ) {
					lengthStopFailed = true;
					void session?.abort();
				}
			}
			if ( event.type === 'agent_end' && ! event.willRetry && lengthStopFailed ) {
				succeeded = false;
				overflowEnding
					.handle( withLengthStopError( event, getLengthStopError() ) )
					.forEach( ( item ) => config.onEvent( item ) );
				return;
			}
			if (
				event.type === 'agent_end' &&
				! event.willRetry &&
				! controller.signal.aborted &&
				lengthStopContinues < MAX_LENGTH_STOP_CONTINUES
			) {
				const lastAssistant = findLastAssistant( event.messages );
				if ( isLengthStop( lastAssistant ) ) {
					continueAfterLengthStop = true;
					config.onEvent( { ...event, willRetry: true } );
					return;
				}
			}
			if (
				event.type === 'agent_end' &&
				! event.willRetry &&
				isLengthStop( findLastAssistant( event.messages ) )
			) {
				succeeded = false;
				overflowEnding
					.handle( withLengthStopError( event, getLengthStopError() ) )
					.forEach( ( item ) => config.onEvent( item ) );
				return;
			}
			if (
				event.type === 'agent_end' &&
				! event.willRetry &&
				emptyStopContinues < MAX_EMPTY_STOP_CONTINUES
			) {
				const lastAssistant = findLastAssistant( event.messages );
				if ( isEmptyStop( lastAssistant ) ) {
					// Not final: consumers wait for the turn's real end.
					continueAfterEmptyStop = true;
					continuation = getEmptyStopContinuation( lastAssistant );
					config.onEvent( { ...event, willRetry: true } );
					return;
				}
			}
			if ( event.type === 'agent_end' && ! event.willRetry ) {
				succeeded = getAgentEndTurnResult( event ).success;
			}
			overflowEnding.handle( event ).forEach( ( item ) => config.onEvent( item ) );
		} );

		if ( controller.signal.aborted ) {
			await session.abort();
			config.onEvent( syntheticErrorAgentEnd( 'aborted', '' ) );
			return;
		}

		await session.prompt( config.prompt + media + ( photo ? '\n\n' + photo.prompt : '' ), {
			expandPromptTemplates: false,
			source: 'rpc',
			images: config.images?.map( ( image ) => ( {
				type: 'image' as const,
				data: image.dataBase64,
				mimeType: image.mimeType,
			} ) ),
		} );
		while ( continueAfterEmptyStop || continueAfterLengthStop ) {
			if ( controller.signal.aborted ) {
				config.onEvent( syntheticErrorAgentEnd( 'aborted', '' ) );
				break;
			}
			if ( lengthStopFailed ) {
				break;
			}
			if ( continueAfterLengthStop ) {
				continueAfterLengthStop = false;
				lengthStopContinues++;
				await session.sendCustomMessage(
					{
						customType: LENGTH_STOP_CONTINUE_TYPE,
						content: getLengthStopContinuation(),
						display: false,
					},
					{ triggerTurn: true }
				);
				continue;
			}
			continueAfterEmptyStop = false;
			emptyStopContinues++;
			await session.sendCustomMessage(
				{
					customType: EMPTY_STOP_CONTINUE_TYPE,
					content: continuation,
					display: false,
				},
				{ triggerTurn: true }
			);
		}
		if ( lengthStopFailed ) {
			succeeded = false;
		}
		overflowEnding.flush( controller.signal.aborted ).forEach( ( item ) => config.onEvent( item ) );
		await getPendingWork( config.session ).settle();
		if ( succeeded && ! controller.signal.aborted ) await photo?.finish();
	} catch ( error ) {
		const aborted = controller.signal.aborted;
		const message = lengthStopFailed
			? getLengthStopError()
			: aborted
			? ''
			: error instanceof Error
			? error.message
			: String( error );
		config.onEvent(
			syntheticErrorAgentEnd( aborted && ! lengthStopFailed ? 'aborted' : 'error', message )
		);
	} finally {
		if ( preview.stale ) config.host.ui?.reloadPreview();
		unsubscribeMedia?.();
		unsubscribe?.();
		session?.dispose();
		setActiveSession( undefined );
		await photo?.cleanup();
		await live?.close().catch( () => undefined );
	}
}

async function createStudioAgentSession(
	config: ResolvedStudioAgentTurnConfig,
	live: LiveSiteAccess | undefined,
	preview: PreviewState
): Promise< AgentSession > {
	const { model } = config.ai;
	const visionEnabled = model.input.includes( 'image' );
	const localSite = config.activeSite?.remoteSite ? undefined : config.activeSite;
	const [
		userInstructions,
		imageGenerationEnabled,
		designPath,
		userSkills,
		autoMode,
		siteFacts,
		siteUrl,
	] = await Promise.all( [
		readGlobalInstructions(),
		config.host.imageGenerator?.().then( Boolean ) ?? false,
		findActiveSiteDesign( config.activeSite ),
		// A WordPress.com site has no folder of its own skills, only the global ones.
		config.bot?.skills && ! config.bot.skills.shared.length
			? []
			: readSkillsForAgent( localSite?.path, config.bot?.globalSkills ),
		readAgentAutoMode( config.session.getSessionId() ),
		localSite ? readSiteFacts( localSite.path ) : [],
		localSite
			? config.host.sites
					.findByFolder( localSite.path )
					.then( ( site ) => site?.url )
					.catch( () => undefined )
			: undefined,
	] );

	const tools = buildAgentTools(
		config,
		imageGenerationEnabled,
		visionEnabled,
		userSkills,
		autoMode,
		live
	);
	const searchesTools = tools.some( isDeferred );
	// The prompt lists a rare tool as one to load even after the chat loaded it, so the prompt
	// stays the same for the whole chat.
	const loadsOnDemand = ( tool: AgentToolAny ) =>
		isDeferred( tool ) || ( defersRareTools( config.bot ) && RARE_STUDIO_TOOLS.has( tool.name ) );
	const systemPrompt = buildSystemPrompt( {
		userInstructions,
		tools: [
			...tools
				.filter( ( tool ) => ! isDeferred( tool ) || RARE_STUDIO_TOOLS.has( tool.name ) )
				.map( ( tool ) => toolPromptContribution( tool, loadsOnDemand( tool ) ) ),
			...( searchesTools ? [ TOOL_SEARCH ] : [] ),
		],
		client: config.client,
		bot: config.bot,
	} );
	const turnContext = buildTurnContext( {
		sharedSkills: config.bot && ! config.bot.isStudio ? config.bot.skills?.shared ?? [] : undefined,
		activeSite: localSite ? { ...localSite, url: siteUrl } : config.activeSite,
		liveSite: live && { path: live.path, drafts: live.drafts },
		designPath,
		emailPath:
			config.activeSite?.id && ! config.activeSite.remoteSite
				? getSiteEmailDirectory( config.activeSite.id )
				: undefined,
		facts: siteFacts,
	} );

	const pendingWork = getPendingWork( config.session );
	const site = config.activeSite;
	const notes = createResultNotes();
	const resultNotes =
		site && ! site.remoteSite ? ( text: string ) => notes( site.path, text ) : undefined;
	const root = filesRoot( config );
	const callOrder = createCallOrder();
	const toolDefinitions = tools.map( ( tool ) =>
		toToolDefinition( config.host, root, tool, pendingWork, preview, callOrder, resultNotes )
	);
	const modelRuntime = await createModelRuntime( config.ai );
	const settingsManager = createSettingsManager(
		config.ai.exactContextWindow
			? getCompactionSettings(
					config.ai.model.contextWindow,
					estimateTextTokens(
						systemPrompt +
							JSON.stringify(
								toolDefinitions
									.filter( ( tool ) => ! isDeferred( tool ) )
									.map( ( { name, description, parameters } ) => ( {
										name,
										description,
										parameters,
									} ) )
							)
					)
			  )
			: STUDIO_COMPACTION_SETTINGS
	);
	const { sitesRoot } = config.host;
	const resourceLoader = new DefaultResourceLoader( {
		cwd: sitesRoot,
		agentDir: sitesRoot,
		settingsManager,
		noExtensions: true,
		extensionFactories: searchesTools ? [ createToolSearchExtension() ] : [],
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
		systemPrompt,
		appendSystemPrompt: [],
	} );
	await resourceLoader.reload();

	const result = await createAgentSession( {
		cwd: root,
		agentDir: sitesRoot,
		modelRuntime,
		model,
		thinkingLevel: config.thinking ?? DEFAULT_THINKING_LEVEL,
		sessionManager: config.session,
		settingsManager,
		resourceLoader,
		customTools: toolDefinitions,
		tools: [
			// pi gives the model every tool named here. A pattern only allows it, until it's found.
			...toolDefinitions.map( ( tool ) => ( isDeferred( tool ) ? `${ tool.name }*` : tool.name ) ),
			...( searchesTools ? [ TOOL_SEARCH.name ] : [] ),
		],
		sessionStartEvent: { type: 'session_start', reason: 'startup' },
	} );

	// The turn's context comes with its prompt when it differs from the one the
	// conversation last stated, also when compaction summed that one up. A
	// conversation that stated a site and now has none says so, rather than
	// leave the model working on the site it last named.
	const stated = lastTurnContext( result.session.messages );
	// A site's own agent has its own tools and knows its site, so it gets only the user's words.
	const context = config.ai.stream ? '' : turnContext || ( stated ? NO_ACTIVE_SITE : '' );
	if ( context && context !== stated ) {
		await result.session.sendCustomMessage(
			{ customType: TURN_CONTEXT_TYPE, content: context, display: false },
			{ deliverAs: 'nextTurn' }
		);
	}
	return result.session;
}

const TURN_CONTEXT_TYPE = 'studio.turn_context';

const NO_ACTIVE_SITE = '<studio-context>\nNo site is active.\n</studio-context>';

function lastTurnContext( messages: AgentMessage[] ): string | undefined {
	for ( let index = messages.length - 1; index >= 0; index-- ) {
		const message = messages[ index ];
		if ( message.role === 'custom' && message.customType === TURN_CONTEXT_TYPE ) {
			return typeof message.content === 'string' ? message.content : undefined;
		}
	}
	return undefined;
}

// In-memory credential store so the runtime never reads or writes an auth.json
// on disk. Each turn registers its provider with the connection's credentials,
// so nothing needs to be persisted.
class InMemoryCredentialStore implements CredentialStore {
	private readonly credentials = new Map< string, Credential >();

	async read( providerId: string ): Promise< Credential | undefined > {
		return this.credentials.get( providerId );
	}

	async list(): Promise< readonly CredentialInfo[] > {
		return [ ...this.credentials.entries() ].map( ( [ providerId, credential ] ) => ( {
			providerId,
			type: credential.type,
		} ) );
	}

	async modify(
		providerId: string,
		fn: ( current: Credential | undefined ) => Promise< Credential | undefined >
	): Promise< Credential | undefined > {
		const next = await fn( this.credentials.get( providerId ) );
		if ( next ) {
			this.credentials.set( providerId, next );
		}
		return next;
	}

	async delete( providerId: string ): Promise< void > {
		this.credentials.delete( providerId );
	}
}

async function createModelRuntime( ai: AiConnection ): Promise< ModelRuntime > {
	const modelRuntime = await ModelRuntime.create( {
		credentials: new InMemoryCredentialStore(),
		modelsPath: null,
	} );
	modelRuntime.registerProvider( ai.piProvider, createProviderConfig( ai ) );
	return modelRuntime;
}

// pi (>= 0.78) parses `registerProvider` config values (apiKey, headers) as
// templates: a `$NAME` / `${NAME}` sequence is read as an environment-variable
// reference and a leading `!` is read as a shell command. API keys such as wpcom
// OAuth tokens are random strings that can contain `$` followed by a name-like
// sequence, so pi resolves that fragment to an undefined env var and treats the
// provider as unauthenticated ("No API key found for studio-wpcom."). Escape the
// key so pi treats it as a literal: `$` -> `$$`, and a leading `!` -> `$!`.
function escapePiConfigValue( value: string ): string {
	const dollarEscaped = value.replace( /\$/g, () => '$$' );
	return dollarEscaped.startsWith( '!' ) ? `$${ dollarEscaped }` : dollarEscaped;
}

// Each provider only needs pi's stock streaming for its model's API; the
// registration exists to run it through the connection's stream.
function createProviderConfig( ai: AiConnection ): ProviderConfigInput {
	const { apiKey, headers, model } = ai;
	// pi rejects a provider without a base URL, but a connection that streams itself may
	// have none up front, such as an SSH site agent that resolves its endpoint each turn.
	const baseUrl = model.baseUrl || `${ ai.piProvider }:`;
	return {
		baseUrl,
		apiKey: escapePiConfigValue( apiKey ),
		api: model.api,
		headers,
		streamSimple: ai.stream ?? createConnectionStream( ai ),
		models: [
			{
				id: model.id,
				name: model.name,
				api: model.api,
				baseUrl,
				reasoning: model.reasoning,
				input: model.input,
				cost: model.cost,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				headers,
				compat: model.compat,
			},
		],
	};
}

function createSettingsManager( compaction: typeof STUDIO_COMPACTION_SETTINGS ): SettingsManager {
	return SettingsManager.inMemory(
		{
			defaultThinkingLevel: 'high',
			compaction,
		},
		{ projectTrusted: false }
	);
}

// pi's tools declare a prompt snippet and so do Studio's (see define-tool.ts);
// the AgentTool type does not carry it, hence the cast.
type ToolPromptFields = { promptSnippet?: string };

// pi's own tool, which finds the deferred ones and gives them to the model.
const TOOL_SEARCH: ToolPromptContribution = {
	name: 'tool_search',
	promptSnippet:
		'Load a tool listed under "Tools to load first", or find what else the site’s plugins let you do and get the tools for it',
};

// Studio's own tools that few chats call, and none before the model could know to ask: moving a
// site in or out, sync and previews, domains, the audits. Their definitions are a fifth of what
// every request carries, so the model gets one only when it asks `tool_search` for it. The tools
// of the site-building flow and the first site steps stay direct, and so does `wpcom_request`,
// which a chat on a remote site works through.
const RARE_STUDIO_TOOLS = new Set( [
	'site_set',
	'site_delete',
	'site_import',
	'site_export',
	'site_push',
	'site_pull',
	'site_connected_remote_sites',
	'preview_create',
	'preview_list',
	'preview_update',
	'preview_delete',
	'domain_lookup',
	'domain_change',
	'need_for_speed',
	'rank_me_up',
	'install_taxonomy_scripts',
	'open_annotation_browser',
] );
const isDeferred = ( tool: object ) =>
	( tool as Pick< ToolDefinition, 'exposure' > ).exposure === 'deferred';

// Studio's own agent loads its rare tools on demand, whichever site is active, so its prompt
// stays the same from site to site. A bot has the tools its policy picked.
const defersRareTools = ( bot: SiteBot | undefined ) => ! bot || bot.isStudio === true;

type ToolChanges = { toolsAdded?: { name: string }[]; toolsRemoved?: { name: string }[] };

/**
 * The tools the chat has: the ones the model called, and the ones `tool_search` gave it, which
 * pi records in the transcript as tools added. A tool the model loaded and has not called yet,
 * because it asked the user first, is still there on the next turn.
 */
function findLoadedTools( session: SessionManager ): Set< string > {
	const loaded = new Set< string >();
	for ( const entry of session.getBranch() ) {
		if ( entry.type !== 'message' ) {
			continue;
		}
		const { message } = entry;
		if ( message.role === 'assistant' ) {
			for ( const part of message.content ) {
				if ( part.type === 'toolCall' ) {
					loaded.add( part.name );
				}
			}
		} else if ( ( message.role as string ) === 'system' ) {
			const { toolsAdded = [], toolsRemoved = [] } = message as ToolChanges;
			toolsRemoved.forEach( ( tool ) => loaded.delete( tool.name ) );
			toolsAdded.forEach( ( tool ) => loaded.add( tool.name ) );
		}
	}
	return loaded;
}

function toolPromptContribution( tool: AgentToolAny, deferred: boolean ): ToolPromptContribution {
	return {
		name: tool.name,
		promptSnippet: ( tool as ToolPromptFields ).promptSnippet,
		...( deferred ? { deferred: true } : {} ),
	};
}

// The folder the file tools and the shell start from: the chat's local site, so a relative path
// such as `DESIGN.md` is that site's.
function filesRoot( { activeSite, host }: ResolvedStudioAgentTurnConfig ): string {
	return activeSite && ! activeSite.remoteSite ? activeSite.path : host.sitesRoot;
}

// Where pi's file tools put a path: with `~` expanded, where a `file://` URL points, or, on Windows,
// on the drive a shell path such as `/c/Users` names.
function resolveToolPath( root: string, file: string ): string {
	if ( file.startsWith( 'file://' ) ) {
		return fileURLToPath( file );
	}
	if ( process.platform === 'win32' ) {
		file = file.replace(
			/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/([^\\]*))?$/i,
			( _, drive: string, name = '' ) => `${ drive }:/${ name }`
		);
	}
	const inHome = file === '~' || /^~[/\\]/.test( file );
	return path.resolve( root, inHome ? path.join( os.homedir(), file.slice( 1 ) ) : file );
}

// Whether the site preview shows a page from before a change the turn made. A stale preview
// reloads when the turn ends.
interface PreviewState {
	stale: boolean;
}

function onlyReads( tool: AgentToolAny, params: unknown ): boolean {
	const { annotations, readsOnly } = tool as Partial<
		Pick< AnyStudioAgentTool, 'annotations' | 'readsOnly' >
	>;
	return !! annotations?.readOnlyHint || !! readsOnly?.( params as never );
}

// Bash can change any file, and only a WP-CLI command that reads leaves the site as it was.
const FILE_WRITERS = new Set( [ 'Bash', 'Write', 'Edit' ] );
const changesSite = ( tool: AgentToolAny, params: unknown ) =>
	FILE_WRITERS.has( tool.name ) || ( tool.name === 'wp_cli' && ! onlyReads( tool, params ) );

// A plugin or theme command changes the commands and the code that the next command finds, and
// two installs write the same folders.
const PLUGIN_OR_THEME_COMMAND = /^\s*(?:plugin|theme)\s/;
const runsInOrder = ( tool: AgentToolAny, params: unknown ) =>
	tool.name === 'wp_cli' &&
	PLUGIN_OR_THEME_COMMAND.test(
		String( ( params as { command?: unknown } | null )?.command ?? '' )
	);

function toToolDefinition(
	host: StudioAgentHost,
	root: string,
	tool: AgentToolAny,
	pendingWork: PendingWork,
	preview: PreviewState,
	callOrder: CallOrder,
	resultNotes?: ( text: string ) => Promise< string >
): ToolDefinition {
	return {
		name: tool.name,
		label: tool.label,
		description: tool.description,
		parameters: tool.parameters,
		prepareArguments: tool.prepareArguments,
		executionMode: tool.executionMode,
		exposure: ( tool as Pick< ToolDefinition, 'exposure' > ).exposure,
		promptSnippet: ( tool as ToolPromptFields ).promptSnippet,
		execute: ( toolCallId, params, signal, onUpdate ) =>
			callOrder.run(
				{
					toolName: tool.name,
					changesSite: changesSite( tool, params ),
					inOrder: runsInOrder( tool, params ),
				},
				async () => {
					// pi checks for Stop before it starts a call, and this one may have waited since.
					signal?.throwIfAborted();
					await assertToolCallAllowed( tool.name, params, host, ( file ) =>
						resolveToolPath( root, file )
					);
					const result = await runWithPendingWork(
						{
							settles: ( tool as { settlesPendingWork?: boolean } ).settlesPendingWork,
							pendingWork,
							resultNotes,
						},
						() => tool.execute( toolCallId, params, signal, onUpdate )
					);
					if ( tool.name === 'refresh_browser' ) {
						preview.stale = false;
					} else if ( ! onlyReads( tool, params ) ) {
						preview.stale = true;
					}
					return result;
				}
			),
	};
}

function buildAgentTools(
	config: ResolvedStudioAgentTurnConfig,
	imageGenerationEnabled: boolean,
	visionEnabled: boolean,
	userSkills: UserSkill[],
	autoMode: boolean,
	live: LiveSiteAccess | undefined
): AgentToolAny[] {
	const { host } = config;

	// pi's tools are registered under Studio's names; the prompt text for them
	// is Studio's too (file-tool-prompts.ts), so nothing of pi's wording leaks.
	const renameTool = < S extends TSchema >( tool: AgentTool< S >, name: string ): AgentTool< S > =>
		( { ...tool, name, label: name, ...getFileToolPrompt( name ) } ) as AgentTool< S >;

	const root = filesRoot( config );
	// On a live site the file tools work on its server, and there is no shell.
	const piTools: AgentToolAny[] = live
		? Object.entries( createLiveFileTools( live ) ).map( ( [ name, tool ] ) =>
				renameTool( tool, name )
		  )
		: [
				renameTool( createReadTool( root ), 'Read' ),
				withDesignSystemPreview( renameTool( createWriteTool( root ), 'Write' ), host, root ),
				withDesignSystemPreview( renameTool( createEditTool( root ), 'Edit' ), host, root ),
				renameTool( createBashTool( root, { spawnHook: aliasPythonInShell } ), 'Bash' ),
				renameTool( createGrepTool( root ), 'Grep' ),
				renameTool( createFindTool( root ), 'Glob' ),
				renameTool( createLsTool( root ), 'Ls' ),
		  ];
	const siteId = config.activeSite?.remoteSite ?? config.activeSite?.id;
	const conversationTools = resolveConversationTools( host, {
		chatScope: siteId ? { siteId, sessionId: config.session.getSessionId() } : undefined,
		bot: config.bot,
		imageGeneration: imageGenerationEnabled,
		visionEnabled,
		onAskUser: config.onAskUser,
		onShowQuestions: config.onShowQuestions,
		unattended: config.unattended,
		declinedActions: config.declinedActions,
		autoMode,
		tracks: getAiTracksIdentity( config.session.getSessionId() ),
		userSkills,
		liveSite: live,
	} ) as unknown as AgentToolAny[];
	// It keeps the tools it found earlier in the chat.
	const loaded = findLoadedTools( config.session );
	const siteTools = ( config.bot ? createSiteBotTools( config.bot ) : [] ).map( ( tool ) =>
		loaded.has( tool.name ) ? { ...tool, exposure: undefined } : tool
	);
	const studioTools: AgentToolAny[] = [
		...conversationTools.map( ( tool ) =>
			defersRareTools( config.bot ) &&
			RARE_STUDIO_TOOLS.has( tool.name ) &&
			! loaded.has( tool.name )
				? { ...tool, exposure: 'deferred' as const }
				: tool
		),
		...piTools.map( ( tool ) =>
			tool.name === 'Write' || tool.name === 'Edit'
				? withBlockMarkupReview( tool, { host, liveSite: live }, ( file ) => {
						const resolved = resolveToolPath( root, file );
						return live ? serverPath( resolved ) : resolved;
				  } )
				: tool
		),
	];
	// A policy the site wrote means the site's tool when both have one of that name.
	const tools = [
		...studioTools
			.filter(
				( { name } ) =>
					! config.bot ||
					config.bot.isStudio ||
					// Its own policy is the first.
					! isUnpickedStudioTool( name, config.bot.toolPolicies?.[ 0 ] )
			)
			.filter( ( { name } ) => ! siteTools.some( ( tool ) => tool.name === name ) ),
		...siteTools,
	];
	return ( config.bot?.toolPolicies ?? [] ).reduce< AgentToolAny[] >(
		( left, policy ) => applyToolPolicy( left, policy, !! config.bot?.skills ),
		tools
	);
}

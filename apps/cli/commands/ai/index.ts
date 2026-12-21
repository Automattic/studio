import { runChatAgentTurn, type ChatAgentDefinition } from '@studio/providers/chat-agents';
import '@studio/providers/wpcom-chat-agent';
import { prepareGalleryEdit } from './gallery-edit';
import {
	formatReplyPrompt,
	validateReplyReference,
	getReplyMessages,
	getMessagePreview,
	type ReplyReference,
} from '@studio/agent/protocol/reply-reference';
import {
	closeSharedBrowser,
	createAgent,
	createTurnStatsTracker,
	resolveResumeSessionContext,
	type StudioAgentHost,
	AskUserQuestion,
} from '@studio/agent/node';
import {
	loadHydratedAiSession,
	branchSession,
	holdAiSession,
} from '@studio/agent/node/sessions/manage';
import { getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import {
	buildAttachedFilesPromptBlock,
	validateStudioChatFiles,
	type StudioChatFileAttachment,
} from '@studio/agent/protocol/chat-files';
import {
	validateStudioChatImages,
	type StudioChatImage,
	type StudioAiSessionInputPayload,
} from '@studio/agent/protocol/chat-images';
import { getAgentEndFailure } from '@studio/agent/protocol/errors';
import { getAgentEndTurnResult } from '@studio/agent/protocol/session-events';
import {
	offersSessionModel,
	readRecordedSessionModel,
	resolveSessionThinking,
} from '@studio/agent/protocol/sessions/model';
import {
	buildSkillInvocationPrompt,
	resolveSkillFromPrompt,
} from '@studio/agent/protocol/slash-commands';
import { type ThinkingSetting } from '@studio/agent/protocol/thinking';
import { changeAiSettings, getAiTurnTracksProps } from '@studio/common/lib/ai-provider-tracks';
import {
	describeAccount,
	persistSelectedAiProvider,
	readSelectedAiProvider,
} from '@studio/common/lib/ai-settings';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readProviderConfig } from '@studio/common/lib/provider-config';
import {
	canUsePaidAiModels,
	fetchStudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import { readAgentAutoMode } from '@studio/common/lib/user-settings/user-preferences';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import {
	AI_PROVIDER_IDS,
	DEFAULT_PROVIDER_ID,
	getConnectMethod,
	getDefaultAiModel,
	getProvider,
	servesAiModel,
	toStoredProviderId,
	type AiModelId,
	type AiProviderId,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { refreshActiveSite } from 'cli/ai/active-site';
import { saveTurnCheckpoint } from 'cli/ai/turn-checkpoint';
import {
	resolveAiConnection,
	resolveSiteAgent,
	resolveImageGenerator,
	resolveInitialAiProvider,
	resolveUnavailableAiProvider,
} from 'cli/ai/auth';
import { cliAgentHost } from 'cli/ai/host';
import { emitEvent } from 'cli/ai/json-events';
import { type AiOutputAdapter, JsonAdapter } from 'cli/ai/output-adapter';
import { replaySessionHistory } from 'cli/ai/sessions/replay';
import { getActiveSlashCommands, type SlashCommandContext } from 'cli/ai/slash-commands';
import { AiChatUI } from 'cli/ai/ui';
import { hasAutomaticCheckpoints } from 'cli/lib/checkpoints';
import { findSiteByFolder } from 'cli/lib/cli-config/sites';
import { notifyTerminal } from 'cli/lib/notify';
import { connectInTerminal, isProviderConnected } from 'cli/lib/providers';
import { maybeShowTosNotice } from 'cli/lib/tos-notice';
import { maybeShowUsageNotice } from 'cli/lib/usage-notice';
import { recordTracksEvent, TRACKS_EVENTS, type TracksEventName } from 'cli/lib/tracks';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type {
	StudioCustomEntryDataMap,
	StudioCustomEntryType,
	StudioUserPromptData,
} from '@studio/agent/protocol/sessions/entry-types';
import {
	CHAT_PERSON,
	chatAuthor,
	chatPerson,
	STUDIO_AGENT,
	getChatMembers,
	decideResponders,
	availableChatMembers,
	withChatPerson,
	resolveMentionedMembers,
	replyMentions,
	type ChatMention,
	type ChatAuthor,
} from '@studio/agent/protocol/sessions/chat-members';
import type { LoadedAiSession, TurnStatus } from '@studio/agent/protocol/sessions/types';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import type { TracksProps } from '@studio/common/lib/record-tracks-event';

const logger = new Logger< string >();

// Type-safe wrapper around `sm.appendCustomEntry` — the underlying call
// accepts `data: unknown`, so this constrains `data` to the shape declared
// for each `studio.*` customType in `StudioCustomEntryDataMap`.
function appendStudioEntry< T extends StudioCustomEntryType >(
	sm: SessionManager,
	customType: T,
	data: StudioCustomEntryDataMap[ T ]
): string {
	return sm.appendCustomEntry( customType, data );
}

// Awaited rather than fire-and-forget so JSON mode, which exits right after a turn, doesn't drop the
// event — the wrapper does async work before the request is even issued. Building the props and
// sending them both sit inside the `try`, and errors are swallowed: one
// call sits on the turn's critical path and the other in a `finally`, where a rejection would mask
// the turn's own error.
async function recordChatTracksEvent(
	event: TracksEventName,
	getProps: () => TracksProps
): Promise< void > {
	try {
		await recordTracksEvent( event, getProps() );
	} catch {
		// A lost analytics event must never break the chat.
	}
}

function isPromptAbortError( error: unknown ): boolean {
	return (
		error instanceof Error &&
		[ 'AbortPromptError', 'CancelPromptError', 'ExitPromptError' ].includes( error.name )
	);
}

function getErrorMessage( error: unknown ): string {
	if ( error instanceof Error ) {
		return error.message;
	}

	return String( error );
}

// Caps the quota lookup behind the wpcom default model, so a hung endpoint
// can't block the first turn — the free-tier default is the safe floor.
const QUOTA_FETCH_TIMEOUT_MS = 3_000;

// The provider's default, among the models its account offers.
async function readDefaultModel( provider: AiProviderId ): Promise< AiModelId > {
	return getDefaultAiModel( provider, {
		account: describeAccount( provider, await readProviderConfig( provider ) ),
	} );
}

// Whether a chat on the provider can run the model, among those its account offers.
async function offersModel( provider: AiProviderId, model: string ): Promise< boolean > {
	return offersSessionModel(
		provider,
		model,
		describeAccount( provider, await readProviderConfig( provider ) )
	);
}

async function resolveWpcomDefaultModel(): Promise< AiModelId > {
	const token = await readAuthToken();
	const quota = token
		? await Promise.race( [
				fetchStudioAssistantQuota( token.accessToken ),
				new Promise< null >( ( resolve ) => {
					setTimeout( () => resolve( null ), QUOTA_FETCH_TIMEOUT_MS ).unref();
				} ),
		  ] )
		: null;
	return getDefaultAiModel( DEFAULT_PROVIDER_ID, {
		canUsePaidModels: canUsePaidAiModels( quota, token?.email ),
		account: describeAccount(
			DEFAULT_PROVIDER_ID,
			await readProviderConfig( DEFAULT_PROVIDER_ID )
		),
	} );
}

export async function runCommand( options: {
	adapter: AiOutputAdapter;
	initialMessage?: string;
	initialTurnId?: string;
	initialReply?: ReplyReference;
	initialDisplayMessage?: string;
	initialImages?: StudioChatImage[];
	initialFiles?: StudioChatFileAttachment[];
	initialMentions?: ChatMention[];
	initialVisualAnnotations?: StudioVisualAnnotationSummary[];
	resumeSession?: LoadedAiSession;
	resumeSessionId?: string;
	showLegacyCommandNotice?: boolean;
	activeSite?: {
		id?: string;
		name: string;
		path: string;
		remoteSite?: string;
		url?: string;
	};
} ): Promise< void > {
	const ui = options.adapter;
	const isJsonMode = ui instanceof JsonAdapter;
	const host: StudioAgentHost = {
		...cliAgentHost,
		// Persist images next to the session file (`<session>.screenshots/`)
		// so artifacts in the transcript keep rendering after OS temp cleanup;
		// `deleteAiSession` removes the sidecar together with the session.
		imageGenerator: () => resolveImageGenerator( currentProvider ),
		imagesDirectory: async () => {
			const sm = await ensureSession();
			const sessionFile = sm.getSessionFile();
			if ( ! sessionFile?.endsWith( '.jsonl' ) ) {
				return null;
			}
			return `${ sessionFile.slice( 0, -'.jsonl'.length ) }.screenshots`;
		},
		selectSite:
			ui instanceof JsonAdapter
				? async ( site ) => {
						ui.activeSite = site;
						await append( ( sm ) =>
							appendStudioEntry( sm, 'studio.site_selected', {
								siteName: site.name,
								sitePath: site.path,
								siteId: site.id,
							} )
						);
				  }
				: undefined,
		// Forked by a Studio app, which shows the conversation.
		ui:
			typeof process.send === 'function'
				? {
						showArtifact: async ( artifact ) => {
							await append( ( sm ) => appendStudioEntry( sm, 'studio.chat_artifact', artifact ) );
							emitEvent( { type: 'chat.artifact', timestamp: new Date().toISOString(), artifact } );
						},
						reloadPreview: () =>
							emitEvent( { type: 'preview.reload', timestamp: new Date().toISOString() } ),
				  }
				: undefined,
	};
	const agent = createAgent( { host } );
	const resumeContext = resolveResumeSessionContext( options.resumeSession );
	let currentProvider: AiProviderId =
		resumeContext.provider ?? ( await resolveInitialAiProvider() );
	// A pin whose provider can't run (e.g. its key was removed) falls back to
	// WordPress.com for this run only; the pin stays so a restored key revives it.
	if (
		resumeContext.provider &&
		resumeContext.provider !== DEFAULT_PROVIDER_ID &&
		! ( await isProviderConnected( resumeContext.provider ) )
	) {
		currentProvider = DEFAULT_PROVIDER_ID;
	}
	// The recorded model only sticks when the provider still serves it and the
	// account still has it turned on — otherwise it snaps to the provider default.
	const recordedModel =
		resumeContext.model && ( await offersModel( currentProvider, resumeContext.model ) )
			? resumeContext.model
			: undefined;
	let currentModel: AiModelId = recordedModel ?? ( await readDefaultModel( currentProvider ) );
	ui.currentProvider = currentProvider;
	ui.currentModel = currentModel;

	// The wpcom default is quota-dependent; resolved in the background so
	// startup never waits on the network. Turns await the resolution, and it
	// only applies while nothing else picked a model.
	let wpcomDefaultModel: AiModelId = getDefaultAiModel( DEFAULT_PROVIDER_ID );
	let quotaDefaultApplicable = ! recordedModel && currentProvider === DEFAULT_PROVIDER_ID;
	const wpcomDefaultModelResolution = resolveWpcomDefaultModel()
		.then( ( model ) => {
			wpcomDefaultModel = model;
			if ( quotaDefaultApplicable && currentProvider === DEFAULT_PROVIDER_ID ) {
				currentModel = model;
				ui.currentModel = model;
			}
		} )
		// Awaited by every turn — a failed lookup must not poison them.
		.catch( () => {} );
	if ( options.activeSite ) {
		ui.activeSite = {
			id: options.activeSite.id,
			name: options.activeSite.name,
			path: options.activeSite.path,
			// Placeholder — turn dispatch resolves the live state before each prompt.
			running: false,
			remoteSite: options.activeSite.remoteSite,
			url: options.activeSite.url,
		};
	}
	ui.start();
	if ( ui instanceof AiChatUI ) {
		ui.setAutoMode(
			await readAgentAutoMode( options.resumeSession?.summary.id ?? options.resumeSessionId ).catch(
				() => false
			)
		);
	}
	ui.showWelcome();

	await maybeShowTosNotice( () => ui.showTosNotice() );
	await maybeShowUsageNotice( () => ui.showUsageNotice() );

	if ( options.showLegacyCommandNotice && ! isJsonMode ) {
		ui.showInfo( __( 'ⓘ The "studio ai" command is now "studio code".' ) );
	}

	let session: SessionManager | undefined;

	const ensureSession = async (): Promise< SessionManager > => {
		if ( session ) return session;

		if ( options.resumeSession ) {
			session = await agent.sessions.open( options.resumeSession.summary.filePath );
		} else if ( options.resumeSessionId ) {
			const files = await agent.sessions.list( getSessionsDirectory() );
			let match: string | undefined;
			for ( const file of files ) {
				try {
					const sm = await agent.sessions.open( file );
					if ( sm.getSessionId() === options.resumeSessionId ) {
						session = sm;
						match = file;
						// Adopt the recorded model only when the provider still
						// offers it; otherwise keep the (quota-based) default.
						const sessionModel = readRecordedSessionModel( sm.getEntries() );
						if ( sessionModel && ( await offersModel( currentProvider, sessionModel ) ) ) {
							quotaDefaultApplicable = false;
							currentModel = sessionModel;
							ui.currentModel = currentModel;
						}
						break;
					}
				} catch {
					// Skip unreadable files.
				}
			}
			if ( ! match ) {
				throw new Error(
					sprintf(
						/* translators: %s: agent session ID */
						__( 'No AI session found for resume ID: %s' ),
						options.resumeSessionId
					)
				);
			}
		} else {
			session = await agent.sessions.create();
		}

		return session!;
	};

	const append = async ( fn: ( sm: SessionManager ) => void ): Promise< void > => {
		const sm = await ensureSession();
		fn( sm );
	};

	// Omits `provider` on purpose: an entry carrying one is a user pin
	// (persistProviderPin), and a per-turn write would overwrite it with the
	// effective provider.
	async function persistSessionContext(): Promise< void > {
		await append( ( sm ) =>
			appendStudioEntry( sm, 'studio.session_context', {
				model: currentModel,
			} )
		);
	}

	async function persistThinking( thinking: ThinkingSetting ): Promise< void > {
		await append( ( sm ) =>
			appendStudioEntry( sm, 'studio.session_context', { model: currentModel, thinking } )
		);
	}

	async function persistProviderPin(): Promise< void > {
		await append( ( sm ) =>
			appendStudioEntry( sm, 'studio.session_context', {
				provider: toStoredProviderId( currentProvider ),
				model: currentModel,
			} )
		);
	}

	ui.onSiteSelected = ( site ) => {
		void append( ( sm ) =>
			appendStudioEntry( sm, 'studio.site_selected', {
				siteName: site.name,
				sitePath: site.path,
				siteId: site.id,
				remoteSite: site.remoteSite,
				url: site.url,
			} )
		);
	};

	if ( options.resumeSession ) {
		ui.showInfo(
			sprintf(
				/* translators: %s: session ID */
				__( 'Resuming session %s' ),
				options.resumeSession.summary.id
			)
		);
		const sm = await ensureSession();
		if ( ui instanceof AiChatUI && sm ) {
			replaySessionHistory( ui, sm.getEntries() );
		}
	}

	async function connect( provider: ProviderId, options?: { force?: boolean } ): Promise< void > {
		ui.stop();
		try {
			await connectInTerminal( provider, options );
		} finally {
			ui.start();
		}
	}

	async function switchProvider( provider: AiProviderId, announce = true ): Promise< void > {
		// The pin written below carries the model, so the quota-based default
		// must be final first — otherwise an early switch durably records the
		// static fallback for a paid account.
		await wpcomDefaultModelResolution;
		currentProvider = provider;
		ui.currentProvider = currentProvider;

		// Auto-correct model when the provider change leaves it unsupported
		// (e.g. switching from wpcom → anthropic while a tier is selected).
		// Fall back to the provider's default — the quota-based one for
		// WordPress.com.
		if ( ! servesAiModel( currentProvider, currentModel ) ) {
			currentModel =
				currentProvider === DEFAULT_PROVIDER_ID
					? wpcomDefaultModel
					: await readDefaultModel( currentProvider );
			ui.currentModel = currentModel;
		}

		await changeAiSettings(
			{ action: 'select', provider, surface: isJsonMode ? 'chat' : 'terminal' },
			() => persistSelectedAiProvider( provider ),
			recordTracksEvent
		);
		await persistProviderPin();
		if ( announce ) {
			ui.showInfo(
				sprintf(
					/* translators: %s: provider name */
					__( 'Switched to %s' ),
					getProvider( currentProvider ).label
				)
			);
		}
	}

	async function maybeAutoSwitchProvider(): Promise< void > {
		const fallbackProvider = await resolveUnavailableAiProvider( currentProvider );
		if ( ! fallbackProvider || fallbackProvider === currentProvider ) {
			return;
		}

		const previousProvider = currentProvider;
		await switchProvider( fallbackProvider, false );
		ui.showInfo(
			sprintf(
				/* translators: 1: previous provider name, 2: new provider name */
				__( '%1$s is no longer available. Switched to %2$s.' ),
				getProvider( previousProvider ).label,
				getProvider( currentProvider ).label
			)
		);
	}

	function handleAgentTurnError( error: unknown ): void {
		// If the UI already surfaced a descriptive error (e.g. the AI usage
		// cap was reached), suppress the generic SDK exit error (e.g.
		// "Claude Code process exited with code 1") that follows.
		if ( ui instanceof AiChatUI && ui.hasErrorBeenSurfaced() ) {
			return;
		}

		if ( error instanceof LoggerError ) {
			ui.showError( error.message );
		} else if ( error instanceof Error ) {
			ui.showError( error.message );
		} else {
			ui.showError( __( 'AI agent failed' ) );
		}

		// A provider the user connected may have stopped accepting its credential.
		if ( getConnectMethod( currentProvider ).kind !== 'redirect' ) {
			ui.showInfo(
				sprintf(
					/* translators: 1: a provider id such as anthropic, 2: provider name */
					__( 'Use /connect %1$s to connect %2$s again.' ),
					currentProvider,
					getProvider( currentProvider ).label
				)
			);
		}
	}

	async function showSignedInUser(): Promise< void > {
		const token = await readAuthToken();
		if ( token ) {
			ui.setStatusMessage(
				sprintf(
					/* translators: %s: user display name */
					__( 'Logged in as %s' ),
					token.displayName
				)
			);
		}
	}

	let showCapabilitiesOnConnect = ( await readSelectedAiProvider() ) === undefined;

	// Studio Code Desktop defaults to WordPress.com provider — unless the
	// session is pinned, which must survive the run untouched.
	if ( isJsonMode && showCapabilitiesOnConnect ) {
		if ( ! resumeContext.provider ) {
			await switchProvider( 'wpcom', false );
		}
		showCapabilitiesOnConnect = false;
	}

	if ( showCapabilitiesOnConnect ) {
		ui.showOnboarding();

		// Auto-trigger provider selection on first run
		const labelToProvider = new Map< string, AiProviderId >();
		const providerOptions = AI_PROVIDER_IDS.map( ( id ) => {
			const label =
				id === DEFAULT_PROVIDER_ID
					? sprintf(
							/* translators: %s: provider name */
							__( '%s (recommended)' ),
							getProvider( id ).label
					  )
					: getProvider( id ).label;
			labelToProvider.set( label, id );
			return { label, description: id };
		} );
		const answer = await ui.askUser( [
			{
				question: __( 'Choose how to connect' ),
				options: providerOptions,
			},
		] );
		const selectedLabel = Object.values( answer )[ 0 ] as string;
		const selectedProvider = labelToProvider.get( selectedLabel );
		if ( selectedProvider ) {
			try {
				await connect( selectedProvider );
				if ( await isProviderConnected( selectedProvider ) ) {
					await switchProvider( selectedProvider, false );
					await showSignedInUser();
					showCapabilitiesOnConnect = false;
					ui.showCapabilities();
				}
			} catch ( error ) {
				if ( ! isPromptAbortError( error ) ) {
					if ( error instanceof LoggerError ) {
						ui.showError( error.message );
					} else {
						throw error;
					}
				}
			}
		}
	} else {
		await showSignedInUser();
		if ( ! ( await isProviderConnected( currentProvider ) ) ) {
			ui.showInfo(
				sprintf(
					/* translators: 1: provider name, 2: a provider id such as anthropic */
					__( '%1$s isn’t connected. Use /connect %2$s to connect it.' ),
					getProvider( currentProvider ).label,
					currentProvider
				)
			);
		}
	}

	let person = CHAT_PERSON as ReturnType< typeof chatPerson >;
	let answeringAgent: ChatAuthor | undefined;

	async function persistQuestions(
		questions: AskUserQuestion[],
		endsTurn = false
	): Promise< void > {
		for ( const question of questions ) {
			await append( ( sm ) =>
				appendStudioEntry( sm, 'studio.agent_question', {
					author: answeringAgent,
					question: question.question,
					options: question.options.map( ( option ) => ( {
						label: option.label,
						description: option.description,
						...( option.image ? { image: option.image } : {} ),
					} ) ),
					multiSelect: question.multiSelect,
					...( endsTurn ? { endsTurn } : {} ),
					...( question.confirmation ? { confirmation: question.confirmation } : {} ),
				} )
			);
		}
	}

	async function askUserAndPersistAnswers(
		questions: AskUserQuestion[]
	): Promise< Record< string, string > > {
		await persistQuestions( questions );

		// A declined question is not something the user said.
		const unattended = ui instanceof JsonAdapter && ui.unattended;
		if ( ! ( ui instanceof JsonAdapter ) ) {
			void notifyTerminal( __( 'Studio Code needs your answer' ) );
		}
		const answers = await ui.askUser( questions );
		for ( const question of unattended ? [] : questions ) {
			const answer = answers[ question.question ];
			if ( typeof answer !== 'string' || ! answer.trim() ) {
				continue;
			}
			await append( ( sm ) =>
				appendStudioEntry( sm, 'studio.user_prompt', {
					author: person,
					text: answer,
					source: 'ask_user',
					sitePath: ui.activeSite?.path,
				} )
			);
		}

		return answers;
	}

	async function runAgentTurn(
		prompt: string,
		displayMessage = prompt,
		images: StudioChatImage[] = [],
		files: StudioChatFileAttachment[] = [],
		visualAnnotations?: StudioVisualAnnotationSummary[],
		requestedTurnId?: string,
		reply?: ReplyReference,
		mentions?: ChatMention[]
	): Promise< { status: TurnStatus; sessionId: string; turnId: string; edits?: number } > {
		// The quota-based default must land before the turn captures its model.
		await wpcomDefaultModelResolution;
		await maybeAutoSwitchProvider();
		const sm = await ensureSession();
		const sessionId = sm.getSessionId();
		const thinking = resolveSessionThinking( sm.getEntries(), currentModel );
		const site = ui.activeSite;
		const remoteSite = site?.remoteSite;
		const entries = sm.getEntries();
		const savedMembers = getChatMembers( entries, remoteSite );
		person = chatPerson( await readAuthToken() );
		let members = resolveMentionedMembers(
			withChatPerson( savedMembers, person ),
			mentions,
			remoteSite
		);
		if ( members !== savedMembers )
			await append( ( s ) => appendStudioEntry( s, 'studio.chat_members', { members } ) );
		const responders = decideResponders( {
			members: availableChatMembers( members, remoteSite ),
			author: person,
			mentions,
		} ).map( ( member ) => ( { member, depth: 0 } ) );
		const providerContext = {
			sessionId,
			siteId: remoteSite,
			connectRemote: resolveSiteAgent,
			connectStudio: () =>
				resolveAiConnection( currentProvider, currentModel, { sessionId, thinking } ),
		};
		const firstConnection =
			responders[ 0 ] &&
			( await runChatAgentTurn( responders[ 0 ].member, providerContext, ( ai ) => ai ) );
		if ( ui instanceof AiChatUI )
			ui.showAgentNames = members.filter( ( member ) => member.kind === 'agent' ).length > 1;

		ui.beginAgentTurn( sessionId );

		// The active site rides to the runtime, which states it in the system
		// prompt. Remote (WordPress.com) sites only have a URL and site ID; local
		// sites have a filesystem path and running state.
		let enrichedPrompt = formatReplyPrompt( prompt, reply );
		const siteData = await refreshActiveSite( site );

		// Non-image files ride as absolute-path references the agent reads with
		// its file tools (images travel separately as multimodal content blocks).
		if ( files.length > 0 ) {
			enrichedPrompt = `${ enrichedPrompt }${ buildAttachedFilesPromptBlock( files ) }`;
		}

		// Before the agent changes anything, so restoring it undoes the whole turn. A turn whose
		// checkpoint fails still runs, noting why.
		let checkpoint: StudioUserPromptData[ 'checkpoint' ];
		let checkpointError: string | undefined;
		if ( siteData && ( await hasAutomaticCheckpoints( siteData ) ) ) {
			( { checkpoint, error: checkpointError } = await saveTurnCheckpoint(
				siteData,
				displayMessage,
				ui
			) );
			if ( checkpointError && ! isJsonMode ) {
				ui.showInfo(
					sprintf(
						/* translators: %s: why the checkpoint couldn't be saved */
						__( 'No checkpoint was saved for this prompt: %s' ),
						checkpointError
					)
				);
			}
		}

		await persistSessionContext();

		// Sole emitter of the chat events: every surface forks this process, and only this layer holds
		// the provider, model and outcome together. `channel` separates them.
		const tracksProps = {
			turn_id: z.string().uuid().safeParse( requestedTurnId ).data ?? crypto.randomUUID(),
			...getAiTracksIdentity( sessionId ),
			...( await getAiTurnTracksProps( currentProvider, currentModel ) ),
			thinking: thinking ?? 'default',
		};
		const turnStartedAt = Date.now();
		await recordChatTracksEvent( TRACKS_EVENTS.CODE_MESSAGE_SENT, () => ( {
			...tracksProps,
			// Only ever a catalog name.
			ability_name: resolveSkillFromPrompt( prompt ),
			has_images: images.length > 0,
			has_files: files.length > 0,
		} ) );

		// Studio marker for the typed prompt; pi appends the real UserMessage.
		await append( ( s ) =>
			appendStudioEntry( s, 'studio.user_prompt', {
				author: chatAuthor( person ),
				mentions,
				text: displayMessage,
				source: 'prompt',
				inputId: tracksProps.turn_id,
				reply,
				sitePath: site?.path,
				attachments: buildChatAttachmentSummaries( images, files ),
				visualAnnotations,
				...( checkpoint ? { checkpoint } : {} ),
				...( checkpointError ? { checkpointError } : {} ),
			} )
		);

		const turnState: { status: TurnStatus; errorMessage?: string; failure?: unknown } = {
			status: 'interrupted',
		};
		const turnStats = createTurnStatsTracker();
		let edits: number | undefined;
		let statsComplete = true;

		let initialPromptStarted = false;
		let interrupted = false;
		let endsTurn = false;
		const steering = new Map<
			string,
			{ id: string; payload: StudioAiSessionInputPayload; resolve: ( delivered: boolean ) => void }
		>();
		const photo =
			! remoteSite && firstConnection && ! firstConnection.stream
				? await prepareGalleryEdit(
						host,
						images,
						reply,
						sessionId,
						tracksProps.turn_id,
						Boolean( visualAnnotations?.length )
				  )
				: undefined;
		if ( photo ) enrichedPrompt += '\n\n' + photo.context;
		const releaseSession = holdAiSession( sessionId );
		let galleryImportFailed = false;
		let agentQuery: ReturnType< typeof agent.runTurn > | undefined;
		const answeredRuns: Array< ReturnType< typeof agent.runTurn > > = [];
		let response: { mentions?: ChatMention[] } = {};
		const runResponder = (
			member: ChatAgentDefinition,
			ai: NonNullable< typeof firstConnection >,
			additionalReply: boolean
		) =>
			agent.runTurn( {
				person: chatAuthor( person ),
				mentions,
				attributeAuthors:
					members.length > 2 ||
					members.some( ( member ) => member.kind === 'agent' && member.id !== STUDIO_AGENT.id ),
				attribution: { author: chatAuthor( member ), inReplyTo: tracksProps.turn_id },
				additionalReply,
				liveGalleryEdit:
					remoteSite && ! ai?.stream && responders.length === 1 && reply?.sessionId === sessionId
						? {
								entryId: reply.entryId,
								turnId: tracksProps.turn_id,
								onImportFailed: () => {
									galleryImportFailed = true;
								},
						  }
						: undefined,
				prompt: enrichedPrompt,
				images,
				ai,
				thinking,
				session: sm,
				activeSite: site,
				onAskUser: ( questions ) => askUserAndPersistAnswers( questions ),
				// A Studio app shows the questions in the chat and sends the answer as the next message.
				onShowQuestions:
					ui instanceof JsonAdapter && ui.showsQuestionsInChat
						? async ( questions ) => {
								endsTurn = true;
								await persistQuestions( questions, true );
								ui.showQuestions( questions );
						  }
						: undefined,
				unattended: ui instanceof JsonAdapter && ui.unattended,
				onConnecting: ( connecting ) => ui.setConnecting( connecting ),
				onEvent: ( event ) => {
					if ( event.type === 'message_end' && event.message.role === 'assistant' )
						response.mentions = replyMentions( event.message );
					if ( event.type === 'message_start' && event.message.role === 'user' ) {
						// Pi delivers the initial user message, then steers in submission order.
						// It can rewrite their text when it resizes an attached image.
						const queued = initialPromptStarted ? steering.values().next().value : undefined;
						initialPromptStarted = true;
						if ( queued ) {
							const { payload, id } = queued;
							steering.delete( id );
							const data: StudioCustomEntryDataMap[ 'studio.user_prompt' ] = {
								author: person,
								text: payload.displayMessage ?? payload.prompt,
								source: 'steer',
								inputId: id,
								reply: payload.reply,
								sitePath: site?.path,
								attachments: buildChatAttachmentSummaries(
									payload.images ?? [],
									payload.files ?? []
								),
								visualAnnotations: payload.visualAnnotations,
							};
							appendStudioEntry( sm, 'studio.user_prompt', data );
							if ( ui instanceof JsonAdapter )
								emitEvent( {
									type: 'steer.result',
									timestamp: new Date().toISOString(),
									id,
									delivered: true,
									prompt: data,
								} );
							else ui.addUserMessage( data.text );
							queued.resolve( true );
						}
					}
					ui.handleEvent( event );
					try {
						turnStats.handleEvent( event );
					} catch {
						statsComplete = false;
						// Stats only feed analytics, which must never break the chat.
					}
					// An `agent_end` with `willRetry` is not final — the session
					// restarts the turn after a backoff.
					if ( event.type !== 'agent_end' || event.willRetry ) {
						return;
					}
					const result = getAgentEndTurnResult( event );
					if ( result.interrupted ) {
						turnState.status = 'interrupted';
					} else {
						turnState.status = result.success ? 'success' : 'error';
					}
					turnState.errorMessage = getAgentEndFailure( event )?.message || undefined;
					turnState.failure = turnState.errorMessage;
				},
			} );

		ui.onSteer = async ( id, payload ) => {
			const active = agentQuery;
			if (
				! active ||
				interrupted ||
				payload.mentions?.length ||
				members.filter( ( member ) => member.kind === 'agent' ).length > 1
			)
				return false;
			const images = validateStudioChatImages( payload.images );
			const files = validateStudioChatFiles( payload.files );
			const text =
				formatReplyPrompt( payload.prompt, validateReplyReference( payload.reply ) ) +
				( files.length ? buildAttachedFilesPromptBlock( files ) : '' );
			return new Promise< boolean >( ( resolve, reject ) => {
				steering.set( id, { id, payload, resolve } );
				void active.steer( text, images ).then(
					( accepted ) => {
						if ( ! accepted ) {
							steering.delete( id );
							resolve( false );
						}
					},
					( error ) => {
						steering.delete( id );
						reject( error );
					}
				);
			} );
		};
		ui.onInterrupt = () => {
			interrupted = true;
			void agentQuery?.interrupt();
		};

		const consumeAgentTurnResult = ( async () => {
			for ( const [ index, { member, depth } ] of responders.entries() ) {
				if ( interrupted ) break;
				answeringAgent = chatAuthor( member );
				if ( ui instanceof JsonAdapter ) ui.answeringAgent = answeringAgent;
				initialPromptStarted = index > 0;
				response = {};
				agentQuery =
					index === 0
						? runResponder( member, firstConnection!, false )
						: await runChatAgentTurn( member, providerContext, ( ai ) =>
								runResponder( member, ai, true )
						  );
				answeredRuns.push( agentQuery );
				await agentQuery.result;
				agentQuery = undefined;
				for ( const item of steering.values() ) item.resolve( false );
				steering.clear();
				if ( interrupted || endsTurn || turnState.status !== 'success' ) break;
				const nextMentions = response.mentions;
				if ( nextMentions?.length && depth < 3 ) {
					const roster = resolveMentionedMembers( members, nextMentions, remoteSite );
					if ( roster !== members )
						await append( ( s ) =>
							appendStudioEntry( s, 'studio.chat_members', { members: roster } )
						);
					members = roster;
					responders.push(
						...decideResponders( {
							members: availableChatMembers( members, remoteSite ),
							author: answeringAgent,
							mentions: nextMentions,
							depth,
						} ).map( ( member ) => ( { member, depth: depth + 1 } ) )
					);
				}
			}
			if ( ! responders.length ) turnState.status = 'success';
			if ( interrupted ) turnState.status = 'interrupted';
		} )().catch( ( error ) => {
			turnState.status = interrupted ? 'interrupted' : 'error';
			turnState.failure = error;
			turnState.errorMessage = interrupted ? undefined : getErrorMessage( error );
			if ( interrupted ) return;
			// If the UI already surfaced a descriptive terminal error (e.g.
			// the AI usage cap was reached), suppress the generic SDK exit
			// error (e.g. "Claude Code process exited with code 1").
			if ( ! ( ui instanceof AiChatUI && ui.hasErrorBeenSurfaced() ) ) {
				ui.showError( getErrorMessage( error ) );
			}
			// In JSON mode there's no interactive retry, so re-throw and let
			// the caller record the error.
			if ( isJsonMode ) {
				throw error;
			}
		} );

		try {
			await consumeAgentTurnResult;
		} finally {
			ui.onSteer = null;
			ui.onInterrupt = null;
			if ( ui instanceof JsonAdapter ) ui.answeringAgent = undefined;
			try {
				galleryImportFailed =
					( await photo?.finish( turnState.status === 'success', site?.path ) ) === 'import-failed';
			} catch ( error ) {
				turnState.status = 'error';
				turnState.failure = error;
				turnState.errorMessage = __( 'Couldn’t save the edited image. The original is unchanged.' );
			}
			for ( const item of steering.values() ) item.resolve( false );
			steering.clear();
			await append( ( s ) =>
				appendStudioEntry( s, 'studio.turn_closed', {
					status: turnState.status,
					...( galleryImportFailed && { galleryImportFailed } ),
					...( turnState.status === 'error' && turnState.errorMessage
						? { errorMessage: turnState.errorMessage }
						: {} ),
				} )
			);
			// A terminal chat stays open, so it keeps its session.
			if ( isJsonMode ) {
				await releaseSession();
			}
			// No `errorMessage`: raw error text can embed paths and site names.
			await recordChatTracksEvent( TRACKS_EVENTS.CODE_TURN_COMPLETED, () => {
				const stats = turnStats.getProps( {
					outcome: turnState.status,
					failure: turnState.failure,
					site,
					hasTool: ( name ) => answeredRuns.some( ( run ) => run.hasTool( name ) ),
				} );
				edits = statsComplete ? stats.edits : undefined;
				return {
					...tracksProps,
					outcome: turnState.status,
					duration_ms: Date.now() - turnStartedAt,
					...stats,
					edits,
				};
			} );
			if ( ui instanceof AiChatUI && ui.hasQueuedPrompts && turnState.status !== 'success' )
				ui.pauseQueue();
			ui.endAgentTurn();
		}

		return {
			status: turnState.status,
			sessionId,
			turnId: tracksProps.turn_id,
			edits,
		};
	}

	// JSON mode: single turn, then exit
	if ( isJsonMode && options.initialMessage ) {
		try {
			const displayMessage = options.initialDisplayMessage ?? options.initialMessage;
			ui.addUserMessage( displayMessage );
			const result = await runAgentTurn(
				options.initialMessage,
				displayMessage,
				options.initialImages,
				options.initialFiles,
				options.initialVisualAnnotations,
				options.initialTurnId,
				options.initialReply,
				options.initialMentions
			);
			const jsonStatus = result.status === 'interrupted' ? 'error' : result.status;
			( ui as JsonAdapter ).emitTurnCompleted( jsonStatus, result.sessionId, {
				turnId: result.turnId,
				edits: result.edits,
			} );
		} catch ( error ) {
			process.exitCode = 1;
			handleAgentTurnError( error );
			( ui as JsonAdapter ).emitTurnCompleted( 'error', session?.getSessionId() ?? '' );
		} finally {
			ui.stop();
			await closeSharedBrowser();
		}
		return;
	}

	// Run initial message before entering the input loop
	if ( options.initialMessage ) {
		const displayMessage = options.initialDisplayMessage ?? options.initialMessage;
		ui.addUserMessage( displayMessage );
		try {
			await runAgentTurn(
				options.initialMessage,
				displayMessage,
				options.initialImages,
				options.initialFiles,
				options.initialVisualAnnotations,
				options.initialTurnId,
				options.initialReply,
				options.initialMentions
			);
		} catch ( error ) {
			handleAgentTurnError( error );
		}
	}

	if ( ! ( ui instanceof AiChatUI ) ) {
		throw new Error( 'Interactive mode requires AiChatUI adapter' );
	}

	const slashCommandContext: SlashCommandContext = {
		ui,
		get currentModel() {
			return currentModel;
		},
		set currentModel( value ) {
			currentModel = value;
			// An explicit pick wins over the pending quota-based default.
			quotaDefaultApplicable = false;
		},
		get currentProvider() {
			return currentProvider;
		},
		get showCapabilitiesOnConnect() {
			return showCapabilitiesOnConnect;
		},
		set showCapabilitiesOnConnect( value ) {
			showCapabilitiesOnConnect = value;
		},
		switchProvider,
		connect,
		maybeAutoSwitchProvider,
		persistSessionContext,
		persistThinking,
		async getSessionId() {
			return ( await ensureSession() ).getSessionId();
		},
		async readThinking() {
			return resolveSessionThinking( ( await ensureSession() ).getEntries(), currentModel );
		},

		async branchChat() {
			if ( ui.hasQueuedPrompts ) {
				ui.showInfo( __( 'Finish queued messages before branching.' ) );
				return;
			}
			const sm = await ensureSession();
			const entries = sm.getEntries();
			const seen = new Set< string >();
			const targets = entries
				.flatMap( ( entry ) => {
					if ( entry.type !== 'message' || entry.message.role !== 'assistant' ) return [];
					const boundary = getCompletedTurnBoundary( entries, entry.id );
					const text = entry.message.content
						.filter( ( block ) => block.type === 'text' )
						.map( ( block ) => ( 'text' in block ? block.text : '' ) )
						.join( ' ' )
						.trim();
					return boundary && text ? [ { entryId: entry.id, boundary, text } ] : [];
				} )
				.reverse()
				.filter( ( target ) => {
					if ( seen.has( target.boundary ) ) return false;
					seen.add( target.boundary );
					return true;
				} );
			if ( ! targets.length ) {
				ui.showInfo( __( 'No completed turns to branch from yet.' ) );
				return;
			}
			const options = targets.map( ( target, index ) => ( {
				label: `${ target.text.replace( /\s+/g, ' ' ).slice( 0, 100 ) } (${ index + 1 })`,
				description: '',
			} ) );
			const answer = await ui.chooseBranch( options );
			const target = targets[ options.findIndex( ( option ) => option.label === answer ) ];
			if ( ! target ) return;
			const summary = await branchSession(
				getSessionsDirectory(),
				sm.getSessionId(),
				target.entryId
			);
			const loaded = await loadHydratedAiSession( getSessionsDirectory(), summary.id );
			session = await agent.sessions.open( summary.filePath );
			ui.setAutoMode( await readAgentAutoMode( summary.id ) );
			const context = resolveResumeSessionContext( loaded );
			if ( context.provider ) {
				currentProvider = context.provider;
				ui.currentProvider = currentProvider;
			}
			if ( context.model ) {
				currentModel = context.model;
				ui.currentModel = currentModel;
			}
			ui.clearTranscript();
			replaySessionHistory( ui, loaded.entries );
			ui.showInfo( __( 'Branched conversation · using the same site' ) );
		},
		async replyToMessage( query ) {
			const sm = await ensureSession();
			const messages = getReplyMessages( sm.getEntries() )
				.reverse()
				.filter(
					( message ) =>
						! query || message.text.toLocaleLowerCase().includes( query.toLocaleLowerCase() )
				)
				.slice( 0, 20 );
			const choices = [
				{ label: __( 'Clear reply' ), description: '' },
				...messages.map( ( message, index ) => ( {
					label: `${ getMessagePreview( message.text ).slice( 0, 90 ) } (${ index + 1 })`,
					description: message.role === 'user' ? __( 'You' ) : __( 'WordPress Studio' ),
				} ) ),
			];
			const selected = await ui.chooseReply( __( 'Reply to a message' ), choices );
			if ( selected === choices[ 0 ].label ) ui.setReply( undefined );
			else {
				const index = choices.findIndex( ( choice ) => choice.label === selected ) - 1;
				if ( messages[ index ] )
					ui.setReply( {
						sessionId: sm.getSessionId(),
						entryId: messages[ index ].entryId,
						excerpt: messages[ index ].text.slice( 0, 4000 ),
					} );
			}
		},
		async clearSession() {
			ui.setReply( undefined );
			session = await agent.sessions.create();
			ui.setAutoMode( await readAgentAutoMode() );
			ui.clearTranscript();
			ui.showWelcome();
			ui.showInfo( __( 'Conversation cleared' ) );
			await persistSessionContext();
			const site = ui.activeSite;
			if ( site ) {
				await append( ( sm ) =>
					appendStudioEntry( sm, 'studio.site_selected', {
						siteName: site.name,
						sitePath: site.path,
						siteId: site.id,
						remoteSite: site.remoteSite,
						url: site.url,
					} )
				);
			}
		},
	};

	// --- Main loop ---
	try {
		while ( true ) {
			const prompt = await ui.waitForInput();
			const trimmedPrompt = prompt.trim();

			// Match the exact prompt: `/clear foo` falls through to the AI agent
			// rather than running `/clear`.
			const cmd = trimmedPrompt.startsWith( '/' )
				? getActiveSlashCommands().find(
						( c ) =>
							`/${ c.name }` === trimmedPrompt ||
							( c.argument && trimmedPrompt.startsWith( `/${ c.name } ` ) )
				  )
				: undefined;
			if ( cmd ) {
				if ( cmd.handler ) {
					const result = await cmd.handler( prompt, slashCommandContext );
					if ( result === 'break' ) {
						break;
					}
				} else {
					// Skill command — no handler, route to agent
					ui.addUserMessage( prompt );
					try {
						await runAgentTurn(
							buildSkillInvocationPrompt( cmd.name ),
							prompt,
							[],
							[],
							undefined,
							undefined,
							ui.consumeReply()
						);
					} catch ( error ) {
						handleAgentTurnError( error );
					}
				}
				continue;
			}

			ui.addUserMessage( prompt );
			try {
				await runAgentTurn( prompt, prompt, [], [], undefined, undefined, ui.consumeReply() );
			} catch ( error ) {
				handleAgentTurnError( error );
			}
		}
	} finally {
		ui.stop();
		process.exit( 0 );
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: '$0 [message]',
		describe: __( 'Start an interactive AI chat to build WordPress sites' ),
		builder: ( yargs ) => {
			const chain = yargs
				.positional( 'message', {
					type: 'string',
					description: __( 'Initial message to send to the AI agent' ),
				} )
				.option( 'path', {
					hidden: true,
				} )
				.option( 'site-name', {
					type: 'string',
					hidden: true,
					description: __( 'Name of the active WordPress site' ),
				} )
				.option( 'json', {
					type: 'boolean',
					default: false,
					description: __( 'Output events as NDJSON to stdout (headless mode)' ),
				} )
				.option( 'resume-session', {
					type: 'string',
					hidden: true,
					description: __( 'SDK session ID to resume (for JSON mode multi-turn)' ),
				} )
				.option( 'permission-response', {
					type: 'string',
					hidden: true,
					description: __( 'JSON-encoded answers to what the agent asks in this run, by question' ),
				} );

			return chain.check( ( argv ) => {
				if ( argv.json && ! argv.message ) {
					throw new Error( __( '--json requires an initial message argument' ) );
				}
				return true;
			} );
		},
		handler: async ( argv ) => {
			try {
				const typedArgv = argv as {
					message?: string;
					json?: boolean;
					resumeSession?: string;
					permissionResponse?: string;
					siteName?: string;
				};

				const adapter: AiOutputAdapter = typedArgv.json ? new JsonAdapter() : new AiChatUI();

				const initialMessage = typedArgv.message;

				if ( adapter instanceof JsonAdapter && typedArgv.permissionResponse ) {
					adapter.permissionResponse = JSON.parse( typedArgv.permissionResponse ) as Record<
						string,
						string
					>;
				}

				const sitePath = typeof argv.path === 'string' ? argv.path : undefined;
				let activeSite: { id?: string; name: string; path: string } | undefined;
				if ( sitePath && typedArgv.siteName ) {
					activeSite = { name: typedArgv.siteName, path: sitePath };
				} else if ( sitePath ) {
					const matchedSite = await findSiteByFolder( sitePath );
					if ( matchedSite ) {
						activeSite = { id: matchedSite.id, name: matchedSite.name, path: matchedSite.path };
					}
				}
				await runCommand( {
					adapter,
					initialMessage,
					resumeSessionId: typedArgv.resumeSession,
					showLegacyCommandNotice: argv._[ 0 ] === 'ai',
					activeSite,
				} );
			} catch ( error ) {
				if ( error instanceof LoggerError ) {
					logger.reportError( error );
				} else {
					const loggerError = new LoggerError( __( 'AI agent failed' ), error );
					logger.reportError( loggerError );
				}
			}
		},
	} );
};

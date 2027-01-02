import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager, type AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import {
	addAssistantMessageUsage,
	createAgent,
	createTokenUsage,
	type AskUserHandler,
	type AskUserQuestion,
	type HostSite,
	type SiteInfo,
} from '@studio/agent/node';
import { findLastAssistant } from '@studio/agent/protocol/session-events';
import {
	DEFAULT_PROVIDER_ID,
	findAiModel,
	getDefaultAiModel,
	servesAiModel,
	type AiModelId,
	type AiProviderId,
} from '@studio/providers';
import { refreshActiveSite } from 'cli/ai/active-site';
import {
	resolveAiConnection,
	resolveInitialAiProvider,
	resolveUnavailableAiProvider,
} from 'cli/ai/auth';
import { matchesStopRule } from 'cli/ai/eval-stop';
import { type ModelRequestRecord } from 'cli/ai/eval-timing';
import { cliAgentHost, connectedRemoteSites } from 'cli/ai/host';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { saveSnapshotToConfig } from 'cli/lib/snapshots';
import { uiSettings } from 'cli/ai/ui-control';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import type {
	UiControlAction,
	UiControlResult,
	UiTabState,
} from '@studio/agent/protocol/ui-control';
import type { HarnessInput, HarnessContext, HarnessTranscript } from './types';

function extractToolCalls( event: AgentSessionEvent ) {
	if ( event.type !== 'message_end' || event.message.role !== 'assistant' ) {
		return [];
	}
	return event.message.content
		.filter(
			(
				block
			): block is Extract< ( typeof event.message.content )[ number ], { type: 'toolCall' } > =>
				block.type === 'toolCall'
		)
		.map( ( block ) => ( {
			id: block.id,
			name: block.name,
			input: block.arguments as Record< string, unknown >,
		} ) );
}

type ToolCallRecord = {
	id: string;
	name: string;
	input: unknown;
};

type ToolEvent = {
	toolUseId: string;
	toolName: string;
	input: unknown;
	startedAtMs: number;
	endedAtMs?: number;
	durationMs?: number;
	isError?: boolean;
	// Length of the result's text block: what the tool adds to the context.
	outputChars?: number;
	turnIndex: number;
};

type FirstToolError = {
	toolUseId: string | null;
	toolName: string | null;
	input?: unknown;
	error: string;
	turnIndex: number;
};

function extractTextSegments( event: AgentSessionEvent ): string[] {
	if ( event.type !== 'message_end' || event.message.role !== 'assistant' ) {
		return [];
	}
	return event.message.content
		.filter( ( block ): block is { type: 'text'; text: string } => block.type === 'text' )
		.map( ( block ) => block.text );
}

function extractToolResult( event: AgentSessionEvent ): {
	toolUseId: string;
	isError: boolean;
	text?: string;
	images?: Array< { mimeType: string; data: string } >;
	details?: unknown;
} | null {
	if ( event.type !== 'tool_execution_end' ) {
		return null;
	}
	const result = event.result as
		| {
				content?: Array< { type: string; text?: string; data?: string; mimeType?: string } >;
				details?: unknown;
		  }
		| undefined;
	let text: string | undefined;
	let images: Array< { mimeType: string; data: string } > | undefined;
	if ( result?.content && Array.isArray( result.content ) ) {
		const textBlock = result.content.find(
			( b ): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string'
		);
		if ( textBlock ) text = textBlock.text;
		const imageBlocks = result.content.filter(
			( b ): b is { type: 'image'; data: string; mimeType?: string } =>
				b.type === 'image' && typeof b.data === 'string'
		);
		if ( imageBlocks.length > 0 ) {
			images = imageBlocks.map( ( b ) => ( { mimeType: b.mimeType ?? '', data: b.data } ) );
		}
	}
	return {
		toolUseId: event.toolCallId,
		isError: event.isError,
		text,
		images,
		details: result?.details,
	};
}

// Saves a made-up preview in the case's config, as the real command does once WordPress.com has
// built one.
async function createFakePreview( site: HostSite ) {
	const { id: userId } = await requireAuthToken();
	const id = Date.now();
	const url = `https://studio-eval-preview-${ id }.wpcomstaging.com`;
	const name = `${ site.name } Preview`;
	return saveSnapshotToConfig( site.path, { id, name, url }, userId, name );
}

// Stands in for a Studio app whose UI the agent controls: the email log is closed, and there are
// two more chats.
function createFakeApp() {
	let tabs: UiTabState[] = [
		{ id: 'tab-1', kind: 'frontend', path: '/', title: 'Home', selected: true },
	];
	const chats = [ 'Pick a font', 'Fix the footer' ].map( ( title, index ) => ( {
		id: `chat-${ index + 1 }`,
		title,
		archived: false,
		pinned: false,
		running: false,
	} ) );
	return async ( action: UiControlAction ): Promise< UiControlResult > => {
		switch ( action.type ) {
			case 'state.get':
				return {
					ok: true,
					data: { panel: tabs.length ? 'open' : 'closed', sidebar: 'open', tabs, settings: null },
				};
			case 'tabs.open': {
				const id = `tab-${ tabs.length + 1 }`;
				tabs = [
					...tabs.map( ( tab ) => ( { ...tab, selected: false } ) ),
					{
						id,
						kind: action.kind ?? 'frontend',
						path: action.path ?? '/',
						title: null,
						selected: true,
					},
				];
				return { ok: true, data: { tabs } };
			}
			case 'chats.list':
				return { ok: true, data: { chats } };
			case 'chats.update':
				return { ok: true, data: { id: action.sessionId, ...action.patch } };
			default:
				return { ok: true };
		}
	};
}

export async function runStudioConversation(
	input: HarnessInput,
	ctx: HarnessContext
): Promise< HarnessTranscript > {
	const questions: HarnessTranscript[ 'questions' ] = [];
	const pendingAnswers = [ ...( input.answers ?? [] ) ];
	const answerNext = ( { question, options, confirmation }: AskUserQuestion ) => {
		const answer = pendingAnswers.shift()?.label ?? 'Cancel';
		questions.push( {
			question,
			options: options.map( ( option ) => option.label ),
			previews: options.filter( ( option ) => option.image ).length,
			answer,
			...( confirmation ? { details: confirmation.details } : {} ),
		} );
		return answer;
	};
	let activeSite = ctx.activeSite && { ...ctx.activeSite };
	const editedSite = ctx.activeSite?.name;
	let userEdit: Promise< void > | undefined;
	const editAsUser = () =>
		( userEdit ??= ( async () => {
			if ( ! input.userEdit || ! editedSite ) return;
			const { exitCode, stdout, stderr } = await cliAgentHost.sites.wpCli(
				await cliAgentHost.sites.resolve( editedSite ),
				[ 'eval', input.userEdit.php ]
			);
			if ( exitCode !== 0 || stdout.includes( 'SEED_ERROR' ) ) {
				throw new Error( `The user's edit failed: ${ stderr || stdout }` );
			}
		} )() );
	const evalHost = {
		...cliAgentHost,
		sites: {
			...cliAgentHost.sites,
			wpCli: async ( ...args: Parameters< typeof cliAgentHost.sites.wpCli > ) => {
				await userEdit;
				return cliAgentHost.sites.wpCli( ...args );
			},
		},
		selectSite: ( site: SiteInfo ) => {
			activeSite = site;
		},
		// The real sendFeedback files a report with the Studio team under the eval user's login,
		// so a case that fails by sending feedback would still deliver it.
		sendFeedback: async () => ( { feedbackId: 0 } ),
		// A real preview is a site hosted on the eval user's account.
		previews: { ...cliAgentHost.previews, create: createFakePreview },
	};
	// Seeded connections are made up, so filling them in from the account would report them gone.
	const host = ctx.seededRemoteSites
		? {
				...evalHost,
				sync: {
					...evalHost.sync,
					connectedSites: ( site: HostSite ) => connectedRemoteSites( site, false ),
				},
		  }
		: evalHost;
	const agent = createAgent( {
		host:
			input.ui || input.uiControl
				? {
						...host,
						ui: {
							showArtifact: () => {},
							reloadPreview: () => {},
							...( input.uiControl && { control: createFakeApp(), settings: uiSettings } ),
						},
				  }
				: host,
	} );
	const resolvedModel =
		input.model && findAiModel( input.model )
			? ( input.model as AiModelId )
			: getDefaultAiModel( DEFAULT_PROVIDER_ID );
	const evalStartedAt = ctx.startedAt;
	const elapsed = () => Date.now() - evalStartedAt;
	const phaseTimingsMs: Record< string, number > = {};
	let phaseStartedAt = Date.now();

	let aiProvider: AiProviderId = await resolveInitialAiProvider();
	phaseTimingsMs.resolve_initial_provider_ms = Date.now() - phaseStartedAt;

	phaseStartedAt = Date.now();
	aiProvider = ( await resolveUnavailableAiProvider( aiProvider ) ) ?? aiProvider;
	// The model runs on a provider that serves it.
	if ( ! servesAiModel( aiProvider, resolvedModel ) ) {
		aiProvider = findAiModel( resolvedModel )!.provider;
	}
	phaseTimingsMs.resolve_unavailable_provider_ms = Date.now() - phaseStartedAt;

	phaseStartedAt = Date.now();
	const ai = await resolveAiConnection( aiProvider, resolvedModel );
	phaseTimingsMs.resolve_ai_environment_ms = Date.now() - phaseStartedAt;

	const toolCalls: ToolCallRecord[] = [];
	const toolResults: {
		toolUseId: string | null;
		toolName: string | null;
		isError: boolean;
		text?: string;
		images?: Array< { mimeType: string; data: string } >;
		details?: unknown;
	}[] = [];
	const toolEvents: ToolEvent[] = [];
	const requests: ModelRequestRecord[] = [];
	const textSegments: string[] = [];
	const onAskUser: AskUserHandler | undefined = input.answers
		? async ( asked ) =>
				Object.fromEntries(
					asked.map( ( question ) => [ question.question, answerNext( question ) ] )
				)
		: undefined;
	const toolNameById = new Map< string, string >();
	const toolEventById = new Map< string, ToolEvent >();
	let firstToolError: FirstToolError | null = null;
	// Wall-clock per turn, measured between successive assistant messages.
	const turnDurationsMs: number[] = [];
	let turnIndex = 0;
	let numTurns = 0;
	let numTurnsResult: number | null = null;
	let success = false;
	let error: string | null = null;
	let timedOut = false;
	let stoppedAt: { toolUseId: string; toolName: string; index: number } | null = null;
	// From the last assistant message: a provider failure ends the turn with
	// stopReason "error" and its message here, without throwing.
	let stopReason: string | null = null;
	let errorMessage: string | null = null;
	// Summed from each assistant message's usage, so evals can compare the
	// token cost of prompt variants, not just their outcomes.
	const usage = createTokenUsage();

	phaseStartedAt = Date.now();
	// Every run keeps its session JSONL (the full transcript) and reports its
	// path as `sessionFile`; STUDIO_EVAL_SESSION_DIR picks the directory.
	const sessionDir =
		process.env.STUDIO_EVAL_SESSION_DIR?.trim() || path.join( os.tmpdir(), 'studio-eval-sessions' );
	mkdirSync( sessionDir, { recursive: true } );
	const session = SessionManager.create( STUDIO_SITES_ROOT, sessionDir );
	const queryStartedAt = Date.now();
	let turnStart = queryStartedAt;

	const handleEvent = ( event: AgentSessionEvent ): void => {
		if ( event.type === 'message_end' && event.message.role === 'assistant' ) {
			const messageUsage = addAssistantMessageUsage( usage, event );
			const now = Date.now();
			// pi stamps the assistant message just before it sends the request.
			const requestStartedAt = event.message.timestamp || turnStart;
			requests.push( {
				startedAtMs: requestStartedAt - evalStartedAt,
				endedAtMs: now - evalStartedAt,
				durationMs: now - requestStartedAt,
				contextTokens: messageUsage
					? messageUsage.input + messageUsage.cacheRead + messageUsage.cacheWrite
					: 0,
				outputTokens: messageUsage?.output ?? 0,
				stopReason: event.message.stopReason,
				...( event.message.errorMessage ? { errorMessage: event.message.errorMessage } : {} ),
				hasText: event.message.content.some(
					( block ) => block.type === 'text' && block.text.trim() !== ''
				),
				toolCalls: event.message.content.filter( ( block ) => block.type === 'toolCall' ).length,
			} );
			turnDurationsMs.push( now - turnStart );
			turnIndex += 1;
			if ( turnIndex === 1 ) {
				phaseTimingsMs.first_assistant_message_ms = now - queryStartedAt;
			}
			turnStart = now;
		}
		for ( const tc of extractToolCalls( event ) ) {
			if ( input.stopAt && ! stoppedAt && matchesStopRule( tc, input.stopAt ) ) {
				stoppedAt = { toolUseId: tc.id, toolName: tc.name, index: toolCalls.length };
				void query?.interrupt();
			}
			toolCalls.push( tc );
			toolNameById.set( tc.id, tc.name );
			const evt: ToolEvent = {
				toolUseId: tc.id,
				toolName: tc.name,
				input: tc.input,
				startedAtMs: elapsed(),
				turnIndex,
			};
			toolEvents.push( evt );
			toolEventById.set( tc.id, evt );
		}
		textSegments.push( ...extractTextSegments( event ) );

		if ( event.type === 'tool_execution_end' ) {
			const tr = extractToolResult( event );
			if ( tr ) {
				const id = tr.toolUseId;
				const evt = toolEventById.get( id );
				if (
					input.userEdit &&
					! tr.isError &&
					/^(?:write|edit|bash|validate_blocks)$/i.test( evt?.toolName ?? '' ) &&
					JSON.stringify( evt?.input ).includes( '.html' )
				) {
					// A failure surfaces where the edit is awaited.
					editAsUser().catch( () => {} );
				}
				if ( evt ) {
					evt.endedAtMs = elapsed();
					evt.durationMs = evt.endedAtMs - evt.startedAtMs;
					evt.isError = tr.isError;
					evt.outputChars = tr.text?.length ?? 0;
				}
				if ( tr.isError && ! firstToolError ) {
					firstToolError = {
						toolUseId: id,
						toolName: toolNameById.get( id ) ?? null,
						...( evt?.input ? { input: evt.input } : {} ),
						error: tr.text ?? 'Tool returned an error result.',
						turnIndex,
					};
				}
				toolResults.push( {
					toolUseId: id,
					toolName: toolNameById.get( id ) ?? null,
					isError: tr.isError,
					...( tr.text ? { text: tr.text } : {} ),
					...( tr.images ? { images: tr.images } : {} ),
					...( tr.details !== undefined ? { details: tr.details } : {} ),
				} );
			}
		}

		if ( event.type === 'turn_end' ) {
			numTurns += 1;
		}

		if ( event.type === 'agent_end' ) {
			const lastAssistant = findLastAssistant( event.messages );
			success =
				! lastAssistant ||
				( lastAssistant.stopReason !== 'error' && lastAssistant.stopReason !== 'aborted' );
			numTurnsResult = numTurns;
			stopReason = lastAssistant?.stopReason ?? null;
			errorMessage = lastAssistant?.errorMessage ?? null;
		}
	};

	let query: ReturnType< typeof agent.runTurn > | undefined;
	const runTurn = async ( turnPrompt: string ) => {
		query = undefined;
		await refreshActiveSite( activeSite );
		if ( timedOut ) {
			return;
		}
		query = agent.runTurn( {
			prompt: turnPrompt,
			ai,
			session,
			activeSite,
			onEvent: handleEvent,
			onAskUser,
		} );
		phaseTimingsMs.start_ai_agent_ms ??= Date.now() - phaseStartedAt;
		await query.result;
	};

	const timeout = setTimeout( () => {
		timedOut = true;
		void query?.interrupt();
	}, input.timeoutMs ?? 300000 );

	try {
		await runTurn( input.prompt );
		for ( const followUp of input.followUps ?? [] ) {
			if ( timedOut || stoppedAt ) {
				break;
			}
			if ( ctx.beforeFollowUp ) {
				await ctx.beforeFollowUp();
				// The time the runner took is not the next turn's.
				turnStart = Date.now();
			}
			await runTurn( followUp.prompt );
		}
		// An agent that edited the page directly had no copy to go stale: the edit then lands last.
		await editAsUser();
	} catch ( caught ) {
		error = caught instanceof Error ? caught.message : String( caught );
	} finally {
		clearTimeout( timeout );
	}

	return {
		success,
		error,
		timedOut,
		stoppedAt,
		model: resolvedModel,
		numTurns: numTurnsResult,
		stopReason,
		errorMessage,
		usage,
		sessionFile: session.getSessionFile() ?? null,
		phaseTimingsMs,
		requests,
		turnDurationsMs,
		toolCalls,
		toolResults,
		toolEvents,
		firstToolError,
		textSegments,
		questions,
	};
}

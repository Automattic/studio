import fs from 'fs';
import os from 'os';
import path from 'path';
import { runStudioAgentTurn } from '@studio/agent/node/runtime';
import { holdAiSession } from '@studio/agent/node/sessions/manage';
import { resolveResumeSessionContext } from '@studio/agent/node/sessions/context';
import {
	createStudioSession,
	listStudioSessionFiles,
	openStudioSession,
} from '@studio/agent/node/sessions/pi-session';
import { persistSelectedAiProvider, readSelectedAiProvider } from '@studio/common/lib/ai-settings';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { updateConfig } from '@studio/common/lib/config/store';
import { readProviderConfig } from '@studio/common/lib/provider-config';
import { fetchStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import { vi, type Mock } from 'vitest';
import type { AskUserQuestion, StudioAgentHost } from '@studio/agent/node';
import { resolveAiConnection, resolveInitialAiProvider } from 'cli/ai/auth';
import { JsonAdapter } from 'cli/ai/output-adapter';
import { getActiveSlashCommands } from 'cli/ai/slash-commands';
import { AiChatUI } from 'cli/ai/ui';
import { runCommand as runImportCommand } from 'cli/commands/import';
import { runCommand as runPullCommand } from 'cli/commands/pull';
import { runCommand as runArchivePullCommand } from 'cli/commands/pull-archive';
import { listCheckpoints } from 'cli/lib/checkpoints';
import { findSiteByFolder } from 'cli/lib/cli-config/sites';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
import { isProviderConnected } from 'cli/lib/providers';
import { isSiteRunning } from 'cli/lib/site-utils';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { runCommand } from '../index';

type AskUserCallback = ( questions: AskUserQuestion[] ) => Promise< Record< string, string > >;

vi.mock( '@studio/common/lib/auth-token', () => ( {
	readAuthToken: vi.fn(),
} ) );
// The quota-based wpcom default must never hit the network in tests.
vi.mock( '@studio/common/lib/studio-assistant-quota', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/studio-assistant-quota') >() ),
	fetchStudioAssistantQuota: vi.fn().mockResolvedValue( null ),
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );
vi.mock( 'cli/ai/auth', () => ( {
	getStudioUserAgent: () => 'WordPressStudio',
	resolveInitialAiProvider: vi.fn(),
	resolveAiConnection: vi.fn(),
	resolveImageGenerator: vi.fn(),
	resolveUnavailableAiProvider: vi.fn(),
} ) );
vi.mock( 'cli/lib/providers', () => ( {
	connectInTerminal: vi.fn(),
	isProviderConnected: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/ai-settings', () => ( {
	describeAccount: vi.fn().mockReturnValue( { connected: false } ),
	persistSelectedAiProvider: vi.fn(),
	readSelectedAiProvider: vi.fn().mockResolvedValue( 'wpcom' ),
} ) );
vi.mock( '@studio/common/lib/provider-config', () => ( {
	readProviderConfig: vi.fn(),
} ) );
vi.mock( 'cli/lib/cli-config/sites', () => ( {
	findSiteByFolder: vi.fn(),
} ) );
vi.mock( 'cli/lib/site-utils', () => ( {
	isSiteRunning: vi.fn(),
} ) );
vi.mock( 'cli/lib/daemon-client', () => ( {
	disconnectFromDaemon: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( '@studio/agent/node/sessions/context', () => ( {
	resolveResumeSessionContext: vi.fn( () => ( { provider: undefined, model: undefined } ) ),
} ) );
vi.mock( '@studio/agent/node/sessions/pi-session', () => ( {
	createStudioSession: vi.fn(),
	openStudioSession: vi.fn(),
	listStudioSessionFiles: vi.fn(),
} ) );
vi.mock( 'cli/ai/sessions/replay', () => ( { replaySessionHistory: vi.fn() } ) );
vi.mock( '@studio/agent/node/sessions/manage', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/agent/node/sessions/manage') >() ),
	holdAiSession: vi.fn( () => vi.fn() ),
} ) );
vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/well-known-paths') >() ),
	getSessionsDirectory: vi.fn(),
} ) );
vi.mock( '@studio/agent/node/runtime', () => ( {
	// A completed turn so the JSON single-turn path returns instead of looping.
	runStudioAgentTurn: vi.fn( () => ( {
		result: Promise.resolve(),
		interrupt: vi.fn(),
		hasTool: () => true,
	} ) ),
} ) );
vi.mock( 'cli/ai/slash-commands', () => ( { getActiveSlashCommands: vi.fn( () => [] ) } ) );
// The agent's pull and import tools reach these through the turn's host.
vi.mock( 'cli/commands/site/create', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/import', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/pull', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/pull-archive', () => ( { runCommand: vi.fn() } ) );
vi.mock( '@studio/agent/node/browser-utils', () => ( { closeSharedBrowser: vi.fn() } ) );
vi.mock( 'cli/commands/auth/login', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/ai/ui', () => ( { AiChatUI: class AiChatUI {} } ) );
vi.mock( 'cli/logger', () => ( {
	Logger: class {},
	LoggerError: class LoggerError extends Error {},
} ) );

describe( 'AI runCommand — Desktop (JSON mode) provider default', () => {
	let stdoutSpy: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.clearAllMocks();
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'session-id',
			getEntries: () => [],
		} );
		( readAuthToken as Mock ).mockResolvedValue( null );
		// Silence the NDJSON the adapter writes to stdout.
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
	} );

	it( 'sends reply context to the agent while storing the user instruction separately', async () => {
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		const reply = {
			sessionId: 'source',
			entryId: 'earlier-message',
			excerpt: 'First line\nSecond line',
		};
		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'Make it warmer',
			initialReply: reply,
		} );
		expect( runStudioAgentTurn ).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining( {
				prompt: 'Replying to this earlier message:\n> First line\n> Second line\n\nMake it warmer',
			} )
		);
		const sm = await ( createStudioSession as Mock ).mock.results.at( -1 )!.value;
		expect( sm.appendCustomEntry ).toHaveBeenCalledWith(
			'studio.user_prompt',
			expect.objectContaining( { text: 'Make it warmer', reply, inputId: expect.any( String ) } )
		);
	} );

	it( 'acknowledges a correction only after the runtime consumes and records it', async () => {
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		const adapter = new JsonAdapter();
		let finish!: () => void;
		const result = new Promise< void >( ( resolve ) => {
			finish = resolve;
		} );
		const steer = vi.fn().mockResolvedValue( true );
		vi.mocked( runStudioAgentTurn ).mockReturnValueOnce( {
			result,
			interrupt: vi.fn(),
			hasTool: () => true,
			steer,
		} );
		const prompt = 'Check this image';
		const command = runCommand( { adapter, initialMessage: prompt } );
		await vi.waitFor( () => expect( adapter.onSteer ).toBeTypeOf( 'function' ) );
		const image = {
			id: 'img',
			name: 'image.png',
			size: 1,
			mimeType: 'image/png' as const,
			dataBase64: 'eA==',
		};
		const delivery = adapter.onSteer!( 'correction-id', { prompt, images: [ image ] } );
		await vi.waitFor( () => expect( steer ).toHaveBeenCalled() );
		const { onEvent } = vi.mocked( runStudioAgentTurn ).mock.calls.at( -1 )![ 1 ];
		const session = await ( createStudioSession as Mock ).mock.results.at( -1 )!.value;
		onEvent( { type: 'message_start', message: { role: 'user', content: prompt, timestamp: 1 } } );
		expect( session.appendCustomEntry ).not.toHaveBeenCalledWith(
			'studio.user_prompt',
			expect.objectContaining( { source: 'steer' } )
		);
		onEvent( {
			type: 'message_start',
			message: {
				role: 'user',
				timestamp: 2,
				content: [
					{ type: 'text', text: prompt + '\n\n[Image resized to fit model limits]' },
					{ type: 'image', mimeType: image.mimeType, data: image.dataBase64 },
				],
			},
		} );
		finish();
		await command;
		await expect( delivery ).resolves.toBe( true );
		expect( session.appendCustomEntry ).toHaveBeenCalledWith(
			'studio.user_prompt',
			expect.objectContaining( {
				text: prompt,
				source: 'steer',
				inputId: 'correction-id',
			} )
		);
		expect( adapter.onSteer ).toBeNull();
	} );

	it( 'defaults to the wpcom provider on first run when none is configured', async () => {
		( readSelectedAiProvider as Mock ).mockResolvedValue( undefined );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		expect( runStudioAgentTurn ).toHaveBeenCalled();
		expect( persistSelectedAiProvider ).toHaveBeenCalledTimes( 1 );
		expect( persistSelectedAiProvider ).toHaveBeenCalledWith( 'wpcom' );
	} );

	it( 'waits for the quota-based default before pinning wpcom on first run', async () => {
		( readSelectedAiProvider as Mock ).mockResolvedValue( undefined );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( readAuthToken as Mock ).mockResolvedValue( { accessToken: 'wpcom-token' } );
		( fetchStudioAssistantQuota as Mock ).mockImplementation(
			() =>
				new Promise( ( resolve ) =>
					setTimeout( () => resolve( { purchasedRemaining: 100_000 } ), 10 )
				)
		);
		const appendCustomEntry = vi.fn( ( _type: string, _data: { provider?: string } ) => 'id' );
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry,
			getSessionId: () => 'session-id',
			getEntries: () => [],
		} );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		const pin = appendCustomEntry.mock.calls.find(
			( [ type, data ] ) => type === 'studio.session_context' && data.provider !== undefined
		);
		expect( pin?.[ 1 ] ).toMatchObject( { provider: 'wpcom', model: 'balanced' } );
	} );

	it( 'does not override an already-configured provider', async () => {
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'anthropic' );
		( readProviderConfig as Mock ).mockResolvedValue( { method: 'api-key', apiKey: 'saved-key' } );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'anthropic' );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		expect( runStudioAgentTurn ).toHaveBeenCalled();
		expect( persistSelectedAiProvider ).not.toHaveBeenCalled();
	} );
} );

describe( 'AI runCommand — resume by id restores session model', () => {
	let stdoutSpy: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.clearAllMocks();
		( readAuthToken as Mock ).mockResolvedValue( null );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
	} );

	it( 'uses the model recorded in the session rather than the default', async () => {
		// Build a minimal session whose entries record a model_change to a
		// non-default model — the same shape that `resolveSessionModel` reads.
		const sessionEntries = [
			{
				type: 'model_change',
				id: 'e1',
				parentId: null,
				timestamp: '2024-01-01T00:00:00Z',
				modelId: 'strong',
			},
		];
		const mockSm = {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'resume-id-123',
			getEntries: () => sessionEntries,
		};

		( listStudioSessionFiles as Mock ).mockResolvedValue( [ '/sessions/session-1.jsonl' ] );
		( openStudioSession as Mock ).mockResolvedValue( mockSm );

		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			resumeSessionId: 'resume-id-123',
		} );

		expect( runStudioAgentTurn ).toHaveBeenCalledTimes( 1 );
		expect( resolveAiConnection ).toHaveBeenCalledWith( 'wpcom', 'strong', expect.anything() );
	} );
} );

describe( 'AI runCommand — active site banner running state', () => {
	let stdoutSpy: ReturnType< typeof vi.spyOn >;

	const dispatched = () =>
		( runStudioAgentTurn as Mock ).mock.calls[ 0 ][ 1 ] as {
			prompt: string;
			activeSite?: { running: boolean };
		};

	beforeEach( () => {
		vi.clearAllMocks();
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'session-id',
			getEntries: () => [],
		} );
		( readAuthToken as Mock ).mockResolvedValue( null );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
	} );

	it( 'reports the site as running when the daemon says it is', async () => {
		( findSiteByFolder as Mock ).mockResolvedValue( {
			id: 'site-1',
			name: 'My Site',
			path: '/sites/my-site',
		} );
		( isSiteRunning as Mock ).mockResolvedValue( true );

		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			activeSite: { name: 'My Site', path: '/sites/my-site' },
		} );

		// The site rides to the runtime, which states it in the system prompt;
		// the user message stays exactly what the user typed.
		expect( dispatched().prompt ).toBe( 'hello' );
		expect( dispatched().activeSite ).toMatchObject( {
			name: 'My Site',
			path: '/sites/my-site',
			running: true,
		} );
	} );

	// STU-2040 regression guard: the per-turn isSiteRunning check opens a
	// DaemonBus socket; without a disconnect the headless (--json) process
	// never exits after the turn, and the desktop UI hangs in "working".
	it( 'closes the daemon socket after the per-turn running check so headless runs can exit', async () => {
		( findSiteByFolder as Mock ).mockResolvedValue( {
			id: 'site-1',
			name: 'My Site',
			path: '/sites/my-site',
		} );
		( isSiteRunning as Mock ).mockResolvedValue( true );

		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			activeSite: { name: 'My Site', path: '/sites/my-site' },
		} );

		expect( disconnectFromDaemon ).toHaveBeenCalled();
		const checkOrder = ( isSiteRunning as Mock ).mock.invocationCallOrder[ 0 ];
		const disconnectOrder = ( disconnectFromDaemon as Mock ).mock.invocationCallOrder[ 0 ];
		expect( disconnectOrder ).toBeGreaterThan( checkOrder );
	} );

	it( 'treats a site missing from the CLI config as stopped', async () => {
		( findSiteByFolder as Mock ).mockResolvedValue( undefined );

		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			activeSite: { name: 'Gone', path: '/sites/gone' },
		} );

		expect( isSiteRunning ).not.toHaveBeenCalled();
		expect( dispatched().activeSite?.running ).toBe( false );
	} );

	it( 'skips the daemon check for remote sites', async () => {
		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			activeSite: {
				name: 'Live',
				path: '',
				remote: true,
				url: 'https://example.wordpress.com',
				wpcomSiteId: 123,
			},
		} );

		expect( findSiteByFolder ).not.toHaveBeenCalled();
		expect( isSiteRunning ).not.toHaveBeenCalled();
		expect( dispatched().prompt ).toBe( 'hello' );
		expect( dispatched().activeSite ).toMatchObject( { remote: true, wpcomSiteId: 123 } );
	} );
} );

describe( 'AI runCommand — Tracks events', () => {
	beforeEach( () => {
		vi.clearAllMocks();
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'session-id',
			getEntries: () => [],
			getSessionFile: () => '/sessions/session-id.jsonl',
		} );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( recordTracksEvent as Mock ).mockResolvedValue( undefined );
	} );

	const eventNames = () =>
		( recordTracksEvent as Mock ).mock.calls.map( ( [ name ] ) => name as string );

	// JSON mode exits right after the turn, so both events must be awaited rather than
	// fire-and-forget — the wrapper does async work (opt-out check, install id) before the request is
	// even issued. The mock defers past a microtask so a `void` call would still be in flight when
	// the command returns, the way it would be lost to process exit in a real headless run.
	it( 'records both chat events before a headless run returns', async () => {
		const settled: string[] = [];
		( recordTracksEvent as Mock ).mockImplementation( async ( name: string ) => {
			await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
			settled.push( name );
		} );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		expect( eventNames() ).toEqual( [
			TRACKS_EVENTS.CODE_MESSAGE_SENT,
			TRACKS_EVENTS.CODE_TURN_COMPLETED,
		] );
		expect( settled ).toEqual( [
			TRACKS_EVENTS.CODE_MESSAGE_SENT,
			TRACKS_EVENTS.CODE_TURN_COMPLETED,
		] );
		const calls = ( recordTracksEvent as Mock ).mock.calls;
		expect( calls[ 0 ][ 1 ].turn_id ).toEqual( expect.any( String ) );
		expect( calls[ 1 ][ 1 ].turn_id ).toBe( calls[ 0 ][ 1 ].turn_id );
	} );

	it( 'reports the turn outcome and the resolved provider and model', async () => {
		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		const [ , props ] = ( recordTracksEvent as Mock ).mock.calls.find(
			( [ name ] ) => name === TRACKS_EVENTS.CODE_TURN_COMPLETED
		) as [ string, Record< string, unknown > ];
		// `interrupted` because the mocked runtime resolves without an `agent_end` event, which is what
		// promotes the status — the point here is that the recorded outcome tracks `turnState`.
		expect( props ).toMatchObject( {
			outcome: 'interrupted',
			provider: 'wpcom',
			connection_method: 'sign-in',
			model_family: 'studio',
			ai_session_id: 'session-id',
			client: 'studio-code',
		} );
		expect( props.duration_ms ).toBeTypeOf( 'number' );
	} );

	it( 'returns the same turn identity and edit count used by Tracks', async () => {
		const adapter = new JsonAdapter();
		const emit = vi.spyOn( adapter, 'emitTurnCompleted' );
		const turnId = crypto.randomUUID();
		await runCommand( { adapter, initialMessage: 'hello', initialTurnId: turnId } );
		const props = ( recordTracksEvent as Mock ).mock.calls.find(
			( [ name ] ) => name === TRACKS_EVENTS.CODE_TURN_COMPLETED
		)![ 1 ];
		expect( props.turn_id ).toBe( turnId );
		expect( emit ).toHaveBeenCalledWith( expect.any( String ), 'session-id', undefined, {
			turnId,
			edits: props.edits,
		} );
	} );

	it( 'does not accept arbitrary text as a correlation identifier', async () => {
		await runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: 'hello',
			initialTurnId: 'private-input',
		} );
		const props = ( recordTracksEvent as Mock ).mock.calls[ 0 ][ 1 ];
		expect( props.turn_id ).toMatch( /^[0-9a-f-]{36}$/ );
		expect( JSON.stringify( ( recordTracksEvent as Mock ).mock.calls ) ).not.toContain(
			'private-input'
		);
	} );

	it.each( [
		[ undefined, false, 0 ],
		[ 'Read', false, 0 ],
		[ 'Write', true, 0 ],
		[ 'Edit', false, 1 ],
	] as const )(
		'returns successful-turn edit evidence for %s (failed=%s)',
		async ( toolName, isError, expectedEdits ) => {
			( runStudioAgentTurn as Mock ).mockImplementationOnce(
				( _host: unknown, { onEvent }: { onEvent: ( event: unknown ) => void } ) => {
					if ( toolName )
						onEvent( {
							type: 'tool_execution_end',
							toolCallId: 'tool-1',
							toolName,
							result: {},
							isError,
						} );
					onEvent( { type: 'agent_end', messages: [] } );
					return { result: Promise.resolve(), interrupt: vi.fn(), hasTool: () => true };
				}
			);
			const adapter = new JsonAdapter();
			const emit = vi.spyOn( adapter, 'emitTurnCompleted' );
			const turnId = crypto.randomUUID();
			await runCommand( { adapter, initialMessage: 'hello', initialTurnId: turnId } );
			expect( emit ).toHaveBeenCalledWith( 'success', 'session-id', undefined, {
				turnId,
				edits: expectedEdits,
			} );
			expect( recordTracksEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.CODE_TURN_COMPLETED,
				expect.objectContaining( { turn_id: turnId, edits: expectedEdits, outcome: 'success' } )
			);
		}
	);

	it( 'adds the turn stats gathered from the agent events', async () => {
		( runStudioAgentTurn as Mock ).mockImplementationOnce(
			( _host: unknown, { onEvent }: { onEvent: ( event: unknown ) => void } ) => {
				onEvent( {
					type: 'tool_execution_end',
					toolCallId: '1',
					toolName: 'Edit',
					result: {},
					isError: false,
				} );
				return { result: Promise.resolve(), interrupt: vi.fn(), hasTool: () => true };
			}
		);

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		const [ , props ] = ( recordTracksEvent as Mock ).mock.calls.find(
			( [ name ] ) => name === TRACKS_EVENTS.CODE_TURN_COMPLETED
		) as [ string, Record< string, unknown > ];
		expect( props ).toMatchObject( { tool_calls: 1, edits: 1, site_kind: 'none' } );
	} );

	// One call sits on the turn's critical path, the other in a `finally` where a rejection would
	// mask the turn's own error. Analytics must never break the chat.
	it( 'completes the turn even when recording fails', async () => {
		( recordTracksEvent as Mock ).mockRejectedValue( new Error( 'shared.json is locked' ) );

		await expect(
			runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } )
		).resolves.toBeUndefined();
		expect( runStudioAgentTurn ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'completes the turn even when gathering the turn stats fails', async () => {
		( runStudioAgentTurn as Mock ).mockImplementationOnce(
			( _host: unknown, { onEvent }: { onEvent: ( event: unknown ) => void } ) => {
				// The failed tool makes the stats look up its name, which throws.
				onEvent( {
					type: 'tool_execution_end',
					toolCallId: '1',
					toolName: 'wp_cli',
					result: {},
					isError: true,
				} );
				return {
					result: Promise.resolve(),
					interrupt: vi.fn(),
					hasTool: () => {
						throw new Error( 'session disposed' );
					},
				};
			}
		);

		const adapter = new JsonAdapter();
		const endAgentTurn = vi.spyOn( adapter, 'endAgentTurn' );
		const showError = vi.spyOn( adapter, 'showError' );

		await expect( runCommand( { adapter, initialMessage: 'hello' } ) ).resolves.toBeUndefined();
		expect( endAgentTurn ).toHaveBeenCalledTimes( 1 );
		expect( showError ).not.toHaveBeenCalled();
		expect(
			( recordTracksEvent as Mock ).mock.calls.some(
				( [ name ] ) => name === TRACKS_EVENTS.CODE_TURN_COMPLETED
			)
		).toBe( false );
	} );
} );

describe( 'AI runCommand — pinned provider falls back when unusable', () => {
	let stdoutSpy: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.clearAllMocks();
		( readAuthToken as Mock ).mockResolvedValue( null );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( openStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'pinned-session',
			getEntries: () => [],
		} );
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
	} );

	const resumeSession = {
		summary: { id: 'pinned-session', filePath: '/sessions/pinned.jsonl' },
		entries: [],
	} as never;

	it( 'runs on WordPress.com when the pinned provider has no key', async () => {
		( resolveResumeSessionContext as Mock ).mockReturnValue( {
			provider: 'anthropic',
			model: 'claude-sonnet-5-5',
		} );
		( isProviderConnected as Mock ).mockResolvedValue( false );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello', resumeSession } );

		expect( resolveAiConnection ).toHaveBeenCalledWith(
			'wpcom',
			expect.anything(),
			expect.anything()
		);
	} );

	it( 'never rewrites the pin on disk during a fallback run', async () => {
		const appendCustomEntry = vi.fn(
			( _type: string, _data: { provider?: string } ) => 'entry-id'
		);
		( openStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry,
			getSessionId: () => 'pinned-session',
			getEntries: () => [],
		} );
		( resolveResumeSessionContext as Mock ).mockReturnValue( {
			provider: 'anthropic',
			model: 'claude-sonnet-5-5',
		} );
		( isProviderConnected as Mock ).mockResolvedValue( false );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello', resumeSession } );

		const contextWrites = appendCustomEntry.mock.calls.filter(
			( [ type ] ) => type === 'studio.session_context'
		);
		expect( contextWrites.length ).toBeGreaterThan( 0 );
		// Per-turn records carry only the model; a provider here would clobber the pin.
		expect( contextWrites.every( ( [ , data ] ) => data.provider === undefined ) ).toBe( true );
	} );

	it( 'keeps the pin when no global provider was ever saved (Desktop first run)', async () => {
		( readSelectedAiProvider as Mock ).mockResolvedValue( undefined );
		( resolveResumeSessionContext as Mock ).mockReturnValue( {
			provider: 'anthropic',
			model: 'claude-sonnet-5-5',
		} );
		( isProviderConnected as Mock ).mockResolvedValue( true );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello', resumeSession } );

		expect( resolveAiConnection ).toHaveBeenCalledWith(
			'anthropic',
			'claude-sonnet-5-5',
			expect.anything()
		);
		// The Desktop wpcom default must not overwrite the pin on disk.
		expect( persistSelectedAiProvider ).not.toHaveBeenCalled();
	} );
} );

describe( 'AI runCommand — a chat on a local server', () => {
	let stdoutSpy: ReturnType< typeof vi.spyOn >;
	const appendCustomEntry = vi.fn( ( _type: string, _data: unknown ) => 'entry-id' );

	beforeEach( () => {
		vi.clearAllMocks();
		( readAuthToken as Mock ).mockResolvedValue( null );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'local-llm' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'local-llm' );
		( isProviderConnected as Mock ).mockResolvedValue( true );
		( resolveResumeSessionContext as Mock ).mockReturnValue( {} );
		( readProviderConfig as Mock ).mockResolvedValue( {
			method: 'server',
			baseUrl: 'http://localhost:11434/v1',
			models: [ { name: 'gemma3:4b', images: true } ],
		} );
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry,
			getSessionId: () => 'session-id',
			getEntries: () => [],
		} );
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
	} );

	it( 'names neither the model nor the server in the chat events', async () => {
		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello' } );

		const calls = ( recordTracksEvent as Mock ).mock.calls;
		expect( calls.map( ( [ name ] ) => name ) ).toEqual( [
			TRACKS_EVENTS.CODE_MESSAGE_SENT,
			TRACKS_EVENTS.CODE_TURN_COMPLETED,
		] );
		for ( const [ , props ] of calls ) {
			expect( props ).toMatchObject( {
				provider: 'local-llm',
				model: 'local-model',
				model_family: 'local-llm',
			} );
		}
		expect( JSON.stringify( calls ) ).not.toMatch( /gemma3|localhost/ );
	} );
} );

describe( 'AI runCommand — session hold', () => {
	beforeEach( () => {
		vi.clearAllMocks();
		( createStudioSession as Mock ).mockResolvedValue( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'session-id',
			getEntries: () => [],
		} );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
	} );

	// Deleting the chat's own site mid-turn must not delete the session the turn writes to.
	it( 'holds the session for the turn and releases it once a headless turn is over', async () => {
		let releasedDuringTurn: boolean | undefined;
		( runStudioAgentTurn as Mock ).mockImplementationOnce( () => {
			const release = ( holdAiSession as Mock ).mock.results.at( -1 )!.value as Mock;
			releasedDuringTurn = release.mock.calls.length > 0;
			return { result: Promise.resolve(), interrupt: vi.fn(), hasTool: () => true };
		} );

		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'Delete this site' } );

		expect( holdAiSession ).toHaveBeenCalledWith( 'session-id' );
		expect( releasedDuringTurn ).toBe( false );
		expect( ( holdAiSession as Mock ).mock.results.at( -1 )!.value ).toHaveBeenCalledOnce();
	} );
} );

describe( 'AI runCommand — prompt checkpoints', () => {
	let root: string;
	let site: {
		id: string;
		name: string;
		path: string;
		port: number;
		phpVersion: string;
		checkpointsEnabled?: boolean;
	};
	let entries: unknown[];
	let stdoutSpy: ReturnType< typeof vi.spyOn >;

	const promptEntry = () =>
		(
			( createStudioSession as Mock ).mock.results.at( -1 )!.value as Promise< {
				appendCustomEntry: Mock;
			} >
		 ).then(
			( session ) =>
				session.appendCustomEntry.mock.calls.find(
					( [ type, data ] ) => type === 'studio.user_prompt' && data.source === 'prompt'
				)![ 1 ]
		);
	const prompt = ( message = 'Make the header blue' ) =>
		runCommand( {
			adapter: new JsonAdapter(),
			initialMessage: message,
			activeSite: { name: site.name, path: site.path },
		} );

	beforeEach( () => {
		vi.clearAllMocks();
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'prompt-checkpoints-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
		site = {
			id: 'site-1',
			name: 'My Site',
			path: path.join( root, 'site' ),
			port: 8881,
			phpVersion: '8.3',
		};
		fs.mkdirSync( path.join( site.path, 'wp-content/themes/theme' ), { recursive: true } );
		fs.writeFileSync( path.join( site.path, 'wp-content/themes/theme/style.css' ), 'body {}' );
		entries = [];
		( findSiteByFolder as Mock ).mockImplementation( async () => site );
		( createStudioSession as Mock ).mockImplementation( async () => ( {
			appendCustomEntry: vi.fn( () => 'entry-id' ),
			getSessionId: () => 'session-id',
			getEntries: () => entries,
		} ) );
		( readAuthToken as Mock ).mockResolvedValue( null );
		( readSelectedAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		( resolveInitialAiProvider as Mock ).mockResolvedValue( 'wpcom' );
		stdoutSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stdoutSpy.mockRestore();
		vi.unstubAllEnvs();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it.each( [
		[ 'the prompt, for a chat’s first prompt', [], undefined, 'Make the header blue' ],
		[
			'the chat’s first prompt',
			[
				{
					type: 'custom',
					customType: 'studio.user_prompt',
					data: { text: 'Build a homepage', source: 'prompt' },
				},
			],
			undefined,
			'Build a homepage',
		],
		[ 'the title the user gave the chat', [], 'Homepage', 'Homepage' ],
	] )(
		'saves a checkpoint before the agent runs, titled with %s, and records it on the prompt',
		async ( _, earlierEntries, title, chatTitle ) => {
			entries = earlierEntries;
			if ( title ) {
				await updateConfig( ( { sessions } ) => {
					sessions[ 'session-id' ] = { title };
				} );
			}
			let checkpointsWhenAgentRan: Awaited< ReturnType< typeof listCheckpoints > > = [];
			( runStudioAgentTurn as Mock ).mockImplementationOnce( () => ( {
				result: listCheckpoints( site.id ).then( ( checkpoints ) => {
					checkpointsWhenAgentRan = checkpoints;
				} ),
				interrupt: vi.fn(),
				hasTool: () => true,
			} ) );

			await prompt();

			expect( checkpointsWhenAgentRan ).toHaveLength( 1 );
			const [ checkpoint ] = checkpointsWhenAgentRan;
			expect( checkpoint.origin ).toEqual( {
				kind: 'prompt',
				prompt: 'Make the header blue',
				chatTitle,
			} );
			expect( await promptEntry() ).toMatchObject( {
				checkpoint: { siteId: site.id, id: checkpoint.id },
			} );
		}
	);

	it( 'saves none for an answer, a steered message, or the agent’s import and pull into the prompt’s site or a site it created in the turn', async () => {
		const adapter = new JsonAdapter();
		adapter.permissionResponse = { 'Which color?': 'Blue' };
		let finish!: () => void;
		const steer = vi.fn().mockResolvedValue( true );
		( runStudioAgentTurn as Mock ).mockImplementationOnce(
			( host: StudioAgentHost, { onAskUser }: { onAskUser: AskUserCallback } ) => ( {
				result: ( async () => {
					await onAskUser( [ { question: 'Which color?', options: [], multiSelect: false } ] );
					await host.sites.import( toHostSite(), '/backups/site.zip', vi.fn() );
					await host.sync.pull( toHostSite(), 'all', undefined, vi.fn() );
					await host.sites.create( 'New Site', newSite().path, vi.fn() );
					await host.sync.pull( newSite(), 'all', undefined, vi.fn() );
					await new Promise< void >( ( resolve ) => ( finish = resolve ) );
				} )(),
				interrupt: vi.fn(),
				hasTool: () => true,
				steer,
			} )
		);
		const command = runCommand( {
			adapter,
			initialMessage: 'Make the header blue',
			activeSite: { name: site.name, path: site.path },
		} );
		await vi.waitFor( () => expect( finish ).toBeTypeOf( 'function' ) );
		const delivery = adapter.onSteer!( 'steer-id', { prompt: 'Also the footer' } );
		const { onEvent } = vi.mocked( runStudioAgentTurn ).mock.calls.at( -1 )![ 1 ];
		const message = ( text: string ) => ( {
			type: 'message_start',
			message: { role: 'user', content: text, timestamp: 1 },
		} );
		onEvent( message( 'Make the header blue' ) as never );
		onEvent( message( 'Also the footer' ) as never );
		await delivery;
		finish();
		await command;

		expect( await listCheckpoints( site.id ) ).toHaveLength( 1 );
		expect( runImportCommand ).toHaveBeenCalledWith(
			site.path,
			'/backups/site.zip',
			false,
			false,
			expect.anything(),
			{ skipCheckpoint: true }
		);
		expect( pullOptions() ).toEqual( [ { skipCheckpoint: true }, { skipCheckpoint: true } ] );
	} );

	it.each( [
		[ 'a site other than the one its prompt saved', () => {}, true, () => newSite() ],
		[
			'the chat’s site when its prompt saved no checkpoint',
			() => fs.rmSync( site.path, { recursive: true } ),
			true,
			() => toHostSite(),
		],
		[ 'a site from a chat without a local site', () => {}, false, () => toHostSite() ],
	] )(
		'has the agent’s import and pull into %s save their own checkpoint',
		async ( _, setUp, chatOnSite, target ) => {
			setUp();
			( runStudioAgentTurn as Mock ).mockImplementationOnce( ( host: StudioAgentHost ) => ( {
				result: ( async () => {
					await host.sites.import( target(), '/backups/site.zip', vi.fn() );
					await host.sync.pull( target(), 'all', undefined, vi.fn() );
				} )(),
				interrupt: vi.fn(),
				hasTool: () => true,
			} ) );

			await runCommand( {
				adapter: new JsonAdapter(),
				initialMessage: 'Copy the live site',
				activeSite: chatOnSite ? { name: site.name, path: site.path } : undefined,
			} );

			expect( vi.mocked( runImportCommand ).mock.calls[ 0 ].at( -1 ) ).toEqual( {
				skipCheckpoint: false,
			} );
			expect( pullOptions() ).toEqual( [ { skipCheckpoint: false } ] );
		}
	);

	it( 'has the agent’s pull into a site it created in an earlier turn save its own checkpoint', async () => {
		// A terminal chat runs all its turns in one process.
		const inputs = [ 'Make a site for the bakery', 'Pull the live site into it', '/exit' ];
		vi.mocked( getActiveSlashCommands ).mockReturnValue( [
			{ name: 'exit', handler: () => 'break' },
		] as never );
		const terminal = Object.assign( new AiChatUI(), {
			activeSite: undefined,
			hasQueuedPrompts: false,
			waitForInput: async () => inputs.shift()!,
		} );
		const adapter = new Proxy( terminal, {
			get: ( target: Record< PropertyKey, unknown >, property ) =>
				property in target ? target[ property ] : ( target[ property ] = vi.fn() ),
		} );
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( ( () => undefined ) as never );
		const agentTurn =
			( run: ( host: StudioAgentHost ) => Promise< unknown > ) => ( host: StudioAgentHost ) => ( {
				result: run( host ),
				interrupt: vi.fn(),
				hasTool: () => true,
			} );
		( runStudioAgentTurn as Mock )
			.mockImplementationOnce(
				agentTurn( ( host ) => host.sites.create( 'New Site', newSite().path, vi.fn() ) )
			)
			.mockImplementationOnce(
				agentTurn( ( host ) => host.sync.pull( newSite(), 'all', undefined, vi.fn() ) )
			);

		try {
			await runCommand( { adapter: adapter as never } );
		} finally {
			exit.mockRestore();
		}

		expect( runStudioAgentTurn ).toHaveBeenCalledTimes( 2 );
		expect( pullOptions() ).toEqual( [ { skipCheckpoint: false } ] );
	} );

	it( 'runs the prompt and records why when its checkpoint can’t be saved', async () => {
		fs.rmSync( site.path, { recursive: true } );

		await prompt();

		expect( runStudioAgentTurn ).toHaveBeenCalled();
		const entry = await promptEntry();
		expect( entry.checkpoint ).toBeUndefined();
		expect( entry.checkpointError ).toContain( 'ENOENT' );
	} );

	it.each( [
		[
			'saves one for a site set to On while the app is off',
			(): void => void ( site.checkpointsEnabled = true ),
			false,
			1,
		],
		[
			'saves none for a site set to Off',
			(): void => void ( site.checkpointsEnabled = false ),
			true,
			0,
		],
		[
			'saves none for a MySQL site',
			(): void => fs.writeFileSync( path.join( site.path, 'wp-config.php' ), '<?php' ),
			true,
			0,
		],
	] as const )( '%s', async ( _, setUp, appEnabled, count ) => {
		setUp();
		await updateConfig( ( { preferences } ) => {
			preferences.checkpointsEnabled = appEnabled;
		} );

		await prompt();

		expect( await listCheckpoints( site.id ) ).toHaveLength( count );
		expect( ( await promptEntry() ).checkpointError ).toBeUndefined();
	} );

	it.each( [
		[
			'a chat set to the live site',
			{ name: 'Live', path: '', remote: true, url: 'https://example.com', wpcomSiteId: 1 },
		],
		[ 'a chat without a site', undefined ],
	] )( 'saves none for %s', async ( _, activeSite ) => {
		await runCommand( { adapter: new JsonAdapter(), initialMessage: 'hello', activeSite } );

		expect( fs.existsSync( path.join( root, 'config', 'checkpoints' ) ) ).toBe( false );
		expect( await promptEntry() ).not.toHaveProperty( 'checkpoint' );
	} );

	function toHostSite() {
		return { ...site, url: 'http://localhost:8881' };
	}

	function newSite() {
		return { ...toHostSite(), id: 'site-2', name: 'New Site', path: path.join( root, 'new-site' ) };
	}

	// The checkpoint option of each pull, whichever command ran it.
	function pullOptions() {
		return [
			...vi.mocked( runPullCommand ).mock.calls,
			...vi.mocked( runArchivePullCommand ).mock.calls,
		].map( ( call ) => call.at( -1 ) );
	}
} );

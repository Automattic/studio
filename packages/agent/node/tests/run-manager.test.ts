import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { updateSessionMetadata } from '@studio/common/lib/session-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgentRunManager } from '@studio/agent/node/run-manager';

vi.mock( 'node:child_process', () => {
	const forkMock = vi.fn();
	return { fork: forkMock, default: { fork: forkMock } };
} );
vi.mock( '@studio/agent/node/agent-stats', () => ( {
	recordAgentSend: vi.fn(),
	recordAgentRun: vi.fn(),
} ) );
vi.mock( '@studio/agent/node/sessions/placement', () => ( {
	getCreatedSiteFromArtifact: vi.fn(),
	setAiSessionSitePlacement: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/error-reporting', () => ( { captureException: vi.fn() } ) );
vi.mock( '@studio/common/lib/session-metadata', () => ( {
	updateSessionMetadata: vi.fn().mockResolvedValue( undefined ),
} ) );

const mockFork = vi.mocked( fork );

function createChild() {
	const child = new EventEmitter() as EventEmitter & { kill: () => void; send: () => void };
	child.kill = vi.fn();
	child.send = vi.fn();
	return child;
}

function getForkEnv( callIndex = 0 ): NodeJS.ProcessEnv {
	const options = mockFork.mock.calls[ callIndex ][ 2 ] as { env: NodeJS.ProcessEnv };
	return options.env;
}

describe( 'createAgentRunManager fork environment', () => {
	beforeEach( () => {
		vi.clearAllMocks();
		mockFork.mockReset();
		mockFork.mockImplementation( () => createChild() as never );
	} );

	// Without this, desktop chat is attributed to `channel: studio-cli`.
	it( 'passes the resolved tracks origin to the CLI child', () => {
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'desktop',
			emit: vi.fn(),
			getTracksOrigin: () => 'studio-ui:v2',
		} );

		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		expect( getForkEnv().STUDIO_TRACKS_ORIGIN ).toBe( 'studio-ui:v2' );
	} );

	// The user can switch renderer without restarting.
	it( 'resolves the origin per run rather than once', () => {
		let uiVersion = 'v1';
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'desktop',
			emit: vi.fn(),
			getTracksOrigin: () => `studio-ui:${ uiVersion }`,
		} );

		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );
		expect( getForkEnv().STUDIO_TRACKS_ORIGIN ).toBe( 'studio-ui:v1' );

		uiVersion = 'v2';
		manager.startAgentRun( { sessionId: 'session-2', prompt: 'hello again' } );

		expect( getForkEnv( 1 ).STUDIO_TRACKS_ORIGIN ).toBe( 'studio-ui:v2' );
	} );

	// `studio ui` instead sets `STUDIO_TRACKS_ORIGIN` on its own process, which the fork inherits.
	it( 'omits the origin when the host does not supply one', () => {
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'cliui',
			emit: vi.fn(),
		} );

		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		expect( getForkEnv().STUDIO_TRACKS_ORIGIN ).toBeUndefined();
	} );
} );

describe( 'createAgentRunManager active runs', () => {
	const question = { question: 'Which layout?', options: [ { label: 'Grid', description: '' } ] };

	it( 'lists the questions a run is waiting on until they are answered', async () => {
		const child = Object.assign( createChild(), { connected: true } );
		mockFork.mockImplementation( () => child as never );
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'cliui',
			emit: vi.fn(),
		} );
		const { runId } = manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		child.emit( 'message', { type: 'question.asked', timestamp: '', questions: [ question ] } );
		await vi.waitFor( () =>
			expect( manager.listActiveAgentRuns()[ 0 ].pendingQuestions ).toEqual( [ question ] )
		);

		manager.answerAgentRun( runId, { 'Which layout?': 'Grid' } );
		expect( manager.listActiveAgentRuns()[ 0 ].pendingQuestions ).toEqual( [] );
	} );

	it( 'marks the chat unread when a turn finishes, before reporting the exit', async () => {
		const child = createChild();
		mockFork.mockImplementation( () => child as never );
		const emit = vi.fn();
		const manager = createAgentRunManager( { cliBinary: '/cli.mjs', surface: 'cliui', emit } );
		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		child.emit( 'exit', 0 );

		await vi.waitFor( () =>
			expect( emit ).toHaveBeenCalledWith(
				expect.objectContaining( {
					event: expect.objectContaining( {
						event: expect.objectContaining( { type: 'run.exited' } ),
					} ),
				} )
			)
		);
		expect( updateSessionMetadata ).toHaveBeenCalledWith( 'session-1', { unread: true } );
	} );
} );

it( 'passes the exact dispatched turn ID through the existing input payload', () => {
	const child = createChild();
	mockFork.mockReturnValueOnce( child as never );
	const manager = createAgentRunManager( {
		cliBinary: '/cli.mjs',
		surface: 'desktop',
		emit: vi.fn(),
	} );
	const turnId = crypto.randomUUID();
	const reply = { sessionId: 'source', entryId: 'source-message', excerpt: 'Keep it simple.' };
	manager.startAgentRun( { sessionId: 'correlated', prompt: 'hello', turnId, reply } );
	const args = mockFork.mock.calls.at( -1 )![ 1 ] as string[];
	const input = args[ args.indexOf( '--input-payload' ) + 1 ];
	expect( JSON.parse( fs.readFileSync( input, 'utf8' ) ) ).toMatchObject( {
		prompt: 'hello',
		turnId,
		reply,
	} );
	child.emit( 'exit', 0 );
} );

describe( 'steering delivery and run ownership', () => {
	it( 'waits for a correlated result, keeps the session locked through Stop, and settles pending input on exit', async () => {
		const child = Object.assign( createChild(), { connected: true } );
		mockFork.mockImplementation( () => child as never );
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'cliui',
			emit: vi.fn(),
		} );
		const { runId } = manager.startAgentRun( { sessionId: 'steering-test', prompt: 'Start' } );
		const delivered = manager.steerAgentRun( runId, 'input-1', { prompt: 'Use coral' } );
		expect( manager.steerAgentRun( runId, 'input-1', { prompt: 'Use coral' } ) ).toBe( delivered );
		expect( child.send ).toHaveBeenCalledTimes( 1 );
		expect( child.send ).toHaveBeenCalledWith(
			expect.objectContaining( { type: 'steer', id: 'input-1' } ),
			expect.any( Function )
		);
		child.emit( 'message', {
			type: 'steer.result',
			id: 'input-1',
			delivered: true,
			timestamp: '',
		} );
		await expect( delivered ).resolves.toBe( true );
		const early = manager.steerAgentRun( runId, 'retryable', { prompt: 'Ready yet?' } );
		child.emit( 'message', {
			type: 'steer.result',
			id: 'retryable',
			delivered: false,
			timestamp: '',
		} );
		await expect( early ).resolves.toBe( false );
		const retry = manager.steerAgentRun( runId, 'retryable', { prompt: 'Ready yet?' } );
		expect( retry ).not.toBe( early );
		child.emit( 'message', {
			type: 'steer.result',
			id: 'retryable',
			delivered: true,
			timestamp: '',
		} );
		await expect( retry ).resolves.toBe( true );
		const missed = manager.steerAgentRun( runId, 'input-2', { prompt: 'A late correction' } );
		manager.interruptAgentRun( runId );
		expect( () => manager.startAgentRun( { sessionId: 'steering-test', prompt: 'Next' } ) ).toThrow(
			'already in progress'
		);
		child.emit( 'exit', 0 );
		await expect( missed ).rejects.toThrow( /confirm/i );
		expect( () =>
			manager.startAgentRun( { sessionId: 'steering-test', prompt: 'Next' } )
		).not.toThrow();
	} );

	it( 'rejects malformed attachments and cleans up a child that fails to spawn only once', async () => {
		const child = Object.assign( createChild(), { connected: true } );
		mockFork.mockImplementation( () => child as never );
		const emit = vi.fn();
		const manager = createAgentRunManager( { cliBinary: '/cli.mjs', surface: 'cliui', emit } );
		const { runId } = manager.startAgentRun( { sessionId: 'failed-spawn', prompt: 'Start' } );
		expect( () =>
			manager.steerAgentRun( runId, 'input', {
				prompt: 'Change this',
				images: [ { mimeType: 'text/plain' } as never ],
			} )
		).toThrow();
		child.emit( 'error', new Error( 'Spawn failed' ) );
		child.emit( 'close', -1 );
		child.emit( 'exit', -1 );
		await vi.waitFor( () =>
			expect(
				emit.mock.calls.filter( ( [ payload ] ) => payload.event.event.type === 'run.exited' )
			).toHaveLength( 1 )
		);
		expect( manager.listActiveAgentRuns() ).toEqual( [] );
	} );
} );

describe( 'createAgentRunManager browser cookies', () => {
	const cookie = {
		name: 'wordpress_logged_in',
		value: 'token',
		domain: '.wordpress.com',
		path: '/',
		expires: -1,
		httpOnly: true,
		secure: true,
	};

	beforeEach( () => {
		vi.clearAllMocks();
		mockFork.mockReset();
	} );

	it( "answers the agent's request with the app's cookies, without passing it to the UI", async () => {
		const child = Object.assign( createChild(), { connected: true } );
		mockFork.mockImplementation( () => child as never );
		const emit = vi.fn();
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'desktop',
			emit,
			browserCookies: { get: async () => [ cookie ], update: vi.fn() },
		} );
		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		child.emit( 'message', { type: 'browser-cookies.get', id: 'request-1' } );

		await vi.waitFor( () =>
			expect( child.send ).toHaveBeenCalledWith( {
				type: 'browser-cookies',
				id: 'request-1',
				cookies: [ cookie ],
			} )
		);
		expect( emit ).not.toHaveBeenCalled();
	} );

	it( 'answers with no cookies when the app shares none', async () => {
		const child = Object.assign( createChild(), { connected: true } );
		mockFork.mockImplementation( () => child as never );
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'cliui',
			emit: vi.fn(),
		} );
		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		child.emit( 'message', { type: 'browser-cookies.get', id: 'request-1' } );

		await vi.waitFor( () =>
			expect( child.send ).toHaveBeenCalledWith( {
				type: 'browser-cookies',
				id: 'request-1',
				cookies: [],
			} )
		);
	} );

	it( "hands the cookies the agent's browser changed to the app", () => {
		const child = createChild();
		mockFork.mockImplementation( () => child as never );
		const update = vi.fn().mockResolvedValue( undefined );
		const manager = createAgentRunManager( {
			cliBinary: '/cli.mjs',
			surface: 'desktop',
			emit: vi.fn(),
			browserCookies: { get: async () => [], update },
		} );
		manager.startAgentRun( { sessionId: 'session-1', prompt: 'hello' } );

		child.emit( 'message', { type: 'browser-cookies.update', set: [ cookie ], removed: [] } );

		expect( update ).toHaveBeenCalledWith( { set: [ cookie ], removed: [] } );
	} );
} );

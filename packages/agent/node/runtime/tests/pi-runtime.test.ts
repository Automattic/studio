import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ModelRegistry, SessionManager } from '@earendil-works/pi-coding-agent';
import { findAiModel } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent } from '@studio/agent/node/agent';
import { validateBlocks } from '@studio/agent/core/block-validator';
import {
	STUDIO_BASH_COMMAND_MAX_BYTES,
	STUDIO_FILE_TOOL_MAX_BYTES,
} from '@studio/agent/core/tool-safety';
import { createFakeHost, fakeSite } from '../../tests/fake-host';
import type { AgentSessionEvent, CreateAgentSessionOptions } from '@earendil-works/pi-coding-agent';
import type { StudioAgentTurnConfig } from '@studio/agent/node/runtime';
import type { AiModelId, LiveSiteAccess } from '@studio/providers';

const mocks = vi.hoisted( () => ( {
	createAgentSession: vi.fn(),
	createdSessions: [] as FakeSession[],
	nextEvents: null as AgentSessionEvent[] | null,
	continueEvents: [] as AgentSessionEvent[][],
	customMessages: [] as Array< { message: unknown; options: unknown } >,
	onCustomMessage: null as ( () => void ) | null,
	onPrompt: null as ( () => Promise< void > ) | null,
	readToolRoots: [] as string[],
	bashToolOptions: undefined as unknown,
	toolBodies: {} as Record< string, ( () => Promise< void > ) | undefined >,
	studioRoot: '/tmp/studio-ai-pi-runtime',
	configRoot: '/tmp/studio-ai-pi-runtime-config',
} ) );

vi.mock( '@earendil-works/pi-coding-agent', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('@earendil-works/pi-coding-agent') >();
	const stub = ( name: string ) => ( {
		name,
		label: name,
		description: name,
		parameters: {},
		execute: async () => {
			await mocks.toolBodies[ name ]?.();
			return { content: [ { type: 'text', text: '' } ], details: undefined };
		},
	} );
	return {
		...actual,
		createAgentSession: mocks.createAgentSession,
		createReadTool: ( root: string ) => {
			mocks.readToolRoots.push( root );
			return stub( 'Read' );
		},
		createWriteTool: actual.createWriteTool,
		createEditTool: actual.createEditTool,
		createBashTool: ( _root: string, options?: unknown ) => {
			mocks.bashToolOptions = options;
			return stub( 'Bash' );
		},
		createGrepTool: () => stub( 'Grep' ),
		createFindTool: () => stub( 'Glob' ),
		createLsTool: () => stub( 'Ls' ),
	};
} );

vi.mock( '@studio/agent/core/block-validator', async ( importOriginal ) => ( {
	...( await importOriginal< object >() ),
	validateBlocks: vi.fn(),
} ) );

const host = createFakeHost( mocks.studioRoot );
const agent = createAgent( { host } );

vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('@studio/common/lib/well-known-paths') >();
	return {
		...actual,
		getConfigDirectory: () => mocks.configRoot,
		getAiPayloadsPath: () => `${ mocks.configRoot }/tmp/ai-payloads`,
	};
} );

const DEFAULT_MOCK_EVENTS: AgentSessionEvent[] = [
	{
		type: 'message_end',
		message: {
			role: 'assistant',
			content: [ { type: 'text', text: 'mocked wpcom response' } ],
			api: 'openai-completions',
			provider: 'studio-wpcom',
			model: 'balanced',
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: 'stop',
			timestamp: 0,
		},
	},
	{
		type: 'turn_end',
		message: {
			role: 'assistant',
			content: [ { type: 'text', text: 'mocked wpcom response' } ],
			api: 'openai-completions',
			provider: 'studio-wpcom',
			model: 'balanced',
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: 'stop',
			timestamp: 0,
		},
		toolResults: [],
	},
	{ type: 'agent_end', willRetry: false, messages: [] },
];

type MessageEndEvent = Extract< AgentSessionEvent, { type: 'message_end' } >;

const assistantMessage = (
	content: unknown[],
	stopReason: 'stop' | 'length' = 'stop'
): MessageEndEvent =>
	( {
		type: 'message_end',
		message: {
			role: 'assistant',
			content,
			api: 'openai-completions',
			provider: 'studio-wpcom',
			model: 'balanced',
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason,
			timestamp: 0,
		},
	} ) as MessageEndEvent;

class FakeSession {
	private mediaListener?: ( event: AgentSessionEvent ) => Promise< void >;
	agent = {
		subscribe: ( listener: ( event: AgentSessionEvent ) => Promise< void > ) => {
			this.mediaListener = listener;
			return () => {
				this.mediaListener = undefined;
			};
		},
	};
	async deliverUserMessage( text: string ) {
		const message = {
			role: 'user' as const,
			content: [ { type: 'text' as const, text } ],
			timestamp: 0,
		};
		await this.mediaListener?.( { type: 'message_start', message } );
		return message.content;
	}
	steer = vi.fn().mockResolvedValue( undefined );
	private listener?: ( event: AgentSessionEvent ) => void;
	public state: { model: { id: string; provider: string }; messages: unknown[] };
	public aborted = false;
	public disposed = false;

	constructor( public options: CreateAgentSessionOptions ) {
		this.state = {
			model: {
				id: options.model?.id ?? '',
				provider: options.model?.provider ?? '',
			},
			messages: options.sessionManager?.buildSessionContext().messages.slice() ?? [],
		};
	}

	subscribe( listener: ( event: AgentSessionEvent ) => void ): () => void {
		this.listener = listener;
		return () => {};
	}

	async prompt( _text: string ): Promise< void > {
		await mocks.onPrompt?.();
		const events = mocks.nextEvents ?? DEFAULT_MOCK_EVENTS;
		mocks.nextEvents = null;
		for ( const event of events ) {
			this.listener?.( event );
		}
	}

	async sendCustomMessage( message: unknown, options: unknown ): Promise< void > {
		mocks.customMessages.push( { message, options } );
		mocks.onCustomMessage?.();
		for ( const event of mocks.continueEvents.shift() ?? [] ) {
			this.listener?.( event );
		}
	}

	async abort(): Promise< void > {
		this.aborted = true;
	}

	dispose(): void {
		this.disposed = true;
	}

	get messages(): unknown[] {
		return this.state.messages;
	}
}

const newSession = () => SessionManager.inMemory( '/tmp/eval' );

type RuntimeTool = {
	name: string;
	description: string;
	execute: (
		toolCallId: string,
		params: Record< string, unknown >,
		signal?: AbortSignal
	) => Promise< { content: Array< { type: string; text: string } > } >;
};

function getCreatedTool( name: string ): RuntimeTool {
	const tools = ( mocks.createdSessions[ 0 ].options.customTools ??
		[] ) as unknown as RuntimeTool[];
	const tool = tools.find( ( item ) => item.name === name );
	expect( tool ).toBeTruthy();
	return tool!;
}

const findAssistantText = ( events: AgentSessionEvent[] ): string | undefined => {
	for ( const e of events ) {
		if ( e.type === 'message_end' && e.message.role === 'assistant' ) {
			for ( const block of e.message.content ) {
				if ( block.type === 'text' ) return block.text;
			}
		}
	}
	return undefined;
};

// Connects through the provider serving `model`, as the CLI does.
async function connect( model: AiModelId, token = 'wpcom-token' ) {
	return findAiModel( model )?.provider === 'wpcom'
		? getProviderServices( 'wpcom' ).ai!.model( { token }, model, {} )
		: getProviderServices( 'anthropic' ).ai!.model(
				{ method: 'api-key', apiKey: 'sk-ant-test' },
				model,
				{}
		  );
}

type RuntimeConfig = Omit< StudioAgentTurnConfig, 'onEvent' | 'ai' > & {
	model: AiModelId;
	token?: string;
};

async function runRuntime( {
	model,
	token,
	...config
}: RuntimeConfig ): Promise< AgentSessionEvent[] > {
	const events: AgentSessionEvent[] = [];
	const ai = await connect( model, token );
	const handle = agent.runTurn( { ...config, ai, onEvent: ( event ) => events.push( event ) } );
	await handle.result;
	return events;
}

describe( 'pi runtime', () => {
	it( 'accepts a correction once the session is ready and rejects one after completion', async () => {
		let finish!: () => void;
		const pending = new Promise< void >( ( resolve ) => {
			finish = resolve;
		} );
		const prompt = vi
			.spyOn( FakeSession.prototype, 'prompt' )
			.mockImplementationOnce( () => pending );
		const turn = agent.runTurn( {
			prompt: 'Start',
			ai: await connect( 'balanced' ),
			session: newSession(),
			onEvent: () => {},
		} );
		const correction = turn.steer( 'Make it shorter' );
		await expect( correction ).resolves.toBe( true );
		expect( mocks.createdSessions.at( -1 )?.steer ).toHaveBeenCalledWith( 'Make it shorter', [] );
		finish();
		await turn.result;
		await expect( turn.steer( 'Too late' ) ).resolves.toBe( false );
		prompt.mockRestore();
	} );
	beforeEach( () => {
		vi.unstubAllEnvs();
		vi.stubEnv( 'WPCOM_AI_PROXY_BASE_URL', 'https://proxy.example.com' );
		mocks.createdSessions.length = 0;
		mocks.readToolRoots = [];
		mocks.nextEvents = null;
		mocks.continueEvents = [];
		mocks.customMessages = [];
		mocks.onCustomMessage = null;
		mocks.onPrompt = null;
		delete host.ui;
		mocks.createAgentSession.mockReset();
		mocks.createAgentSession.mockImplementation( async ( options: CreateAgentSessionOptions ) => {
			const session = new FakeSession( options );
			mocks.createdSessions.push( session );
			return { session, extensionsResult: { extensions: [], errors: [], runtime: {} } };
		} );
	} );

	it( 'imports only delivered corrections and appends their IDs before the model runs', async () => {
		const site = { ...fakeSite, path: await mkdtemp( mocks.studioRoot + '-steer-' ) };
		const wp = vi.mocked( host.sites.wpCli );
		wp.mockClear();
		vi.mocked( host.sites.resolve ).mockResolvedValueOnce( site );
		wp.mockResolvedValueOnce( {
			exitCode: 0,
			stderr: '',
			stdout: '[{"id":12,"url":"http://localhost/one.png"}]',
		} );
		const image = {
			id: 'one',
			name: 'one.png',
			dataBase64: 'YQ==',
			size: 1,
			mimeType: 'image/png' as const,
		};
		let resolve!: () => void;
		const promise = new Promise< void >( ( done ) => {
			resolve = done;
		} );
		mocks.onPrompt = () => promise;
		const turn = agent.runTurn( {
			prompt: 'Start',
			session: newSession(),
			activeSite: { ...site, running: true },
			ai: await connect( 'balanced' ),
			onEvent: () => {},
		} );
		try {
			await turn.steer( 'Text only' );
			await turn.steer( 'First', [ image ] );
			await turn.steer( 'Undelivered', [ { ...image, id: 'two', name: 'two.png' } ] );
			const session = mocks.createdSessions.at( -1 )!;
			await session.deliverUserMessage( 'Start' );
			await session.deliverUserMessage( 'Text only' );
			expect( wp ).not.toHaveBeenCalled();
			const content = await session.deliverUserMessage( 'First' );
			expect( content.at( -1 )?.text ).toContain( 'attachment ID 12' );
		} finally {
			resolve();
			await turn.result;
			await rm( site.path, { recursive: true, force: true } );
		}
		expect( wp ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'gives the agent Media Library IDs for local chat images and keeps the original vision input', async () => {
		const site = { ...fakeSite, path: await mkdtemp( mocks.studioRoot + '-media-' ) };
		vi.mocked( host.sites.resolve ).mockResolvedValueOnce( site );
		vi.mocked( host.sites.wpCli ).mockResolvedValueOnce( {
			exitCode: 0,
			stderr: '',
			stdout: '[{"id":22,"url":"http://localhost/forest.png"}]',
		} );
		const image = {
			id: 'forest',
			name: 'forest.png',
			dataBase64: 'YQ==',
			size: 1,
			mimeType: 'image/png' as const,
		};
		const prompt = vi.spyOn( FakeSession.prototype, 'prompt' );
		try {
			await runRuntime( {
				model: 'balanced',
				prompt: 'Add to grid',
				session: newSession(),
				activeSite: { ...site, running: true },
				images: [ image ],
			} );
			expect( prompt ).toHaveBeenCalledWith(
				expect.stringContaining( 'Image 1: attachment ID 22, URL http://localhost/forest.png' ),
				expect.objectContaining( {
					images: [ { type: 'image', data: 'YQ==', mimeType: 'image/png' } ],
				} )
			);
		} finally {
			prompt.mockRestore();
			await rm( site.path, { recursive: true, force: true } );
		}
	} );

	it( 'removes staged photos when WordPress fails to boot', async () => {
		const site = { ...fakeSite, path: await mkdtemp( mocks.studioRoot + '-cleanup-' ) };
		vi.mocked( host.sites.resolve ).mockResolvedValueOnce( site );
		vi.mocked( host.sites.wpCli ).mockResolvedValueOnce( {
			exitCode: 1,
			stderr: 'Fatal error',
			stdout: '',
		} );
		const image = {
			id: 'one',
			name: 'one.png',
			dataBase64: 'YQ==',
			size: 1,
			mimeType: 'image/png' as const,
		};
		try {
			await runRuntime( {
				model: 'balanced',
				prompt: 'Add photos',
				session: newSession(),
				activeSite: { ...site, running: true },
				images: [ image, { ...image, id: 'two' } ],
			} );
			expect( await readdir( site.path + '/wp-content/uploads' ) ).toEqual( [] );
		} finally {
			await rm( site.path, { recursive: true, force: true } );
		}
	} );

	it( 'never falls back to a local site when the remote site cannot open', async () => {
		const resolve = vi.mocked( host.sites.resolve );
		resolve.mockClear();
		await runRuntime( {
			model: 'balanced',
			prompt: 'Add to grid',
			session: newSession(),
			activeSite: { name: 'Remote', path: '', remoteSite: 'wpcom:22', running: true },
			images: [
				{ id: 'snow', name: 'snow.jpg', dataBase64: 'YQ==', size: 1, mimeType: 'image/jpeg' },
			],
		} );
		expect( resolve ).not.toHaveBeenCalled();
	} );

	it( 'honors a decline until the proposal changes or the user steers, never reusing an approval', async () => {
		const action = 'Replace homepage';
		const original = { action, details: [ 'Replace the banner' ] };
		const revised = { action, details: [ 'Replace the heading' ] };
		const onAskUser = vi
			.fn()
			.mockResolvedValueOnce( { [ action ]: 'Decline' } )
			.mockResolvedValue( { [ action ]: 'Approve' } );
		await runRuntime( {
			prompt: 'Refresh the site',
			model: 'fast',
			session: newSession(),
			onAskUser,
		} );
		const confirm = getCreatedTool( 'confirm_action' );
		await confirm.execute( 'first', original );
		expect( await confirm.execute( 'repeat', { ...original } ) ).toMatchObject( {
			terminate: true,
			content: [ { text: expect.stringMatching( /^Not approved/ ) } ],
		} );
		expect( onAskUser ).toHaveBeenCalledOnce();
		await confirm.execute( 'revised', revised );
		await confirm.execute( 'revised-again', revised );
		expect( onAskUser ).toHaveBeenCalledTimes( 3 );

		mocks.nextEvents = [
			{
				type: 'message_start',
				message: { role: 'user', content: 'Reconsider the banner', timestamp: 1 },
			},
		];
		await mocks.createdSessions[ 0 ].prompt( 'Reconsider the banner' );
		expect( await confirm.execute( 'after-steer', original ) ).toMatchObject( {
			content: [ { text: 'Approved.' } ],
		} );
		expect( onAskUser ).toHaveBeenCalledTimes( 4 );
	} );

	it( 'registers the connection with pi under its provider', async () => {
		await runRuntime( { prompt: 'hello', model: 'fast', session: newSession() } );

		const options = mocks.createdSessions[ 0 ].options;
		expect( options.model?.id ).toBe( 'fast' );
		expect( options.model?.provider ).toBe( 'studio-wpcom' );
		expect( options.model?.api ).toBe( 'openai-completions' );
		const modelRegistry = new ModelRegistry( options.modelRuntime! );
		const auth = await modelRegistry.getApiKeyAndHeaders( options.model! );
		expect( auth ).toMatchObject( {
			ok: true,
			apiKey: 'wpcom-token',
			headers: { 'X-WPCOM-AI-Feature': 'studio-agent' },
		} );
	} );

	// The tier table is the provider's (wpcom/tests/ai.test.ts); this checks the
	// registration applies the connection's upstream alias and error rewrite.
	it( 'streams with the connection’s upstream model and error rewrite', async () => {
		await runRuntime( { prompt: 'hello', model: 'strong', session: newSession() } );
		const options = mocks.createdSessions[ 0 ].options;
		const body = JSON.stringify( {
			error: { code: 'cost_cap_exceeded', message: 'Monthly cost cap exceeded.' },
		} );
		const fetchSpy = vi
			.spyOn( globalThis, 'fetch' )
			.mockImplementation( async () => new Response( body, { status: 429 } ) );

		try {
			const result = await options
				.modelRuntime!.streamSimple(
					options.model!,
					{ messages: [ { role: 'user', content: 'hi', timestamp: 0 } ] },
					{ maxRetries: 0 }
				)
				.result();
			const [ url, init ] = fetchSpy.mock.calls[ 0 ];
			expect( String( url ) ).toBe( 'https://proxy.example.com/v1/messages?beta=true' );
			expect( JSON.parse( String( init?.body ) ).model ).toBe( 'strong-2' );
			expect( new Headers( init?.headers ).get( 'authorization' ) ).toBe( 'Bearer wpcom-token' );
			expect( result.errorMessage ).toMatch( /^Monthly usage limit reached: / );
		} finally {
			fetchSpy.mockRestore();
		}
	} );

	// An SSH site agent resolves its endpoint each turn, so its connection has no URL up front.
	it( 'runs the turn on a connection that streams it, such as an agent’s', async () => {
		const ai = await connect( 'fast' );
		const agentStream = vi.fn();
		await agent.runTurn( {
			prompt: 'hello',
			ai: { ...ai, model: { ...ai.model, baseUrl: '' }, stream: agentStream },
			session: newSession(),
			activeSite: { name: 'My Site', path: '/sites/my-site', running: true },
			onEvent: () => {},
		} ).result;

		const options = mocks.createdSessions[ 0 ].options;
		const context = { messages: [ { role: 'user' as const, content: 'hi', timestamp: 0 } ] };
		options.modelRuntime!.streamSimple( options.model!, context );
		await vi.waitFor( () =>
			expect( agentStream ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'fast' } ),
				context,
				expect.anything()
			)
		);
		// Studio's own instructions, and paths on the user's computer, stay out of the prompt.
		expect( mocks.customMessages ).toEqual( [] );
	} );

	it( 'gives a bot only the tools each of its policies allows', async () => {
		const runSiteTool = vi.fn( async () => ( { title: 'Opening night' } ) );
		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session: newSession(),
			bot: {
				name: 'Ledger',
				files: [],
				toolPolicies: [
					{ mode: 'allow', tools: [ 'Read', 'Bash', 'get_event', 'edit_event' ] },
					{ mode: 'deny', tools: [ 'Bash' ] },
				],
				siteTools: [ 'get_event', 'edit_event', 'delete_event' ].map( ( name ) => ( {
					name,
					label: name,
					description: '',
					parameters: { type: 'object' },
					readonly: name === 'get_event',
				} ) ),
				runSiteTool,
			},
		} );
		const { customTools, tools } = mocks.createdSessions[ 0 ].options;
		const allowed = [ 'Read', 'edit_event', 'get_event' ];
		expect( customTools?.map( ( tool ) => tool.name ).sort() ).toEqual( allowed );
		expect( [ ...( tools ?? [] ) ].sort() ).toEqual( allowed );
		// Changes are asked about one at a time.
		expect(
			customTools
				?.filter( ( { executionMode } ) => executionMode === 'sequential' )
				.map( ( { name } ) => name )
		).toEqual( [ 'edit_event' ] );

		// The site runs its own tools.
		const getEvent = customTools?.find( ( tool ) => tool.name === 'get_event' ) as unknown as {
			execute: ( id: string, params: unknown ) => Promise< { content: unknown } >;
		};
		expect( await getEvent.execute( '1', { id: 5 } ) ).toMatchObject( {
			content: [ { type: 'text', text: '{"title":"Opening night"}' } ],
		} );
		expect( runSiteTool ).toHaveBeenCalledWith( 'get_event', { id: 5 }, undefined );
	} );

	it( 'loads only the bot’s picked and private skills, without changing WordPress Studio’s catalog', async () => {
		const skill = {
			name: 'annotate',
			description: 'Private annotations',
			instructions: 'Review the private ledger.',
		};
		const own = { ...skill, name: 'private-ledger' };
		const sitePath = await mkdtemp( path.join( os.tmpdir(), 'studio-bot-skills-' ) );
		for ( const name of [ 'picked-site-skill', 'unpicked-site-skill' ] ) {
			const folder = path.join( sitePath, '.agents', 'skills', name );
			await mkdir( folder, { recursive: true } );
			await writeFile(
				path.join( folder, 'SKILL.md' ),
				`---\ndescription: A site workflow.\n---\nFollow the site workflow.`
			);
		}
		const saveSkill = vi.fn();
		const session = newSession();
		vi.mocked( host.sites.findByFolder ).mockResolvedValueOnce( { ...fakeSite, path: sitePath } );
		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session,
			activeSite: { ...fakeSite, path: sitePath, running: true, url: undefined },
			bot: {
				name: 'Ledger',
				files: [],
				saveSkill,
				skills: {
					shared: [ 'annotate', 'domains', 'missing', 'picked-site-skill' ],
					own: [ skill, own ],
				},
				toolPolicies: [ { mode: 'allow', tools: [ 'save_skill' ] } ],
			},
		} );
		await rm( sitePath, { recursive: true, force: true } );
		expect( mocks.customMessages ).toContainEqual( {
			message: {
				customType: 'studio.turn_context',
				content: expect.stringContaining( `(running at ${ fakeSite.url })` ),
				display: false,
			},
			options: { deliverAs: 'nextTurn' },
		} );
		const tool = getCreatedTool( 'Skill' );
		expect( tool.description ).toContain( 'picked-site-skill:' );
		expect( tool.description ).toContain( 'domains:' );
		expect( tool.description ).not.toMatch( /missing:|build-site:|unpicked-site-skill:/ );
		await expect( tool.execute( 'own', { name: own.name } ) ).resolves.toMatchObject( {
			content: [ { text: own.instructions } ],
		} );
		await expect( tool.execute( 'skill', { name: 'annotate' } ) ).resolves.toMatchObject( {
			content: [ { text: skill.instructions } ],
		} );
		await getCreatedTool( 'save_skill' ).execute( 'save', skill );
		expect( saveSkill ).toHaveBeenCalledWith( skill );

		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session,
			bot: {
				name: 'Other',
				files: [],
				skills: { shared: [], own: [] },
				saveSkill,
				toolPolicies: [ { mode: 'allow', tools: [ 'Skill' ] } ],
			},
		} );
		const other = mocks.createdSessions[ 1 ].options;
		expect( other.tools ).not.toContain( 'Skill' );
		expect( other.tools ).not.toContain( 'save_skill' );
		expect( other.resourceLoader?.getSystemPrompt() ).not.toMatch( /skill|private ledger/i );

		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session,
			bot: {
				name: 'Reviewer',
				files: [],
				skills: { shared: [ 'annotate', own.name ], own: [] },
			},
		} );
		const reviewer = mocks.createdSessions[ 2 ].options.customTools?.find(
			( item ) => item.name === 'Skill'
		);
		expect( reviewer?.description ).toContain( 'annotate:' );
		expect( reviewer?.description ).not.toMatch( /private-ledger|Private annotations/ );
		expect( mocks.createdSessions[ 2 ].options.tools ).toContain( 'wp_cli' );
		expect( mocks.createdSessions[ 2 ].options.tools ).not.toContain( 'site_push' );

		await runRuntime( { prompt: 'hello', model: 'fast', session: newSession() } );
		const studio = mocks.createdSessions[ 3 ].options.customTools?.find(
			( item ) => item.name === 'Skill'
		);
		expect( studio?.description ).toMatch( /build-site:/ );
		expect( studio?.description ).not.toContain( skill.description );
	} );

	it( 'has WordPress Studio’s own tools only when they were picked for the bot itself', async () => {
		const everything = undefined;
		const picked = { mode: 'allow', tools: [ 'site_push', 'site_list' ] };
		const readOnly = { mode: 'allow', categories: [ 'studio-read' ] };
		const pushAndList: [ unknown[], string[] ][] = [
			[ [ everything ], [] ],
			[ [ readOnly ], [] ],
			[ [ picked ], [ 'site_list', 'site_push' ] ],
			// Called in by another bot, it has only what both may use.
			[ [ everything, picked ], [] ],
			[ [ picked, readOnly ], [ 'site_list' ] ],
		];
		for ( const [ toolPolicies, expected ] of pushAndList ) {
			await runRuntime( {
				prompt: 'hello',
				model: 'fast',
				session: newSession(),
				bot: { name: 'Ledger', files: [], toolPolicies },
			} );
			const tools = mocks.createdSessions.at( -1 )?.options.tools ?? [];
			expect( tools.filter( ( name ) => picked.tools.includes( name ) ).sort() ).toEqual(
				expected
			);
		}
	} );

	it( 'offers generate_images only when the host has an image generator', async () => {
		const toolNames = ( index: number ) =>
			( ( mocks.createdSessions[ index ].options.customTools ?? [] ) as { name: string }[] ).map(
				( tool ) => tool.name
			);
		await runRuntime( { prompt: 'hello', model: 'fast', session: newSession() } );
		host.imageGenerator = async () => async () => [];
		try {
			await runRuntime( { prompt: 'hello', model: 'fast', session: newSession() } );
		} finally {
			delete host.imageGenerator;
		}

		expect( toolNames( 0 ) ).not.toContain( 'generate_images' );
		expect( toolNames( 1 ) ).toContain( 'generate_images' );
	} );

	it.each( [ true, false ] )(
		'publishes a live gallery edit only after a successful turn (success: %s)',
		async ( success ) => {
			const entryId = 'photos:images:0-2';
			const files = new Map< string, Uint8Array >();
			const showArtifact = vi.fn();
			const close = vi.fn( async () => {} );
			const png =
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
			host.ui = { showArtifact, reloadPreview: vi.fn() };
			host.openLiveSite = async () => ( {
				path: '/var/www',
				url: 'https://example.com',
				drafts: '/home/deploy/drafts',
				files: {
					write: async ( path: string, bytes: Uint8Array ) => {
						files.set( path, bytes );
					},
					remove: async ( path: string ) => {
						files.delete( path );
					},
					read: async ( path: string ) => files.get( path ),
				} as LiveSiteAccess[ 'files' ],
				wpCli: async ( args ) => ( {
					exitCode: 0,
					stderr: '',
					stdout: args[ 1 ].includes( 'wp_getimagesize' )
						? 'image/png'
						: '[{"id":7,"url":"https://example.com/image.png"}]',
				} ),
				close,
			} );
			const prompt = vi.spyOn( FakeSession.prototype, 'prompt' );
			mocks.onPrompt = async () => {
				const text = prompt.mock.calls[ 0 ][ 0 ];
				const output = text.match( /"([^"]+-edited\.png)"/ )![ 1 ];
				files.set( output, Buffer.from( png, 'base64' ) );
			};
			if ( ! success ) {
				const message = assistantMessage( [] ).message;
				mocks.nextEvents = [
					{
						type: 'agent_end',
						willRetry: false,
						messages: [
							{ ...message, stopReason: 'error', errorMessage: 'Failed' } as typeof message,
						],
					},
				];
			}
			try {
				await runRuntime( {
					prompt: 'Remove this',
					model: 'balanced',
					session: newSession(),
					activeSite: { name: 'Blog', path: '', running: true, remoteSite: 'wpcom:1' },
					images: [
						{
							id: 'gallery-image:' + entryId,
							name: 'Image.jpg',
							mimeType: 'image/jpeg',
							dataBase64: '/9j/2Q==',
							size: 4,
						},
					],
					liveGalleryEdit: { entryId, turnId: 'turn', onImportFailed: vi.fn() },
				} );
				expect( prompt.mock.calls[ 0 ][ 0 ] ).toContain( 'Input copy: "/home/deploy/drafts/' );
				expect( showArtifact ).toHaveBeenCalledTimes( success ? 1 : 0 );
				if ( success ) expect( showArtifact ).toHaveBeenCalledBefore( close );
				expect( close ).toHaveBeenCalledOnce();
				expect(
					[ ...files.keys() ].filter( ( file ) => file.includes( 'studio-photo-' ) )
				).toEqual( [] );
			} finally {
				prompt.mockRestore();
				delete host.openLiveSite;
			}
		}
	);

	it( 'works on a live site’s server, with no shell, and closes it after the turn', async () => {
		const live = {
			path: '/var/www',
			url: 'https://example.com',
			drafts: '/home/deploy/.studio-sync/drafts',
			wpCli: vi.fn( async () => ( { exitCode: 0, stdout: 'Blog', stderr: '' } ) ),
			files: {} as LiveSiteAccess[ 'files' ],
			close: vi.fn( async () => undefined ),
		};
		const steps: string[] = [];
		const openLiveSite = vi.fn(
			async ( _remoteSite: string, options?: { onConnecting?: () => void } ) => {
				options?.onConnecting?.();
				steps.push( 'signed in' );
				return live;
			}
		);
		host.openLiveSite = openLiveSite;
		try {
			await runRuntime( {
				prompt: 'hello',
				model: 'fast',
				session: newSession(),
				onConnecting: ( connecting ) => steps.push( connecting ? 'connecting' : 'connected' ),
				activeSite: {
					id: 'ssh:deploy@example.com:/var/www',
					name: 'Blog',
					path: '',
					running: false,
					remoteSite: 'ssh:deploy@example.com:/var/www',
					url: 'https://example.com',
				},
			} );
		} finally {
			delete host.openLiveSite;
		}

		const toolNames = (
			( mocks.createdSessions[ 0 ].options.customTools ?? [] ) as { name: string }[]
		 ).map( ( tool ) => tool.name );
		expect( openLiveSite ).toHaveBeenCalledWith(
			'ssh:deploy@example.com:/var/www',
			expect.anything()
		);
		// The turn says it is connecting only while it signs in, before the agent starts.
		expect( steps ).toEqual( [ 'connecting', 'signed in', 'connected' ] );
		expect( toolNames ).toEqual( expect.arrayContaining( [ 'Read', 'Write', 'Edit', 'Grep' ] ) );
		expect( toolNames ).not.toContain( 'Bash' );
		expect( live.close ).toHaveBeenCalled();

		const result = await getCreatedTool( 'wp_cli' ).execute( '1', {
			nameOrPath: 'Blog',
			command: 'option get blogname',
		} );
		expect( live.wpCli ).toHaveBeenCalledWith( [ 'option', 'get', 'blogname' ] );
		expect( result.content[ 0 ].text ).toBe( 'Blog' );
	} );

	it( 'checks local theme patterns and preserves their PHP header when fixing markup', async () => {
		const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-pattern-' ) );
		const file = path.join( dir, 'wp-content/themes/acme/patterns/intro.php' );
		const header = '<?php\n/**\n * Title: Intro\n * Slug: acme/intro\n */\n?>\n';
		const original = '<!-- wp:paragraph --><p class="extra">Welcome</p><!-- /wp:paragraph -->';
		const fixed = original.replace( ' class="extra"', '' );
		const valid = { totalBlocks: 1, validBlocks: 1, invalidBlocks: 0, results: [] };
		vi.mocked( validateBlocks ).mockResolvedValueOnce( {
			...valid,
			validBlocks: 0,
			invalidBlocks: 1,
			proposedFix: { fixedContent: fixed, report: valid },
		} );
		const sites = vi.spyOn( host.sites, 'all' ).mockResolvedValue( [ { ...fakeSite, path: dir } ] );
		const prompt = vi.spyOn( FakeSession.prototype, 'prompt' ).mockImplementationOnce( async () => {
			const result = await getCreatedTool( 'Write' ).execute( '1', {
				path: file,
				content: header + original,
			} );
			expect( result.content.some( ( part ) => part.text.includes( `+${ fixed }` ) ) ).toBe( true );
			expect( await readFile( file, 'utf8' ) ).toBe( header + fixed );
			expect( validateBlocks ).toHaveBeenCalledExactlyOnceWith(
				original,
				fakeSite.url,
				expect.objectContaining( { siteCertificate: true } )
			);
		} );
		try {
			expect(
				await runRuntime( { prompt: 'Add a theme pattern', model: 'fast', session: newSession() } )
			).toEqual( [] );
		} finally {
			prompt.mockRestore();
			sites.mockRestore();
			vi.mocked( validateBlocks ).mockReset();
			await rm( dir, { recursive: true, force: true } );
		}
	} );

	describe( 'foreground block review in live chat', () => {
		const path = '/var/www/html';
		const drafts = '/home/deploy/.studio-sync/drafts';
		const part = `${ path }/wp-content/themes/acme/parts/header.html`;
		const url = 'https://acme.test';
		const original = '<!-- wp:paragraph {"align":"center"} --><p>Keep me</p><!-- /wp:paragraph -->';
		const fixed = original.replace( '<p>', '<p class="has-text-align-center">' );
		const valid = { totalBlocks: 1, validBlocks: 1, invalidBlocks: 0, results: [] };
		const invalid = {
			...valid,
			validBlocks: 0,
			invalidBlocks: 1,
			results: [
				{
					blockName: 'core/paragraph',
					isValid: false,
					issues: [ 'Unexpected paragraph markup.' ],
					originalContent: original,
				},
			],
		};
		const files = new Map< string, string >();
		const wpCli = vi.fn< LiveSiteAccess[ 'wpCli' ] >();

		async function inChat( run: () => Promise< void > ) {
			const serverPath = ( file: string ) =>
				file.replace( /\\/g, '/' ).replace( /^[A-Za-z]:(?=\/)/, '' );
			host.openLiveSite = async () => ( {
				path,
				drafts,
				url,
				wpCli,
				files: {
					mkdir: async () => undefined,
					read: async ( file ) => {
						const content = files.get( serverPath( file ) );
						if ( content === undefined )
							throw Object.assign( new Error( 'Not found' ), { code: 'ENOENT' } );
						return Buffer.from( content );
					},
					write: async ( file, content ) => {
						files.set( serverPath( file ), Buffer.from( content ).toString( 'utf8' ) );
					},
					remove: async ( file ) => {
						files.delete( serverPath( file ) );
					},
					check: async () => undefined,
					type: async ( file ) => ( files.has( serverPath( file ) ) ? 'file' : undefined ),
					list: async () => [],
					glob: async () => [],
					grep: async () => '',
				},
				close: async () => undefined,
			} );
			const prompt = vi.spyOn( FakeSession.prototype, 'prompt' ).mockImplementationOnce( run );
			try {
				const id = 'ssh:deploy@acme.test:/var/www/html';
				expect(
					await runRuntime( {
						prompt: 'Edit this site',
						model: 'fast',
						session: newSession(),
						activeSite: { id, remoteSite: id, path: '', name: 'Acme', running: false, url },
					} )
				).toEqual( [] );
			} finally {
				prompt.mockRestore();
				delete host.openLiveSite;
				vi.mocked( validateBlocks ).mockReset();
				wpCli.mockReset();
				files.clear();
			}
		}

		const write = ( file = part ) =>
			getCreatedTool( 'Write' ).execute( '1', { path: file, content: original } );
		const text = ( result: Awaited< ReturnType< RuntimeTool[ 'execute' ] > > ) =>
			result.content.map( ( item ) => item.text ).join( '\n' );

		it( 'reports invalid markup on the Write result for a page draft', () =>
			inChat( async () => {
				vi.mocked( validateBlocks ).mockResolvedValue( invalid );
				expect( text( await write( `${ drafts }/page.html` ) ) ).toContain(
					'Unexpected paragraph markup.'
				);
				expect( validateBlocks ).toHaveBeenCalledWith(
					original,
					url,
					expect.objectContaining( { siteCertificate: false, signIn: expect.any( Function ) } )
				);
			} ) );

		it( 'applies a text-preserving fix and returns the CSS-review diff on Write', () =>
			inChat( async () => {
				vi.mocked( validateBlocks ).mockResolvedValue( {
					...invalid,
					proposedFix: { fixedContent: fixed, report: valid },
				} );
				const result = text( await write() );
				expect( files.get( part ) ).toBe( fixed );
				expect( result ).toContain( `+${ fixed }` );
			} ) );

		it( 'leaves text-dropping fixes unapplied and reports the text', () =>
			inChat( async () => {
				vi.mocked( validateBlocks ).mockResolvedValue( {
					...invalid,
					proposedFix: { fixedContent: fixed.replace( 'Keep me', '' ), report: valid },
				} );
				const result = text( await write() );
				expect( files.get( part ) ).toBe( original );
				expect( result ).toContain( 'drops visible text' );
				expect( result ).toContain( 'Written: "Keep me"' );
			} ) );

		it( 'only checks the changed top-level block on Edit', () =>
			inChat( async () => {
				const untouched = '<!-- wp:heading --><h1>Existing invalid block</h1><!-- /wp:heading -->';
				files.set( part, `${ untouched }\n\n${ original }` );
				vi.mocked( validateBlocks ).mockResolvedValue( invalid );
				const changed = original.replace( 'Keep me', 'Edited' );
				const result = await getCreatedTool( 'Edit' ).execute( '1', {
					path: part,
					edits: [ { oldText: 'Keep me', newText: 'Edited' } ],
				} );
				expect( text( result ) ).toContain( 'Unexpected paragraph markup.' );
				expect( validateBlocks ).toHaveBeenCalledExactlyOnceWith( changed, url, expect.anything() );
				expect( files.get( part ) ).toBe( `${ untouched }\n\n${ changed }` );
			} ) );

		it( 'does not offer manual validation in chat', () =>
			inChat( async () => {
				expect(
					mocks.createdSessions[ 0 ].options.customTools?.map( ( tool ) => tool.name )
				).not.toContain( 'validate_blocks' );
			} ) );

		it.each( [ 'file', 'inline' ] )(
			'checks changed post blocks before WP-CLI update (%s)',
			( source ) =>
				inChat( async () => {
					const file = `${ drafts }/page.html`;
					const untouched =
						'<!-- wp:heading --><h1>Existing invalid block</h1><!-- /wp:heading -->';
					const next = `${ untouched }\n${ original }`;
					files.set( file, next );
					vi.mocked( validateBlocks ).mockResolvedValue( {
						...invalid,
						proposedFix: { fixedContent: fixed, report: valid },
					} );
					wpCli.mockImplementation( async ( args ) => {
						if ( args[ 1 ] === 'get' ) return { exitCode: 0, stdout: untouched, stderr: '' };
						expect( validateBlocks ).toHaveBeenCalledExactlyOnceWith(
							original,
							url,
							expect.anything()
						);
						expect( args[ 2 ] ).toBe( '42' );
						expect(
							source === 'file'
								? files.get( args[ 3 ] )
								: args[ 3 ].slice( '--post_content='.length )
						).toBe( `${ untouched }\n${ fixed }` );
						return { exitCode: 0, stdout: 'Updated post 42.', stderr: '' };
					} );
					const result = await getCreatedTool( 'wp_cli' ).execute( '1', {
						nameOrPath: 'Acme',
						command: `post update 42 ${ source === 'file' ? file : `--post_content='${ next }'` }`,
					} );
					expect( text( result ) ).toContain( `+${ fixed }` );
					expect( files.get( file ) ).toBe( next );
					expect( files.size ).toBe( 1 );
				} )
		);
	} );

	it( 'advertises image input per model rather than per family', async () => {
		await runRuntime( {
			prompt: 'hello',
			model: 'balanced',
			session: newSession(),
		} );
		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session: newSession(),
		} );

		expect( mocks.createdSessions[ 0 ].options.model?.input ).toEqual( [ 'text', 'image' ] );
		expect( mocks.createdSessions[ 1 ].options.model?.input ).toEqual( [ 'text' ] );
	} );

	it( 'keeps take_screenshot for models that cannot see images, without the image', async () => {
		await runRuntime( {
			prompt: 'hello',
			model: 'balanced',
			session: newSession(),
		} );
		await runRuntime( {
			prompt: 'hello',
			model: 'fast',
			session: newSession(),
		} );

		const takeScreenshot = ( index: number ) =>
			(
				( mocks.createdSessions[ index ].options.customTools ?? [] ) as {
					name: string;
					description: string;
				}[]
			 ).find( ( tool ) => tool.name === 'take_screenshot' );
		expect( takeScreenshot( 0 )?.description ).toContain( 'analyze visually' );
		expect( takeScreenshot( 1 )?.description ).toContain( 'This model cannot view images' );
		expect( takeScreenshot( 1 )?.description ).not.toContain( 'analyze visually' );
	} );

	it.skipIf( process.platform === 'win32' )(
		'lets a Bash command call python where the computer has only python3',
		async () => {
			const bin = await mkdtemp( path.join( os.tmpdir(), 'studio-fake-bin-' ) );
			await writeFile( path.join( bin, 'python3' ), '#!/bin/sh\necho "python3 got $*"\n', {
				mode: 0o755,
			} );
			await runRuntime( {
				prompt: 'hello',
				model: 'balanced',
				session: newSession(),
			} );
			const { spawnHook } = mocks.bashToolOptions as {
				spawnHook: ( context: { command: string; cwd: string; env: NodeJS.ProcessEnv } ) => {
					command: string;
				};
			};
			const env = { PATH: bin };
			const { command } = spawnHook( { command: 'python make-page.py', cwd: bin, env } );
			expect( execFileSync( '/bin/sh', [ '-c', command ], { env, encoding: 'utf8' } ) ).toBe(
				'python3 got make-page.py\n'
			);
			await rm( bin, { recursive: true, force: true } );
		}
	);

	it( 'rejects oversized direct Write, Edit, and Bash payloads', async () => {
		await runRuntime( {
			prompt: 'hello',
			model: 'balanced',
			session: newSession(),
		} );

		const write = getCreatedTool( 'Write' );
		const edit = getCreatedTool( 'Edit' );
		const bash = getCreatedTool( 'Bash' );

		await expect(
			write.execute( 'write-call', {
				path: '/tmp/studio/site/tmp/large.txt',
				content: 'x'.repeat( STUDIO_FILE_TOOL_MAX_BYTES + 1 ),
			} )
		).rejects.toThrow( /single-call safety limit/ );
		await expect(
			edit.execute( 'edit-call', {
				path: '/tmp/studio/site/tmp/large.txt',
				edits: [
					{ oldText: '<!-- anchor -->', newText: 'x'.repeat( STUDIO_FILE_TOOL_MAX_BYTES + 1 ) },
				],
			} )
		).rejects.toThrow( /single-call safety limit/ );
		await expect(
			bash.execute( 'bash-call', {
				command: 'x'.repeat( STUDIO_BASH_COMMAND_MAX_BYTES + 1 ),
			} )
		).rejects.toThrow( /single-call safety limit/ );
	} );

	it( 'runs a call after the file-writing calls written before it in the same message', async () => {
		await runRuntime( { prompt: 'hello', model: 'balanced', session: newSession() } );
		let written = false;
		let seenByRead: boolean | undefined;
		mocks.toolBodies.Bash = async () => {
			await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
			written = true;
		};
		mocks.toolBodies.Read = async () => {
			seenByRead = written;
		};

		try {
			// The model sends both calls in one message, and they start together.
			await Promise.all( [
				getCreatedTool( 'Bash' ).execute( 'bash', { command: 'python3 make-page.py' } ),
				getCreatedTool( 'Read' ).execute( 'read', { path: '/tmp/studio/site/tmp/page.html' } ),
			] );
		} finally {
			mocks.toolBodies = {};
		}

		expect( seenByRead ).toBe( true );
	} );

	it( 'runs a call after the WP-CLI change written before it, but not after a WP-CLI read', async () => {
		const log: string[] = [];
		const live = {
			path: '/var/www',
			url: 'https://example.com',
			drafts: '/home/deploy/.studio-sync/drafts',
			wpCli: vi.fn( async ( args: string[] ) => {
				await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
				log.push( args.join( ' ' ) );
				return { exitCode: 0, stdout: '', stderr: '' };
			} ),
			files: {} as LiveSiteAccess[ 'files' ],
			close: vi.fn( async () => undefined ),
		};
		host.openLiveSite = vi.fn( async () => live );
		mocks.toolBodies.Read = async () => void log.push( 'read' );
		const wpCli = ( command: string ) =>
			getCreatedTool( 'wp_cli' ).execute( command, { nameOrPath: 'Blog', command } );
		const read = () =>
			getCreatedTool( 'Read' ).execute( 'read', {
				path: '/var/www/wp-content/themes/acme/style.css',
			} );
		try {
			await runRuntime( {
				prompt: 'hello',
				model: 'fast',
				session: newSession(),
				activeSite: {
					id: 'ssh:deploy@example.com:/var/www',
					name: 'Blog',
					path: '',
					running: false,
					remoteSite: 'ssh:deploy@example.com:/var/www',
					url: 'https://example.com',
				},
			} );
			// The model sends each pair in one message, and its calls start together.
			await Promise.all( [ wpCli( 'option update blogname Hi' ), read() ] );
			await Promise.all( [ wpCli( 'option get blogname' ), read() ] );
		} finally {
			mocks.toolBodies = {};
			delete host.openLiveSite;
		}

		expect( log ).toEqual( [ 'option update blogname Hi', 'read', 'read', 'option get blogname' ] );
	} );

	it( 'runs a WP-CLI change after the plugin install written before it, and other WP-CLI changes side by side', async () => {
		const log: string[] = [];
		const live = {
			path: '/var/www',
			url: 'https://example.com',
			drafts: '/home/deploy/.studio-sync/drafts',
			wpCli: vi.fn( async ( args: string[] ) => {
				const command = args.join( ' ' );
				log.push( `${ command } starts` );
				const slow = command.startsWith( 'plugin install' ) || command.endsWith( 'A' );
				await new Promise( ( resolve ) => setTimeout( resolve, slow ? 30 : 0 ) );
				log.push( `${ command } ends` );
				return { exitCode: 0, stdout: '', stderr: '' };
			} ),
			files: {} as LiveSiteAccess[ 'files' ],
			close: vi.fn( async () => undefined ),
		};
		host.openLiveSite = vi.fn( async () => live );
		const wpCli = ( command: string ) =>
			getCreatedTool( 'wp_cli' ).execute( command, { nameOrPath: 'Blog', command } );
		try {
			await runRuntime( {
				prompt: 'hello',
				model: 'fast',
				session: newSession(),
				activeSite: {
					id: 'ssh:deploy@example.com:/var/www',
					name: 'Blog',
					path: '',
					running: false,
					remoteSite: 'ssh:deploy@example.com:/var/www',
					url: 'https://example.com',
				},
			} );
			// The model sends each pair in one message, and its calls start together.
			await Promise.all( [
				wpCli( 'plugin install jetpack --activate' ),
				wpCli( 'jetpack module activate contact-form' ),
			] );
			await Promise.all( [
				wpCli( 'option update blogname A' ),
				wpCli( 'option update blogname B' ),
			] );
		} finally {
			delete host.openLiveSite;
		}

		expect( log ).toEqual( [
			'plugin install jetpack --activate starts',
			'plugin install jetpack --activate ends',
			'jetpack module activate contact-form starts',
			'jetpack module activate contact-form ends',
			'option update blogname A starts',
			'option update blogname B starts',
			'option update blogname B ends',
			'option update blogname A ends',
		] );
	} );

	it( 'does not run a call that was waiting when the user stopped the turn', async () => {
		await runRuntime( { prompt: 'hello', model: 'balanced', session: newSession() } );
		const stop = new AbortController();
		let ranAfterStop = false;
		mocks.toolBodies.Bash = async () => {
			await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
			stop.abort();
		};
		mocks.toolBodies.Read = async () => {
			ranAfterStop = true;
		};

		try {
			const [ , waiting ] = await Promise.allSettled( [
				getCreatedTool( 'Bash' ).execute( 'bash', { command: 'sleep 60' }, stop.signal ),
				getCreatedTool( 'Read' ).execute(
					'read',
					{ path: '/tmp/studio/site/tmp/page.html' },
					stop.signal
				),
			] );
			expect( waiting.status ).toBe( 'rejected' );
		} finally {
			mocks.toolBodies = {};
		}

		expect( ranAfterStop ).toBe( false );
	} );

	it.each( [
		'@/../../studio-ai-pi-runtime-config/config.json',
		pathToFileURL( `${ mocks.configRoot }/config.json` ).href,
	] )( 'keeps Read out of Studio’s settings through %s', async ( file ) => {
		await runRuntime( { prompt: 'hello', model: 'balanced', session: newSession() } );

		await expect( getCreatedTool( 'Read' ).execute( 'call', { path: file } ) ).rejects.toThrow(
			/settings folder/
		);
	} );

	const edit = [
		'Write',
		{ path: path.join( os.tmpdir(), 'studio-preview-reload', 'style.css' ), content: 'a {}' },
	] as const;
	const wpCli = ( command: string ) => [ 'wp_cli', { nameOrPath: 'My Site', command } ] as const;

	it.each( [
		[ 'an edit', [ edit ], 1 ],
		[ 'a WP-CLI update', [ wpCli( 'post update 42 --post_title=Hi' ) ], 1 ],
		[ 'a shell command', [ [ 'Bash', { command: 'cp a b' } ] as const ], 0 ],
		[ 'several changes', [ edit, edit, wpCli( 'option update blogname Hi' ) ], 1 ],
		[ 'a change the agent reloaded for', [ edit, [ 'refresh_browser', {} ] as const ], 1 ],
		[
			'reads',
			[
				[ 'Read', { path: '/tmp/studio/site/style.css' } ] as const,
				wpCli( 'post list' ),
				wpCli( 'post meta get 42 color' ),
			],
			0,
		],
		[
			'a failed edit',
			[ [ 'Edit', { path: 'a.css', edits: [ { newText: 'x'.repeat( 15 * 1024 ) } ] } ] as const ],
			0,
		],
	] )( 'reloads the preview after %s %i times', async ( _name, calls, reloads ) => {
		const ui = { showArtifact: vi.fn(), reloadPreview: vi.fn() };
		host.ui = ui;
		mocks.onPrompt = async () => {
			for ( const [ name, params ] of calls ) {
				await getCreatedTool( name )
					.execute( 'call', params )
					.catch( () => {} );
			}
		};

		await runRuntime( { prompt: 'hello', model: 'balanced', session: newSession() } );

		expect( ui.reloadPreview ).toHaveBeenCalledTimes( reloads );
	} );

	describe( 'a reply with neither text nor a tool call', () => {
		const emptyReply = () => assistantMessage( [ { type: 'thinking', thinking: 'reasoning…' } ] );
		const runEndingWith = ( message: MessageEndEvent ): AgentSessionEvent[] => [
			message,
			{ type: 'agent_end', willRetry: false, messages: [ message.message ] },
		];
		const agentEnds = ( events: AgentSessionEvent[] ) =>
			events.filter(
				( event ): event is Extract< AgentSessionEvent, { type: 'agent_end' } > =>
					event.type === 'agent_end'
			);
		const runFast = () =>
			runRuntime( { prompt: 'build it', model: 'fast', session: newSession() } );

		it( 'continues the turn with a message the user does not see', async () => {
			mocks.nextEvents = runEndingWith( emptyReply() );
			mocks.continueEvents = [
				runEndingWith( assistantMessage( [ { type: 'text', text: 'Done.' } ] ) ),
			];

			const events = await runFast();

			expect( mocks.customMessages ).toEqual( [
				{
					message: {
						customType: 'studio.empty_stop_continue',
						content:
							'Your reasoning was cut off before you replied. Continue from where it stopped:\n\nreasoning…',
						display: false,
					},
					options: { triggerTurn: true },
				},
			] );
			expect( agentEnds( events ).map( ( event ) => event.willRetry ) ).toEqual( [ true, false ] );
			expect( findAssistantText( events ) ).toBe( 'Done.' );
		} );

		it( 'ends the turn after two continues', async () => {
			mocks.nextEvents = runEndingWith( emptyReply() );
			mocks.continueEvents = [ runEndingWith( emptyReply() ), runEndingWith( emptyReply() ) ];

			const events = await runFast();

			expect( mocks.customMessages ).toHaveLength( 2 );
			expect( agentEnds( events ).map( ( event ) => event.willRetry ) ).toEqual( [
				true,
				true,
				false,
			] );
		} );

		it( 'leaves a reply with text or a tool call alone', async () => {
			for ( const content of [
				[ { type: 'text', text: 'Which colours do you like?' } ],
				[ { type: 'toolCall', id: 'call-1', name: 'site_info', arguments: {} } ],
			] ) {
				mocks.nextEvents = runEndingWith( assistantMessage( content ) );
				const events = await runFast();
				expect( agentEnds( events ).map( ( event ) => event.willRetry ) ).toEqual( [ false ] );
			}
			expect( mocks.customMessages ).toHaveLength( 0 );
		} );

		it( 'ends the turn as interrupted when the user stops it first', async () => {
			mocks.nextEvents = runEndingWith( emptyReply() );
			const events: AgentSessionEvent[] = [];
			const ai = await connect( 'fast' );
			const handle = agent.runTurn( {
				prompt: 'build it',
				ai,
				session: newSession(),
				onEvent: ( event ) => {
					events.push( event );
					if ( event.type === 'agent_end' && event.willRetry ) {
						void handle.interrupt();
					}
				},
			} );
			await handle.result;

			expect( mocks.customMessages ).toHaveLength( 0 );
			const ends = agentEnds( events );
			expect( ends.map( ( event ) => event.willRetry ) ).toEqual( [ true, false ] );
			expect( ends[ 1 ].messages[ 0 ] ).toMatchObject( { stopReason: 'aborted' } );
		} );
	} );

	it( 'resolves file paths from the local site’s folder, or the sites folder without one', async () => {
		const activeSite = { name: 'My Site', path: '/sites/my-site', running: true };
		await runRuntime( { prompt: 'hi', model: 'fast', session: newSession(), activeSite } );
		await runRuntime( { prompt: 'hi', model: 'fast', session: newSession(), activeSite: null } );

		expect( mocks.readToolRoots ).toEqual( [ '/sites/my-site', mocks.studioRoot ] );
	} );

	it( 'states the active site before a turn only when it changed', async () => {
		const session = newSession();
		const mySite = { name: 'My Site', path: '/sites/my-site', running: true };
		const contexts = () =>
			mocks.customMessages.map(
				( { message } ) => message as { customType: string; content: string }
			);
		const runOn = async ( activeSite: StudioAgentTurnConfig[ 'activeSite' ] ) => {
			mocks.customMessages = [];
			await runRuntime( { prompt: 'hi', model: 'fast', session, activeSite } );
			// What pi records when it delivers the message with the next turn.
			for ( const { customType, content } of contexts() ) {
				session.appendCustomMessageEntry( customType, content, false );
			}
			return contexts();
		};

		const [ first ] = await runOn( mySite );
		expect( first.customType ).toBe( 'studio.turn_context' );
		expect( first.content ).toContain( '"My Site" at /sites/my-site (running)' );
		expect( mocks.customMessages[ 0 ].options ).toEqual( { deliverAs: 'nextTurn' } );

		expect( await runOn( mySite ) ).toEqual( [] );
		expect( await runOn( { ...mySite, running: false } ) ).toHaveLength( 1 );
		const [ none ] = await runOn( null );
		expect( none.content ).toContain( 'No site is active.' );
		expect( await runOn( null ) ).toEqual( [] );
	} );

	it( 'keeps the same system prompt whichever site is active', async () => {
		const session = newSession();
		const remote = {
			name: 'Live',
			path: '',
			running: false,
			remoteSite: 'wpcom:123',
			url: 'https://example.wordpress.com',
		};
		for ( const activeSite of [
			{ name: 'My Site', path: '/sites/my-site', running: true },
			remote,
		] ) {
			await runRuntime( { prompt: 'hi', model: 'fast', session, activeSite } );
		}

		const [ local, live ] = mocks.createdSessions.map(
			( created ) => created.options.resourceLoader?.getSystemPrompt()
		);
		expect( local ).toContain( '## Available tools' );
		expect( live ).toBe( local );
	} );

	it( "gives the model Studio's rare tools only once it asks for them", async () => {
		const session = newSession();
		await runRuntime( { prompt: 'hi', model: 'fast', session } );

		const first = mocks.createdSessions[ 0 ].options;
		expect( first.tools ).toEqual( expect.arrayContaining( [ 'wp_cli', 'tool_search' ] ) );
		expect( first.tools ).toContain( 'site_push*' );
		expect( first.tools ).not.toContain( 'site_push' );
		const prompt = first.resourceLoader?.getSystemPrompt() ?? '';
		const [ available, toLoad ] = prompt
			.slice( prompt.indexOf( '## Available tools' ) )
			.split( '## Tools to load first' );
		expect( available ).toContain( '- wp_cli:' );
		expect( available ).not.toContain( '- site_push' );
		expect( toLoad ).toContain( '- site_push' );
		expect( toLoad ).toContain( '- preview_create' );

		// A tool the chat already called stays loaded on its later turns. So does one the model
		// loaded and has not called yet, which pi records as a tool added.
		session.appendMessage( {
			role: 'assistant',
			content: [ { type: 'toolCall', id: 'push', name: 'site_push', arguments: {} } ],
		} as never );
		session.appendMessage( {
			role: 'system',
			content: '',
			toolsAdded: [ { name: 'site_pull' } ],
		} as never );
		await runRuntime( { prompt: 'again', model: 'fast', session } );
		const later = mocks.createdSessions[ 1 ].options;
		expect( later.tools ).toContain( 'site_push' );
		expect( later.tools ).toContain( 'site_pull' );
		expect( later.tools ).toContain( 'preview_create*' );
		// The prompt does not change with what the chat loaded, so the provider's cache of it holds.
		expect( later.resourceLoader?.getSystemPrompt() ).toBe( prompt );
	} );

	it( 'creates each AgentSession with the requested model', async () => {
		const session = newSession();
		const otherStudioModel = 'fast';

		await runRuntime( { prompt: 'hi', model: 'balanced', session } );
		await runRuntime( { prompt: 'follow-up', model: otherStudioModel, session } );
		await runRuntime( {
			prompt: 'still on the second model',
			model: otherStudioModel,
			session,
		} );

		expect( mocks.createdSessions.map( ( s ) => s.state.model.id ) ).toEqual( [
			'balanced',
			otherStudioModel,
			otherStudioModel,
		] );
	} );

	// The registered key wins over pi's own environment lookup.
	it( 'runs Anthropic models on the connection key, not the environment', async () => {
		vi.stubEnv( 'ANTHROPIC_API_KEY', 'sk-ant-from-env' );
		await runRuntime( { prompt: 'hello', model: 'claude-sonnet-5-5', session: newSession() } );

		const options = mocks.createdSessions[ 0 ].options;
		expect( options.model?.provider ).toBe( 'anthropic' );
		const auth = await new ModelRegistry( options.modelRuntime! ).getApiKeyAndHeaders(
			options.model!
		);
		expect( auth ).toMatchObject( { ok: true, apiKey: 'sk-ant-test' } );
	} );

	// pi parses registerProvider config values as templates, so a wpcom token
	// containing `$name` would be read as an undefined env-var reference and the
	// provider would look unauthenticated ("No API key found"). The token must be
	// escaped so pi resolves it back to the literal value.
	it( 'keeps the wpcom token configured when it contains template metacharacters', async () => {
		const tokenWithDollar = 'abc$t5CmlMyb$VRe7t1xyz';

		await runRuntime( {
			prompt: 'hello',
			token: tokenWithDollar,
			model: 'balanced',
			session: newSession(),
		} );

		const options = mocks.createdSessions[ 0 ].options;
		const modelRegistry = new ModelRegistry( options.modelRuntime! );
		expect( modelRegistry.hasConfiguredAuth( options.model! ) ).toBe( true );
		const auth = await modelRegistry.getApiKeyAndHeaders( options.model! );
		expect( auth ).toMatchObject( { ok: true, apiKey: tokenWithDollar } );
	} );
} );

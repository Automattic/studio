import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isAutomatticianFromToken, readAuthToken } from '@studio/common/lib/auth-token';
import { fetchStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import { readAgentAutoMode } from '@studio/common/lib/user-settings/user-preferences';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	AI_CHAT_SLASH_COMMANDS,
	getActiveSlashCommands,
	type SlashCommandContext,
} from 'cli/ai/slash-commands';
import { runCommand as runPushCommand } from 'cli/commands/push';
import { readTerminalNotificationsSetting } from 'cli/lib/notify';
import { fetchSyncableSites } from 'cli/lib/sync-api';

vi.mock( 'cli/lib/providers', () => ( { isProviderConnected: vi.fn() } ) );
vi.mock( '@studio/common/lib/ai-settings', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/ai-settings') >() ),
	disconnectProvider: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/provider-config', () => ( { readProviderConfig: vi.fn() } ) );

vi.mock( 'cli/commands/auth/login', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/auth/logout', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/preview/create', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/preview/update', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/push', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/lib/sync-api', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/sync-api') >() ),
	fetchSyncableSites: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/auth-token', () => ( {
	readAuthToken: vi.fn(),
	isAutomatticianFromToken: vi.fn().mockResolvedValue( true ),
} ) );
vi.mock( '@studio/common/lib/studio-assistant-quota', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/studio-assistant-quota') >() ),
	fetchStudioAssistantQuota: vi.fn(),
} ) );

const modelHandler = AI_CHAT_SLASH_COMMANDS.find( ( c ) => c.name === 'model' )?.handler;

function buildModelCtx(
	overrides: Partial< SlashCommandContext > & {
		askUserResponse: string;
	}
): { ctx: SlashCommandContext; persistMock: ReturnType< typeof vi.fn > } {
	const persistMock = vi.fn().mockResolvedValue( undefined );
	const ctx: SlashCommandContext = {
		// `as never` keeps this test framework-agnostic — we don't need a
		// real AiChatUI, just the methods the /model handler touches.
		ui: {
			currentModel: overrides.currentModel ?? 'fast',
			askUser: vi.fn().mockResolvedValue( { 0: overrides.askUserResponse } ),
			showInfo: vi.fn(),
			showError: vi.fn(),
		} as never,
		currentModel: overrides.currentModel ?? 'fast',
		currentProvider: 'wpcom',
		showCapabilitiesOnConnect: false,
		switchProvider: vi.fn().mockResolvedValue( undefined ),
		connect: vi.fn().mockResolvedValue( undefined ),
		maybeAutoSwitchProvider: vi.fn().mockResolvedValue( undefined ),
		persistSessionContext: persistMock,
		getSessionId: vi.fn(),
		readThinking: vi.fn().mockResolvedValue( undefined ),
		persistThinking: vi.fn(),
		replyToMessage: vi.fn(),
		clearSession: vi.fn().mockResolvedValue( undefined ),
		branchChat: vi.fn(),
	};
	return { ctx, persistMock };
}

describe( '/auto slash command', () => {
	it( 'switches between Ask and Auto for the current chat, leaving the default alone', async () => {
		const configDir = await mkdtemp( path.join( os.tmpdir(), 'studio-auto-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
		const ui = { setAutoMode: vi.fn(), showInfo: vi.fn() };
		const auto = () =>
			AI_CHAT_SLASH_COMMANDS.find( ( command ) => command.name === 'auto' )!.handler!( '/auto', {
				ui,
				getSessionId: async () => 'this-chat',
			} as never );

		try {
			await auto();
			expect( await readAgentAutoMode( 'this-chat' ) ).toBe( true );
			expect( await readAgentAutoMode() ).toBe( false );
			expect( ui.setAutoMode ).toHaveBeenLastCalledWith( true );
			expect( ui.showInfo ).toHaveBeenLastCalledWith( expect.stringMatching( /^Auto is on/ ) );

			await auto();
			expect( await readAgentAutoMode( 'this-chat' ) ).toBe( false );
			expect( ui.setAutoMode ).toHaveBeenLastCalledWith( false );
			expect( ui.showInfo ).toHaveBeenLastCalledWith( expect.stringMatching( /^Ask is on/ ) );
		} finally {
			vi.unstubAllEnvs();
			await rm( configDir, { recursive: true, force: true } );
		}
	} );
} );

describe( '/notifications slash command', () => {
	it( 'saves the choice named after the command, or the one the user picks', async () => {
		const configDir = await mkdtemp( path.join( os.tmpdir(), 'studio-notifications-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
		const ui = {
			askUser: vi.fn().mockResolvedValue( { 0: 'Auto' } ),
			showInfo: vi.fn(),
			showError: vi.fn(),
		};
		const notifications = ( prompt: string ) =>
			AI_CHAT_SLASH_COMMANDS.find( ( command ) => command.name === 'notifications' )!.handler!(
				prompt,
				{ ui } as never
			);

		try {
			await notifications( '/notifications off' );
			expect( await readTerminalNotificationsSetting() ).toBe( 'off' );

			await notifications( '/notifications loud' );
			expect( ui.showError ).toHaveBeenCalled();
			expect( await readTerminalNotificationsSetting() ).toBe( 'off' );

			await notifications( '/notifications' );
			expect( ui.askUser ).toHaveBeenCalledWith( [
				expect.objectContaining( {
					options: expect.arrayContaining( [
						expect.objectContaining( { label: 'Off (current)' } ),
					] ),
				} ),
			] );
			expect( await readTerminalNotificationsSetting() ).toBe( 'auto' );
		} finally {
			vi.unstubAllEnvs();
			await rm( configDir, { recursive: true, force: true } );
		}
	} );
} );

describe( '/model slash command', () => {
	const setAccount = ( {
		hasPaid,
		automattician = false,
		purchasedAtTopUp,
	}: {
		hasPaid: boolean;
		automattician?: boolean;
		purchasedAtTopUp?: number;
	} ) => {
		vi.mocked( isAutomatticianFromToken ).mockResolvedValue( automattician );
		vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'wpcom-token' } as never );
		vi.mocked( fetchStudioAssistantQuota ).mockResolvedValue( {
			purchasedRemaining: hasPaid ? 100_000 : 0,
			purchasedAtTopUp,
		} as never );
	};

	// Locks in the labelToId-map matcher introduced in slash-commands.ts.
	// The previous implementation used `selectedLabel.startsWith( label )`,
	// which silently picked the wrong id whenever one model's label was a
	// prefix of another's (e.g. "GPT 5.6" prefix of "GPT 5.6 Sol"). We don't
	// currently expose any prefix-colliding labels, but the fix is general
	// and we want the regression coverage to survive future additions.
	it( 'withholds the paid tiers from accounts that never bought credits', async () => {
		setAccount( { hasPaid: false } );
		const { ctx } = buildModelCtx( {
			currentModel: 'fast',
			askUserResponse: 'Balanced',
		} );

		await modelHandler!( '/model', ctx );

		// Balanced was never offered, so the pick resolves to nothing.
		expect( ctx.currentModel ).toBe( 'fast' );
		const [ questions ] = vi.mocked( ctx.ui.askUser ).mock.calls[ 0 ];
		expect( questions[ 0 ].options.map( ( option ) => option.description ) ).toEqual( [ 'fast' ] );
		expect( ctx.ui.showInfo ).toHaveBeenCalledWith(
			expect.stringContaining( 'purchased AI credits' )
		);
	} );

	it( 'offers the paid tiers to Automatticians regardless of credits', async () => {
		setAccount( { hasPaid: false, automattician: true } );
		const { ctx } = buildModelCtx( {
			currentModel: 'fast',
			askUserResponse: 'Strong',
		} );

		await modelHandler!( '/model', ctx );

		const [ questions ] = vi.mocked( ctx.ui.askUser ).mock.calls[ 0 ];
		expect( questions[ 0 ].options.map( ( option ) => option.description ) ).toEqual( [
			'fast',
			'balanced',
			'strong',
		] );
		expect( ctx.currentModel ).toBe( 'strong' );
	} );

	it( 'keeps offering the paid tiers after the purchased credits are spent', async () => {
		setAccount( { hasPaid: false, purchasedAtTopUp: 500_000 } );
		const { ctx } = buildModelCtx( {
			currentModel: 'fast',
			askUserResponse: 'Balanced',
		} );

		await modelHandler!( '/model', ctx );

		expect( ctx.currentModel ).toBe( 'balanced' );
		expect( ctx.ui.showInfo ).not.toHaveBeenCalledWith(
			expect.stringContaining( 'purchased AI credits' )
		);
	} );

	it( 'keeps offering the current model even when it needs purchased credits', async () => {
		setAccount( { hasPaid: false } );
		const { ctx } = buildModelCtx( {
			currentModel: 'strong',
			askUserResponse: 'Fast',
		} );

		await modelHandler!( '/model', ctx );

		const [ questions ] = vi.mocked( ctx.ui.askUser ).mock.calls[ 0 ];
		expect( questions[ 0 ].options.map( ( option ) => option.description ) ).toEqual( [
			'fast',
			'strong',
		] );
		expect( ctx.currentModel ).toBe( 'fast' );
	} );

	it( 'still resolves the picked model when its label carries the "(current)" suffix', async () => {
		const { ctx, persistMock } = buildModelCtx( {
			currentModel: 'fast',
			askUserResponse: 'Fast (current)',
		} );

		await modelHandler!( '/model', ctx );

		// Same model picked → no swap, no persist.
		expect( ctx.currentModel ).toBe( 'fast' );
		expect( persistMock ).not.toHaveBeenCalled();
	} );
} );

vi.mock( '@studio/common/lib/studio-assistant-top-up-pricing', async ( importOriginal ) => {
	const actual = await importOriginal< object >();
	return { ...actual, fetchStudioAssistantTopUpPricing: vi.fn() };
} );

vi.mock( 'cli/lib/browser', () => ( { openBrowser: vi.fn() } ) );

describe( '/credits slash command', () => {
	const cmd = AI_CHAT_SLASH_COMMANDS.find( ( c ) => c.name === 'credits' )!;

	function makeUi() {
		return {
			showInfo: vi.fn(),
			showError: vi.fn(),
			showSuccess: vi.fn(),
			showProgress: vi.fn(),
			setBusy: vi.fn(),
			askUser: vi.fn(),
		};
	}

	function makeCtx( ui: ReturnType< typeof makeUi > ): SlashCommandContext {
		return {
			ui: ui as unknown as SlashCommandContext[ 'ui' ],
			currentModel: 'claude-sonnet-4-5' as SlashCommandContext[ 'currentModel' ],
			currentProvider: 'wpcom' as SlashCommandContext[ 'currentProvider' ],
			showCapabilitiesOnConnect: false,
			switchProvider: vi.fn().mockResolvedValue( undefined ),
			connect: vi.fn().mockResolvedValue( undefined ),
			maybeAutoSwitchProvider: vi.fn().mockResolvedValue( undefined ),
			persistSessionContext: vi.fn().mockResolvedValue( undefined ),
			getSessionId: vi.fn(),
			readThinking: vi.fn().mockResolvedValue( undefined ),
			persistThinking: vi.fn(),
			replyToMessage: vi.fn(),
			clearSession: vi.fn().mockResolvedValue( undefined ),
			branchChat: vi.fn(),
		};
	}

	const gbpPricing = {
		options: [
			{ credits: 100000, display: '£7.50' },
			{ credits: 500000, display: '£37.50' },
		],
	};

	async function mocks() {
		return {
			auth: await import( '@studio/common/lib/auth-token' ),
			quota: await import( '@studio/common/lib/studio-assistant-quota' ),
			pricing: await import( '@studio/common/lib/studio-assistant-top-up-pricing' ),
			browser: await import( 'cli/lib/browser' ),
		};
	}

	beforeEach( async () => {
		const m = await mocks();
		vi.mocked( m.auth.readAuthToken ).mockResolvedValue( {
			accessToken: 'token',
		} as Awaited< ReturnType< typeof m.auth.readAuthToken > > );
		vi.mocked( m.quota.fetchStudioAssistantQuota ).mockResolvedValue( null );
		vi.mocked( m.pricing.fetchStudioAssistantTopUpPricing ).mockResolvedValue( null );
		vi.mocked( m.browser.openBrowser ).mockResolvedValue( undefined );
	} );

	it( 'asks the user to sign in instead of calling WordPress.com', async () => {
		const m = await mocks();
		vi.mocked( m.auth.readAuthToken ).mockResolvedValue( null );
		const ui = makeUi();

		const result = await cmd.handler!( '/credits', makeCtx( ui ) );

		expect( m.quota.fetchStudioAssistantQuota ).not.toHaveBeenCalled();
		expect( ui.showInfo ).toHaveBeenCalledWith( expect.stringContaining( '/login' ) );
		expect( ui.askUser ).not.toHaveBeenCalled();
		expect( result ).toBe( 'continue' );
	} );

	it( 'shows both credit pools, then offers every priced top-up', async () => {
		const m = await mocks();
		vi.mocked( m.quota.fetchStudioAssistantQuota ).mockResolvedValue( {
			costUsage: 1,
			costCap: 100,
			emailVerified: true,
			hasPaymentMethod: true,
			allowanceRemaining: 960000,
			purchasedRemaining: 150000,
		} as Awaited< ReturnType< typeof m.quota.fetchStudioAssistantQuota > > );
		vi.mocked( m.pricing.fetchStudioAssistantTopUpPricing ).mockResolvedValue( gbpPricing );

		const ui = makeUi();
		ui.askUser.mockResolvedValue( { 0: '500,000 credits' } );

		await cmd.handler!( '/credits', makeCtx( ui ) );

		// One paragraph: separate showInfo calls each pad themselves with
		// blank lines, so the two figures must travel together.
		expect( ui.showInfo ).toHaveBeenCalledWith(
			'Free credits remaining: 960,000\nPurchased credits remaining: 150,000'
		);
		const options = ui.askUser.mock.calls[ 0 ][ 0 ][ 0 ].options;
		expect( options ).toEqual( [
			{ label: '100,000 credits', description: '£7.50' },
			{ label: '500,000 credits', description: '£37.50' },
		] );
		expect( m.browser.openBrowser ).toHaveBeenCalledWith(
			'https://wordpress.com/checkout/studio/studio-code-ai-credits:-q-500000'
		);
	} );

	it( 'hides the free pool once it is spent', async () => {
		const m = await mocks();
		vi.mocked( m.quota.fetchStudioAssistantQuota ).mockResolvedValue( {
			costUsage: 1,
			costCap: 100,
			emailVerified: true,
			hasPaymentMethod: true,
			allowanceRemaining: 0,
			purchasedRemaining: 0,
		} as Awaited< ReturnType< typeof m.quota.fetchStudioAssistantQuota > > );

		const ui = makeUi();
		ui.askUser.mockResolvedValue( { 0: 'Add AI credits' } );

		await cmd.handler!( '/credits', makeCtx( ui ) );

		expect( ui.showInfo ).not.toHaveBeenCalledWith(
			expect.stringContaining( 'Free credits remaining' )
		);
		expect( ui.showInfo ).toHaveBeenCalledWith( 'Purchased credits remaining: 0' );
	} );

	it( 'falls back to the fixed top-up when nothing could be priced', async () => {
		const m = await mocks();
		vi.mocked( m.pricing.fetchStudioAssistantTopUpPricing ).mockResolvedValue( { options: [] } );

		const ui = makeUi();
		ui.askUser.mockResolvedValue( { 0: 'Add AI credits' } );

		await cmd.handler!( '/credits', makeCtx( ui ) );

		const options = ui.askUser.mock.calls[ 0 ][ 0 ][ 0 ].options;
		expect( options ).toHaveLength( 1 );
		expect( options[ 0 ].label ).toBe( 'Add AI credits' );
		expect( m.browser.openBrowser ).toHaveBeenCalledWith(
			'https://wordpress.com/checkout/studio/studio-code-ai-credits:-q-100000'
		);
	} );

	it( 'still offers top-ups when the balance cannot be read', async () => {
		const m = await mocks();
		vi.mocked( m.pricing.fetchStudioAssistantTopUpPricing ).mockResolvedValue( gbpPricing );

		const ui = makeUi();
		ui.askUser.mockResolvedValue( { 0: '100,000 credits' } );

		await cmd.handler!( '/credits', makeCtx( ui ) );

		expect( ui.showInfo ).toHaveBeenCalledWith( 'Studio Code limits are temporarily unavailable.' );
		expect( ui.askUser ).toHaveBeenCalledOnce();
		expect( m.browser.openBrowser ).toHaveBeenCalled();
	} );

	it( 'opens nothing when the picker is canceled (Esc)', async () => {
		const m = await mocks();
		vi.mocked( m.pricing.fetchStudioAssistantTopUpPricing ).mockResolvedValue( gbpPricing );

		const ui = makeUi();
		ui.askUser.mockRejectedValue(
			Object.assign( new Error( 'aborted' ), { name: 'AbortPromptError' } )
		);

		const result = await cmd.handler!( '/credits', makeCtx( ui ) );

		expect( m.browser.openBrowser ).not.toHaveBeenCalled();
		expect( ui.showInfo ).toHaveBeenCalledWith( 'Canceled.' );
		expect( result ).toBe( 'continue' );
	} );
} );

describe( '/connect and /disconnect', () => {
	const command = ( name: string ) => AI_CHAT_SLASH_COMMANDS.find( ( c ) => c.name === name )!;
	function makeCtx() {
		return {
			ui: {
				showInfo: vi.fn(),
				showError: vi.fn(),
				showSuccess: vi.fn(),
				askUser: vi.fn().mockResolvedValue( { 0: 'Anthropic' } ),
				stop: vi.fn(),
				start: vi.fn(),
			} as never,
			currentModel: 'fast',
			currentProvider: 'wpcom',
			showCapabilitiesOnConnect: false,
			switchProvider: vi.fn(),
			connect: vi.fn(),
			maybeAutoSwitchProvider: vi.fn(),
			persistSessionContext: vi.fn(),
			getSessionId: vi.fn(),
			readThinking: vi.fn().mockResolvedValue( undefined ),
			persistThinking: vi.fn(),
			replyToMessage: vi.fn(),
			clearSession: vi.fn(),
			branchChat: vi.fn(),
		} satisfies SlashCommandContext;
	}

	beforeEach( async () => {
		const { isProviderConnected } = await import( 'cli/lib/providers' );
		vi.mocked( isProviderConnected ).mockResolvedValue( true );
	} );

	it( 'connects the provider named after the command, or the one the user picks', async () => {
		const ctx = makeCtx();

		await command( 'connect' ).handler!( '/connect openai', ctx );
		expect( ctx.connect ).toHaveBeenLastCalledWith( 'openai', { force: true } );

		await command( 'connect' ).handler!( '/connect', ctx );
		expect( ctx.connect ).toHaveBeenLastCalledWith( 'anthropic', { force: true } );
	} );

	it( 'sets the chat’s thinking level, except on models Studio Code tunes', async () => {
		const ctx = {
			...makeCtx(),
			currentProvider: 'anthropic' as const,
			currentModel: 'claude-opus-5-5' as const,
		};

		await command( 'thinking' ).handler!( '/thinking off', ctx );
		expect( ctx.persistThinking ).toHaveBeenCalledWith( 'off' );

		const wpcom = makeCtx();
		await command( 'thinking' ).handler!( '/thinking off', wpcom );
		expect( wpcom.persistThinking ).not.toHaveBeenCalled();
	} );

	it( 'disconnects a provider, and signs out of Studio for WordPress.com', async () => {
		const { disconnectProvider } = await import( '@studio/common/lib/ai-settings' );
		const { runCommand: logout } = await import( 'cli/commands/auth/logout' );
		const ctx = makeCtx();

		await command( 'disconnect' ).handler!( '/disconnect anthropic', ctx );
		expect( disconnectProvider ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 'anthropic' } )
		);

		await command( 'disconnect' ).handler!( '/disconnect wpcom', ctx );
		expect( logout ).toHaveBeenCalled();
		expect( ctx.maybeAutoSwitchProvider ).toHaveBeenCalledTimes( 2 );
	} );
} );

it.each( [ false, true ] )(
	'keeps the terminal chat open after /branch (failure: %s)',
	async ( fails ) => {
		const { ctx } = buildModelCtx( { askUserResponse: '' } );
		if ( fails )
			vi.mocked( ctx.branchChat ).mockRejectedValueOnce( new Error( 'Could not copy the branch' ) );
		const handler = AI_CHAT_SLASH_COMMANDS.find( ( command ) => command.name === 'branch' )!
			.handler!;
		await expect( handler( '/branch', ctx ) ).resolves.toBe( 'continue' );
		expect( ctx.branchChat ).toHaveBeenCalledTimes( 1 );
		if ( fails ) expect( ctx.ui.showError ).toHaveBeenCalledWith( 'Could not copy the branch' );
		else expect( ctx.ui.showError ).not.toHaveBeenCalled();
	}
);

describe( '/publish slash command', () => {
	const publishHandler = AI_CHAT_SLASH_COMMANDS.find( ( c ) => c.name === 'publish' )?.handler;
	const sameNameSites = [
		{ id: 1, name: 'Acme', url: 'https://acme.example', syncSupport: 'syncable' },
		{ id: 2, name: 'Acme', url: 'https://staging.acme.example', syncSupport: 'syncable' },
	];

	type Question = { question: string; options: Array< { label: string; description: string } > };

	function buildPublishCtx( pick: ( options: Question[ 'options' ] ) => string, confirm: string ) {
		const askUser = vi.fn( async ( [ q ]: Question[] ) => ( {
			0: q.question.startsWith( 'Select' ) ? pick( q.options ) : confirm,
		} ) );
		const ui = {
			activeSite: { name: 'local', path: '/Users/test/Studio/local', running: true },
			askUser,
			showInfo: vi.fn(),
			showError: vi.fn(),
			showSuccess: vi.fn(),
			showProgress: vi.fn(),
			setBusy: vi.fn(),
			setLoaderMessage: vi.fn(),
		};
		return { ctx: { ui } as unknown as SlashCommandContext, ui, askUser };
	}

	beforeEach( () => {
		vi.clearAllMocks();
		vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'token' } as never );
		vi.mocked( fetchSyncableSites ).mockResolvedValue( sameNameSites as never );
	} );

	it( 'pushes to the site the user picked when two sites share a name', async () => {
		const { ctx, askUser } = buildPublishCtx( ( options ) => options[ 1 ].label, 'Publish' );

		await publishHandler?.( '', ctx );

		const [ pickerQuestion ] = askUser.mock.calls[ 0 ][ 0 ];
		const labels = pickerQuestion.options.map( ( o ) => o.label );
		expect( new Set( labels ).size ).toBe( labels.length );
		expect( runPushCommand ).toHaveBeenCalledTimes( 1 );
		expect( vi.mocked( runPushCommand ).mock.calls[ 0 ][ 2 ] ).toBe( '2' );
	} );

	it( 'names the picked site URL in the confirmation and pushes nothing when canceled', async () => {
		const { ctx, askUser, ui } = buildPublishCtx( ( options ) => options[ 1 ].label, 'Cancel' );

		await publishHandler?.( '', ctx );

		const confirmQuestion = askUser.mock.calls[ 1 ]?.[ 0 ][ 0 ];
		expect( confirmQuestion?.question ).toContain( 'https://staging.acme.example' );
		expect( runPushCommand ).not.toHaveBeenCalled();
		expect( ui.showInfo ).toHaveBeenCalledWith( 'Publish canceled.' );
	} );

	it.each( [
		{ answer: 'Publish anyway', shown: 'showSuccess' as const },
		{ answer: 'Cancel', shown: 'showInfo' as const },
	] )(
		'asks before replacing what changed live, and takes $answer',
		async ( { answer, shown } ) => {
			const { ctx, askUser, ui } = buildPublishCtx( ( options ) => options[ 1 ].label, 'Publish' );
			vi.mocked( runPushCommand ).mockImplementationOnce( async ( _p, _o, _r, _l, flags ) => {
				askUser.mockResolvedValueOnce( { 0: answer } );
				const overwrite = await flags!.confirmOverwriteLiveChanges!( 'Acme has 1 new comment.' );
				return overwrite ? ( sameNameSites[ 1 ] as never ) : undefined;
			} );

			await publishHandler?.( '', ctx );

			expect( askUser.mock.lastCall?.[ 0 ][ 0 ].question ).toBe( 'Acme has 1 new comment.' );
			expect( ui[ shown ] ).toHaveBeenCalledOnce();
		}
	);

	it( 'keeps the plain name as the label when names are unique', async () => {
		vi.mocked( fetchSyncableSites ).mockResolvedValue( [
			{ id: 1, name: 'Acme', url: 'https://acme.example', syncSupport: 'syncable' },
			{ id: 3, name: 'Blog', url: 'https://blog.example', syncSupport: 'syncable' },
		] as never );
		const { ctx, askUser } = buildPublishCtx( ( options ) => options[ 1 ].label, 'Publish' );

		await publishHandler?.( '', ctx );

		const [ pickerQuestion ] = askUser.mock.calls[ 0 ][ 0 ];
		expect( pickerQuestion.options.map( ( o ) => o.label ) ).toEqual( [ 'Acme', 'Blog' ] );
		expect( vi.mocked( runPushCommand ).mock.calls[ 0 ][ 2 ] ).toBe( '3' );
	} );
} );

it.each( [
	[ '', [ 'model', 'provider', 'thinking' ] ],
	[ '1', [] ],
] )( 'offers a chat’s own model choices only outside multiplayer mode (%j)', ( mode, expected ) => {
	vi.stubEnv( 'STUDIO_MULTIPLAYER', mode );
	const choices = getActiveSlashCommands().filter( ( { name } ) =>
		[ 'model', 'provider', 'thinking' ].includes( name )
	);
	expect( choices.map( ( { name } ) => name ) ).toEqual( expected );
	vi.unstubAllEnvs();
} );

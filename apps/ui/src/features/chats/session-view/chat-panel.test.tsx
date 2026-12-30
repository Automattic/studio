import { composerText, setComposerText } from '@/test/composer-input';
import { ADD_PAYMENT_METHOD_URL } from '@studio/common/lib/studio-assistant-quota';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/test/deferred';
import { createModelChangeEntry } from '@/data/queries/use-sessions';
import {
	changeAnnotation,
	getSiteAnnotations,
	pickAnnotation,
	removeAnnotations,
	requestAnnotationSend,
	setAnnotating,
} from '@/features/annotations';
import { clearComposerDrafts } from '@/features/composer';
import { pendingProviderConnection } from '@/features/model-presentation';
import {
	aiSettings,
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { AgentRunEvent, SessionEntry } from '@/data/core';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import type { ProviderId } from '@studio/providers';

vi.setConfig( { testTimeout: 30_000 } );

const SITE_ID = 'notice-site';

async function setupChat( {
	provider = 'wpcom',
	quota = {},
	quotaError = false,
	settingsError = false,
	hasAnthropicApiKey = true,
	signedIn = true,
	pinnedProvider,
	entries = [],
	firstPrompt = 'Hello',
	running = false,
	wpcomModels,
}: {
	provider?: 'wpcom' | 'anthropic';
	quota?: Partial< StudioAssistantQuota >;
	quotaError?: boolean;
	settingsError?: boolean;
	hasAnthropicApiKey?: boolean;
	signedIn?: boolean;
	pinnedProvider?: 'wpcom' | 'anthropic';
	entries?: SessionEntry[];
	firstPrompt?: string;
	running?: boolean;
	// The WordPress.com tiers left turned on in Settings.
	wpcomModels?: ( 'fast' | 'balanced' | 'strong' )[];
} = {} ) {
	const site = makeSite( { id: SITE_ID, name: 'Example', running } );
	const context = pinnedProvider
		? [
				{
					type: 'custom',
					id: 'provider-context',
					customType: 'studio.session_context',
					data: { provider: pinnedProvider },
				} as SessionEntry,
		  ]
		: [];
	const connected = aiSettings(
		provider,
		[ signedIn && 'wpcom', hasAnthropicApiKey && 'anthropic' ].filter(
			( id ): id is ProviderId => !! id
		)
	);
	if ( wpcomModels ) {
		connected.accounts.wpcom = {
			connected: true,
			method: 'sign-in',
			models: wpcomModels.map( ( id ) => ( { id } ) ),
		};
	}
	const connector = createFakeConnector(
		{
			sites: [ site ],
			user: signedIn ? TEST_USER : null,
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: SITE_ID, firstPrompt } ),
					entries: [ ...context, ...entries ],
				},
			],
		},
		{
			capabilities: { nativeFolderPicker: true, studioLogs: true },
			getAiSettings: async () => {
				if ( settingsError ) {
					throw new Error( 'Connections unavailable' );
				}
				return connected;
			},
			getStudioAssistantQuota: async () => {
				if ( quotaError ) {
					throw new Error( 'Usage unavailable' );
				}
				return {
					costUsage: 0,
					costCap: 100,
					allowanceRemaining: 100,
					purchasedRemaining: 0,
					emailVerified: true,
					hasPaymentMethod: true,
					...quota,
				} as StudioAssistantQuota;
			},
		}
	);
	const view = renderApp( { connector, path: '/sessions/chat' } );
	await waitFor( () => expect( connector.getAiSettings ).toHaveBeenCalled() );
	if ( signedIn ) {
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );
	}
	await waitFor( () => expect( view.queryClient.isFetching() ).toBe( 0 ) );
	const input = await screen.findByRole( 'combobox', {
		name: 'Message WordPress Studio',
	} );
	return {
		...view,
		connector,
		input,
	};
}

const notice = () => screen.findByRole( 'alert' );
const sendButton = () => screen.getByRole( 'button', { name: 'Send message' } );
const COMPOSER = { name: 'Message WordPress Studio' };

it( 'shows the run resuming next to the composer after a typed answer', async () => {
	const question = 'Which layout?';
	const { connector, input } = await setupChat( { running: true } );
	const status = () => screen.getByRole( 'status', { name: 'Chat activity' } );
	const timestamp = new Date().toISOString();
	const emit = ( event: AgentRunEvent[ 'event' ] ) =>
		act( () => connector.emit( 'onAgentEvent', { sessionId: 'chat', runId, event } ) );

	setComposerText( input, 'Redesign the page' );
	fireEvent.click( sendButton() );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	const { runId } = await connector.continueSession.mock.results[ 0 ].value;
	emit( { type: 'run.started', timestamp } );
	emit( {
		type: 'question.asked',
		timestamp,
		questions: [
			{
				question,
				options: [ { label: 'Grid', description: '' } ],
			},
		],
	} );
	expect( status() ).toBeEmptyDOMElement();

	const card = within( await screen.findByRole( 'group', { name: question } ) );
	fireEvent.change( card.getByRole( 'textbox', { name: 'Something else' } ), {
		target: { value: 'Two columns' },
	} );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send answer' } ) );
	await waitFor( () =>
		expect( connector.answerAgentQuestion ).toHaveBeenCalledWith( runId, {
			[ question ]: 'Two columns',
		} )
	);
	expect( status() ).toHaveTextContent( 'Working' );
	expect( status().closest( '[data-chat-transcript]' ) ).toBeNull();

	emit( { type: 'run.exited', timestamp, status: 'success', code: 0 } );
	expect( status() ).toBeEmptyDOMElement();
} );

describe( 'Composer site controls', () => {
	beforeEach( () => clearComposerDrafts() );
	afterEach( () => setAnnotating( SITE_ID, false ) );

	it.each( [ 'keyboard', 'pointer' ] )(
		'opens a fresh chat through /new using %s without sending or losing the previous draft',
		async ( source ) => {
			const { connector, input, history } = await setupChat( { running: true } );
			if ( source === 'keyboard' ) {
				act( () =>
					connector.emit( 'onAgentEvent', {
						sessionId: 'chat',
						runId: 'active-run',
						event: { type: 'run.started', timestamp: new Date().toISOString() },
					} )
				);
			}
			setComposerText( input, 'Keep this draft /new' );
			const command = await screen.findByRole( 'option', { name: 'New chat' } );
			if ( source === 'keyboard' ) fireEvent.keyDown( input, { key: 'Enter' } );
			else fireEvent.click( command );
			await waitFor( () => expect( history.location.pathname ).toBe( `/sites/${ SITE_ID }/new` ) );
			await waitFor( () => expect( screen.getByRole( 'combobox', COMPOSER ) ).toHaveFocus() );
			expect( composerText( screen.getByRole( 'combobox', COMPOSER ) ) ).toBe( '' );
			expect( connector.createSession ).not.toHaveBeenCalled();
			expect( connector.continueSession ).not.toHaveBeenCalled();
			expect( connector.interruptAgentRun ).not.toHaveBeenCalled();
			await act( async () => history.back() );
			await waitFor( () =>
				expect( composerText( screen.getByRole( 'combobox', COMPOSER ) ) ).toBe(
					'Keep this draft '
				)
			);
		}
	);

	it.each( [ 'menu', 'slash' ] )(
		'enables preview annotations through %s without sending the draft',
		async ( source ) => {
			const { connector, input } = await setupChat( { running: true } );
			for ( let round = 0; round < 2; round++ ) {
				setComposerText(
					input,
					source === 'slash' ? 'Keep this draft /annotate' : 'Keep this draft'
				);
				if ( source === 'menu' ) fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
				const options = await screen.findAllByRole( 'option', { name: 'Annotate' } );
				expect( options ).toHaveLength( 1 );
				if ( source === 'slash' ) fireEvent.keyDown( input, { key: 'Enter' } );
				else fireEvent.click( options[ 0 ] );
				await waitFor( () => expect( getSiteAnnotations( SITE_ID ).active ).toBe( true ) );
				expect( composerText( input ) ).toBe(
					source === 'slash' ? 'Keep this draft ' : 'Keep this draft'
				);
			}
			expect( connector.continueSession ).not.toHaveBeenCalled();
			expect( connector.startSite ).not.toHaveBeenCalled();
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
			expect( screen.getByRole( 'button', { name: 'Hide panel' } ) ).toBeVisible();
		}
	);

	it( 'starts a stopped site for annotation and exits annotation mode if starting fails', async () => {
		const { connector, input } = await setupChat();
		connector.startSite.mockRejectedValueOnce( new Error( 'Unable to start' ) );
		setComposerText( input, '/annotate' );
		await screen.findByRole( 'option', { name: 'Annotate' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( SITE_ID ) );
		await waitFor( () => expect( getSiteAnnotations( SITE_ID ).active ).toBe( false ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'asks to connect a provider before enabling annotations', async () => {
		const { connector, input } = await setupChat( { signedIn: false, hasAnthropicApiKey: false } );
		setComposerText( input, '/annotate' );
		await screen.findByRole( 'option', { name: 'Annotate' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await screen.findByRole( 'dialog' );
		expect( getSiteAnnotations( SITE_ID ).active ).toBe( false );
		expect( connector.startSite ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it.each( [ 'menu', 'slash' ] )(
		'starts through %s and stops through slash without sending or losing the draft',
		async ( source ) => {
			const { connector, input, queryClient } = await setupChat( {
				signedIn: false,
				hasAnthropicApiKey: false,
			} );
			for ( const action of [ 'start', 'stop' ] as const ) {
				const useSlash = source === 'slash' || action === 'stop';
				const command = action === 'start' ? connector.startSite : connector.stopSite;
				const run = command.getMockImplementation()!;
				let finish!: () => void;
				command.mockImplementationOnce(
					( id ) =>
						new Promise( ( resolve ) => {
							finish = () => resolve( run( id ) );
						} )
				);
				const label = action === 'start' ? /^Start site(?: |$)/ : 'Stop site';
				setComposerText( input, useSlash ? `Keep this draft /${ action }` : 'Keep this draft' );
				if ( useSlash ) {
					await screen.findByRole( 'option', { name: label } );
					fireEvent.keyDown( input, { key: 'Enter' } );
				} else {
					fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
					fireEvent.click( await screen.findByRole( 'option', { name: label } ) );
				}
				await waitFor( () => expect( command ).toHaveBeenCalledExactlyOnceWith( SITE_ID ) );
				expect( composerText( input ) ).toBe( useSlash ? 'Keep this draft ' : 'Keep this draft' );
				setComposerText( input, `Keep this draft /${ action }` );
				expect( screen.queryByRole( 'option', { name: label } ) ).not.toBeInTheDocument();
				expect( command ).toHaveBeenCalledOnce();
				fireEvent.keyDown( input, { key: 'Escape' } );
				await act( async () => finish() );
				await waitFor( () => expect( queryClient.isMutating() ).toBe( 0 ) );
			}
			expect( connector.continueSession ).not.toHaveBeenCalled();
		}
	);

	it.each( [ false, true ] )(
		'keeps Send in the composer when running is %s',
		async ( running ) => {
			const { connector, input } = await setupChat( { running } );
			expect( sendButton() ).toHaveAttribute( 'aria-disabled', 'true' );
			setComposerText( input, 'Update the homepage' );
			expect( sendButton() ).not.toHaveAttribute( 'aria-disabled', 'true' );
			setComposerText( input, '  ' );
			expect( sendButton() ).toHaveAttribute( 'aria-disabled', 'true' );
			expect( connector.startSite ).not.toHaveBeenCalled();
		}
	);
} );

function anthropicRow( dialog: HTMLElement ) {
	return within( within( dialog ).getByRole( 'group', { name: 'Anthropic' } ) );
}

describe( 'Composer access notices', () => {
	beforeEach( () => localStorage.clear() );

	it.each( [ 'wpcom', 'anthropic' ] as const )(
		'hides the notice when %s can send, even if an unused provider has an error',
		async ( provider ) => {
			const { input } = await setupChat( {
				provider,
				quotaError: provider === 'anthropic',
			} );
			expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
			setComposerText( input, 'Keep this draft' );
			expect( sendButton() ).toBeEnabled();
		}
	);

	it.each( [
		{ settingsError: true, message: 'Couldn’t load your AI provider.' },
		{ quotaError: true, message: 'AI usage is currently unavailable.' },
	] )( 'retries $message without submitting or clearing the draft', async ( options ) => {
		const { connector, input } = await setupChat( options );
		const alert = await notice();
		expect( alert ).toHaveTextContent( options.message );
		expect( within( alert ).getAllByRole( 'button' ) ).toHaveLength( 1 );
		setComposerText( input, 'Preserve this draft' );
		const check = deferred< never >();
		const request = options.settingsError
			? connector.getAiSettings
			: connector.getStudioAssistantQuota;
		request.mockClear().mockReturnValueOnce( check.promise );
		const retry = within( alert ).getByRole( 'button', { name: 'Retry' } );
		retry.focus();
		fireEvent.click( retry );
		await waitFor( () => expect( retry ).toHaveAttribute( 'aria-busy', 'true' ) );
		expect( within( retry ).getByRole( 'status', { hidden: true } ) ).toBeInTheDocument();
		fireEvent.click( retry );
		expect( request ).toHaveBeenCalledOnce();

		await act( async () => check.reject( new Error( 'Still unavailable' ) ) );
		await waitFor( () => expect( retry ).not.toHaveAttribute( 'aria-busy' ) );
		expect( retry ).toHaveFocus();
		expect( retry ).toHaveAccessibleName( 'Retry' );
		expect( composerText( input ) ).toBe( 'Preserve this draft' );
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'asks an unverified account to verify its email, not to add credits', async () => {
		const { connector } = await setupChat( {
			quota: { emailVerified: false, allowanceRemaining: 0, purchasedRemaining: 0 },
		} );
		const alert = await notice();
		expect( alert ).toHaveTextContent( 'Verify your WordPress.com email.' );
		expect( within( alert ).getAllByRole( 'button' ) ).toHaveLength( 1 );
		expect(
			within( alert ).queryByRole( 'button', { name: 'Add credits' } )
		).not.toBeInTheDocument();

		connector.getStudioAssistantQuota.mockResolvedValue( {
			...( await connector.getStudioAssistantQuota() )!,
			emailVerified: true,
			allowanceRemaining: 100,
		} );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Retry' } ) );
		await waitFor( () => expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument() );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'opens the payment method form from the composer', async () => {
		const { connector } = await setupChat( {
			quota: { hasPaymentMethod: false, allowanceRemaining: 0 },
		} );
		const alert = await notice();
		expect( alert ).not.toHaveTextContent( /beta/i );
		const action = within( alert ).getByRole( 'button', { name: 'Add method' } );
		expect( within( alert ).getAllByRole( 'button' ) ).toHaveLength( 1 );
		expect(
			within( alert ).queryByRole( 'button', { name: 'Add credits' } )
		).not.toBeInTheDocument();
		fireEvent.click( action );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( ADD_PAYMENT_METHOD_URL );
	} );

	it.each( [
		{ studioCodeAiAccess: 'blocked', costUsage: 0 },
		{ studioCodeAiAccess: 'default', costUsage: 0 },
		{ studioCodeAiAccess: 'default', costUsage: 1 },
	] )(
		'opens Models when access is unavailable ($studioCodeAiAccess, usage $costUsage)',
		async ( quota ) => {
			const { connector, history } = await setupChat( {
				quota: { ...quota, studioCodeAiHasAccess: false, hasPaymentMethod: false },
			} );
			const alert = await notice();
			expect( alert ).toHaveTextContent( 'Use another AI provider.' );
			expect( within( alert ).getAllByRole( 'button' ) ).toHaveLength( 1 );
			fireEvent.click( within( alert ).getByRole( 'button', { name: 'View models' } ) );
			await waitFor( () => expect( history.location.search ).toContain( 'settings=providers' ) );
			expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		}
	);

	it( 'does not show a monthly-reset notice for the retired quota-only response', async () => {
		const { input } = await setupChat( {
			quota: {
				costUsage: 100,
				costCap: 100,
				allowanceRemaining: undefined,
				purchasedRemaining: undefined,
			},
		} );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		setComposerText( input, 'Keep this draft' );
		expect( sendButton() ).toBeEnabled();
	} );

	it( 'opens Usage before checkout and refreshes the balance on return', async () => {
		const { connector } = await setupChat( { quota: { allowanceRemaining: 0 } } );
		const alert = await notice();
		expect( alert ).toHaveTextContent( 'You’re out of WordPress.com AI credits.' );
		expect( within( alert ).getByRole( 'button' ) ).toHaveAccessibleName( 'Add credits' );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Add credits' } ) );
		const usage = await screen.findByRole( 'dialog', { name: 'Settings' } );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		fireEvent.click( await within( usage ).findByRole( 'button', { name: 'Buy credits' } ) );
		await waitFor( () => expect( connector.openExternalUrl ).toHaveBeenCalled() );
		const calls = connector.getStudioAssistantQuota.mock.calls.length;
		fireEvent( window, new Event( 'visibilitychange' ) );
		await waitFor( () =>
			expect( connector.getStudioAssistantQuota.mock.calls.length ).toBeGreaterThan( calls )
		);
	} );

	it( 'says when every model turned on needs credits the account lacks', async () => {
		const { connector } = await setupChat( { wpcomModels: [ 'balanced', 'strong' ] } );
		const alert = await notice();
		expect( alert ).toHaveTextContent( 'Paid credits required.' );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Add credits' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'opens Usage from a model that needs credits', async () => {
		await setupChat();
		fireEvent.click( screen.getByRole( 'button', { name: 'Model' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Other models' } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: /^Strong/ } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Model', hidden: true } ) ).toHaveTextContent(
			'Fast'
		);
	} );

	it( 'sends on a free model left on next to paid ones', async () => {
		await setupChat( { wpcomModels: [ 'fast', 'strong' ] } );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'shows only the offline notice when account actions are also unavailable', async () => {
		const { connector } = await setupChat( { quota: { allowanceRemaining: 0 } } );
		const online = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		try {
			act( () => {
				fireEvent( window, new Event( 'offline' ) );
			} );
			const alert = await screen.findByText( 'You’re offline.' );
			const actions = within( alert.closest( '[role="alert"]' )! );
			expect( actions.getAllByRole( 'button' ) ).toHaveLength( 1 );
			const calls = connector.getAiSettings.mock.calls.length;
			const retry = actions.getByRole( 'button', { name: 'Retry' } );
			fireEvent.click( retry );
			await waitFor( () =>
				expect( connector.getAiSettings.mock.calls.length ).toBeGreaterThan( calls )
			);
			expect( retry ).toHaveAttribute( 'aria-busy', 'true' );
			await waitFor( () => expect( retry ).not.toHaveAttribute( 'aria-busy' ) );
			expect( connector.continueSession ).not.toHaveBeenCalled();
		} finally {
			online.mockRestore();
			act( () => {
				fireEvent( window, new Event( 'online' ) );
			} );
		}
	} );

	it.each( [
		{ provider: 'wpcom' as const, payment: false, gated: true },
		{ provider: 'wpcom' as const, payment: null, gated: false },
		{ provider: 'anthropic' as const, payment: false, gated: false },
	] )(
		'checks payment access for $provider with payment=$payment',
		async ( { provider, payment, gated } ) => {
			const quota =
				payment === null
					? null
					: {
							costUsage: 0,
							costCap: 500000,
							costResetDate: '',
							emailVerified: true,
							hasPaymentMethod: payment,
							studioCodeAiHasAccess: true,
							studioCodeAiAccess: 'granted' as const,
							allowanceRemaining: 100,
							purchasedRemaining: 0,
							purchasedAtTopUp: 0,
					  };
			const connector = createFakeConnector(
				{ sites: [ makeSite( { id: 'one', path: '/sites/my-site' } ) ] },
				{
					getAiSettings: async () => aiSettings( provider, [ 'wpcom', 'anthropic' ] ),
					getStudioAssistantQuota: async () => quota,
				}
			);
			renderApp( { connector, path: '/sites/one/new' } );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			const input = await screen.findByRole( 'combobox', COMPOSER );
			if ( gated ) {
				const addPayment = await screen.findByRole( 'button', { name: 'Add method' } );
				expect( input ).toBeEnabled();
				expect( sendButton() ).toHaveAttribute( 'aria-disabled', 'true' );
				fireEvent.click( addPayment );
				expect( connector.openExternalUrl ).toHaveBeenCalledWith( ADD_PAYMENT_METHOD_URL );
				expect( connector.continueSession ).not.toHaveBeenCalled();
				connector.getStudioAssistantQuota.mockResolvedValue( {
					...quota!,
					hasPaymentMethod: true,
				} );
				fireEvent.focus( window, { relatedTarget: input } );
			}
			await waitFor( () => expect( input ).toBeEnabled() );
			await waitFor( () =>
				expect( screen.queryByRole( 'button', { name: 'Add method' } ) ).not.toBeInTheDocument()
			);
		}
	);

	it( 'connects a personal key without WordPress.com login', async () => {
		let connection: AiSettings = aiSettings( 'wpcom', [] );
		const site = makeSite( { id: 'one', path: '/sites/my-site' } );
		const connector = createFakeConnector(
			{
				user: null,
				sites: [ site ],
				sessions: [
					{
						summary: makeSession( {
							id: 'key-chat',
							ownerSiteId: 'one',
							ownerSitePath: site.path,
						} ),
						entries: [],
					},
				],
			},
			{
				getAiSettings: async () => connection,
				// Without WordPress.com, the provider connected becomes the default.
				connectProvider: async () => {
					connection = aiSettings( 'anthropic', [ 'anthropic' ] );
					return connection;
				},
				setAiProvider: async ( provider ) => {
					connection = { ...connection, provider };
					return connection;
				},
				continueSession: async () => ( { runId: 'key-run' } ),
			}
		);
		renderApp( { connector, path: '/sessions/key-chat' } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		const draftInput = await screen.findByRole( 'combobox', COMPOSER );
		setComposerText( draftInput, 'Update my site' );
		await screen.findByRole( 'button', { name: 'Connect' } );
		expect( draftInput ).toBeEnabled();
		expect( sendButton() ).toBeEnabled();
		fireEvent.click( sendButton() );
		expect( composerText( draftInput ) ).toBe( 'Update my site' );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
		expect( screen.queryByText( 'Checking access…' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Check again' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Connect' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( anthropicRow( dialog ).getByRole( 'button', { name: 'Connect' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use an API key' } ) );
		const keyInput = await screen.findByLabelText( 'Anthropic API key', { selector: 'input' } );
		expect( keyInput ).toHaveAttribute( 'type', 'password' );
		fireEvent.change( keyInput, { target: { value: '  test-key  ' } } );
		fireEvent.click(
			within( screen.getByRole( 'dialog', { name: 'Anthropic API key' } ) ).getByRole( 'button', {
				name: 'Connect',
			} )
		);
		await waitFor( () =>
			expect(
				anthropicRow( dialog ).getByRole( 'button', { name: 'Anthropic actions' } )
			).toBeEnabled()
		);
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close settings' } ) );
		await waitFor( () => expect( sendButton() ).toBeEnabled() );
		const input = screen.getByRole( 'combobox', COMPOSER );
		expect( composerText( input ) ).toBe( 'Update my site' );
		expect( connector.authenticate ).not.toHaveBeenCalled();
		fireEvent.click( sendButton() );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledWith(
				'key-chat',
				'Update my site',
				expect.anything()
			)
		);
	} );
} );

describe( 'Chat target selection', () => {
	afterEach( () => {
		const request = pendingProviderConnection.getSnapshot();
		if ( request ) pendingProviderConnection.clear( request );
	} );

	it.each( [
		{ signedIn: false, hasAnthropicApiKey: false },
		{ signedIn: true, hasAnthropicApiKey: false },
		{ signedIn: false, hasAnthropicApiKey: true },
		{ signedIn: true, hasAnthropicApiKey: true },
	] )( 'only lists models for connected providers: %j', async ( connections ) => {
		const { input, history, user } = await setupChat( connections );
		if ( ! connections.signedIn && ! connections.hasAnthropicApiKey ) {
			expect( screen.queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
			fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
			await screen.findByRole( 'option', { name: 'Add models…' } );
			expect( screen.queryByRole( 'option', { name: /^Choose model/ } ) ).not.toBeInTheDocument();
			await user.keyboard( '{Escape}' );
			setComposerText( input, '/model' );
			expect( await screen.findByRole( 'option', { name: 'Add models…' } ) ).toBeVisible();
			expect( screen.queryByRole( 'option', { name: /^Choose model/ } ) ).not.toBeInTheDocument();
			setComposerText( input, '' );
			await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
			return;
		}
		const modelButton = screen.getByRole( 'button', { name: 'Model' } );
		fireEvent.click( modelButton );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Other models' } ) );
		const connect = await screen.findByRole( 'menuitem', { name: /^Connect providers/ } );
		expect( !! screen.queryByRole( 'menuitemradio', { name: /^Fast/ } ) ).toBe(
			connections.signedIn
		);
		expect(
			screen
				.queryAllByRole( 'menuitemradio' )
				.filter( ( row ) => row.getAttribute( 'aria-description' ) === 'Needs credits' )
		).toHaveLength( connections.signedIn ? 2 : 0 );
		for ( const name of [ 'Sonnet 5.6', 'Opus 5.6' ] ) {
			expect( !! screen.queryByRole( 'menuitemradio', { name: new RegExp( `^${ name }` ) } ) ).toBe(
				connections.hasAnthropicApiKey
			);
		}
		fireEvent.click( connect );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'OpenAI API' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'OpenAI API key' } );
		expect( dialog ).toBeVisible();
		expect( history.location.pathname ).toBe( '/sessions/chat' );
		expect( history.location.search ).toBe( '' );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		await waitFor( () => expect( modelButton ).toHaveFocus() );
	} );

	it( 'shows setup before sending and keeps signed-out drafts editable', async () => {
		const { connector, input, history } = await setupChat( {
			signedIn: false,
			hasAnthropicApiKey: false,
		} );
		expect( input ).toBeEnabled();
		const alert = await notice();
		expect( alert ).toHaveTextContent( 'No AI provider connected.' );
		expect(
			screen.queryByRole( 'button', { name: 'Connect WordPress.com' } )
		).not.toBeInTheDocument();
		setComposerText( input, 'Build a homepage' );
		fireEvent.click( sendButton() );
		expect( sendButton() ).toBeEnabled();
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( composerText( input ) ).toBe( 'Build a homepage' ) );
		expect( connector.startSite ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Connect' } ) );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=providers' ) );
		expect( connector.authenticate ).not.toHaveBeenCalled();
	} );

	it( 'switches an empty chat to the picked model while preserving the draft', async () => {
		const { connector, input } = await setupChat( {
			provider: 'anthropic',
			signedIn: false,
			firstPrompt: '',
		} );
		connector.setSessionModel.mockImplementation( async ( id, model ) => {
			connector.state.sessions[ 0 ].entries.push( createModelChangeEntry( model ) );
		} );
		setComposerText( input, 'Preserve this draft' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Model' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: /^Opus 5.6/ } ) );
		await waitFor( () =>
			expect( connector.setSessionModel ).toHaveBeenCalledWith( 'chat', 'claude-opus-5-6' )
		);
		expect(
			composerText( screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ) )
		).toBe( 'Preserve this draft' );
		expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveAttribute(
			'aria-description',
			'Opus 5.6 · Anthropic'
		);
	} );

	it.each( [ false, true ] )(
		'starts a pinned model with its saved effort or a chat override (override %s)',
		async ( override ) => {
			const model = 'claude-sonnet-5-6';
			const key = 'anthropic:' + model;
			const connector = createFakeConnector(
				{ sites: [ makeSite( { id: 'one', running: true } ) ] },
				{ getAiSettings: async () => aiSettings( 'anthropic', [ 'anthropic' ] ) }
			);
			const preferences = await connector.getUserPreferences();
			connector.getUserPreferences.mockResolvedValue( {
				...preferences,
				pinnedModels: [ key ],
				pinnedModelEfforts: { [ key ]: 'high' },
			} );
			renderApp( { connector, path: '/sites/one/new' } );
			const input = await screen.findByRole( 'combobox', COMPOSER );
			const picker = await screen.findByRole( 'button', { name: 'Model' } );
			expect( picker ).toHaveTextContent( 'High' );
			fireEvent.click( picker );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: /Effort.*High/ } ) );
			expect( await screen.findByRole( 'menuitemradio', { name: 'High' } ) ).toBeChecked();
			fireEvent.click( screen.getByRole( 'menuitemradio', { name: override ? 'Low' : 'High' } ) );
			setComposerText( input, 'Hello' );
			fireEvent.click( sendButton() );
			await waitFor( () =>
				expect( connector.setSessionThinking ).toHaveBeenCalledWith(
					expect.any( String ),
					model,
					override ? 'low' : 'high'
				)
			);
			expect( connector.setUserPreferences ).not.toHaveBeenCalled();
		}
	);
	it.each( [ 'high', undefined ] as const )(
		'applies the new provider effort when two providers share a model ID (%s)',
		async ( effort ) => {
			const model = 'claude-sonnet-5-6';
			const key = `github-copilot:${ model }`;
			const provider = 'github-copilot';
			const settings = aiSettings( 'anthropic', [ 'anthropic', provider ] );
			settings.accounts[ provider ] = {
				connected: true,
				method: 'github',
				models: [ { id: model, label: 'Sonnet 5.6' } ],
			};
			const entries = [
				{ type: 'custom', customType: 'studio.user_prompt', data: { text: 'Hello' } },
				{ type: 'custom', customType: 'studio.session_context', data: { model, thinking: 'low' } },
			] as SessionEntry[];
			const connector = createFakeConnector(
				{
					sites: [ makeSite( { id: 'one', running: true } ) ],
					sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: 'one' } ), entries } ],
					preferences: {
						pinnedModels: [ `anthropic:${ model }`, key ],
						pinnedModelEfforts: effort ? { [ key ]: effort } : {},
					},
				},
				{ getAiSettings: async () => settings }
			);
			renderApp( { connector, path: '/sessions/chat' } );
			const picker = await screen.findByRole( 'button', { name: 'Model' } );
			expect( picker ).toHaveTextContent( 'Low' );
			fireEvent.click( picker );
			const copilot = await screen.findByRole( 'menuitemradio', {
				name: 'Sonnet 5.6',
				checked: false,
			} );
			expect( copilot ).toHaveAttribute( 'aria-description', 'GitHub Copilot' );
			fireEvent.click( copilot );
			await waitFor( () =>
				expect( connector.setSessionProvider ).toHaveBeenCalledWith(
					'chat',
					provider,
					model,
					effort ?? 'default'
				)
			);
			expect( picker ).toHaveTextContent( effort ? 'High' : /^Sonnet 5\.6$/ );
		}
	);

	it( 'sets how much the model thinks in the chat', async () => {
		const { connector } = await setupChat( { provider: 'anthropic', signedIn: false } );
		connector.setSessionThinking.mockImplementation( async ( id, model, thinking ) => {
			connector.state.sessions[ 0 ].entries.push( {
				type: 'custom',
				customType: 'studio.session_context',
				data: { model, thinking },
			} as SessionEntry );
		} );
		const picker = screen.getByRole( 'button', { name: 'Model' } );
		expect( picker ).toHaveTextContent( /^Sonnet 5\.6$/ );
		fireEvent.click( picker );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Effort/ } ) );
		expect( await screen.findByRole( 'menuitemradio', { name: 'Medium' } ) ).toBeChecked();
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Off' } ) );
		await waitFor( () =>
			expect( picker ).toHaveAttribute(
				'aria-description',
				'Sonnet 5.6 · Anthropic · Thinking: Off'
			)
		);
		expect( connector.setSessionThinking ).toHaveBeenCalledWith(
			'chat',
			'claude-sonnet-5-6',
			'off'
		);
		expect( picker ).toHaveTextContent( 'Off' );
		fireEvent.click( picker );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Effort/ } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Medium' } ) );
		await waitFor( () => expect( picker ).toHaveTextContent( /^Sonnet 5\.6$/ ) );
	} );

	it( 'shows an explicit local model effort and leaves its server default unlabeled', async () => {
		const settings = aiSettings( 'local-llm', [ 'local-llm' ] );
		settings.accounts[ 'local-llm' ] = {
			connected: true,
			method: 'server',
			models: [ { id: 'local-llm/qwen3', label: 'Qwen3' } ],
		};
		const connector = createFakeConnector(
			{ sites: [ makeSite( { id: 'one' } ) ] },
			{ getAiSettings: async () => settings }
		);
		renderApp( { connector, path: '/sites/one/new' } );
		const picker = await screen.findByRole( 'button', { name: 'Model' } );
		await waitFor( () => expect( picker ).toHaveTextContent( /^Qwen3$/ ) );
		fireEvent.click( picker );
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: /Effort.*Your server’s setting/ } )
		);
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Medium' } ) );
		await waitFor( () => expect( picker ).toHaveTextContent( 'Medium' ) );
	} );

	it( 'doesn’t offer thinking levels on WordPress.com', async () => {
		await setupChat( {
			entries: [
				{
					type: 'custom',
					customType: 'studio.session_context',
					data: { model: 'fast', thinking: 'high' },
				} as SessionEntry,
			],
		} );
		const picker = screen.getByRole( 'button', { name: 'Model' } );
		expect( picker ).toHaveTextContent( /^Fast$/ );
		fireEvent.click( picker );
		await screen.findByRole( 'menuitemradio', { name: /^Fast/ } );
		expect( screen.queryByRole( 'menuitem', { name: /^Effort/ } ) ).not.toBeInTheDocument();
	} );
} );

describe( 'Chat pane context menu', () => {
	it.each( [
		{
			name: 'single-choice questionnaire',
			entry: {
				type: 'custom',
				customType: 'studio.agent_question',
				data: { question: 'Which layout?', options: [ { label: 'Grid' } ] },
			},
		},
		{
			name: 'multiple-choice questionnaire',
			entry: {
				type: 'custom',
				customType: 'studio.agent_question',
				data: { question: 'Which layout?', multiSelect: true, options: [ { label: 'Grid' } ] },
			},
		},
		{
			name: 'tool call',
			entry: {
				type: 'message',
				message: {
					role: 'assistant',
					content: [ { type: 'toolCall', id: 'tool', name: 'read', arguments: {} } ],
				},
			},
		},
		{
			name: 'failure status marker',
			entry: {
				type: 'custom',
				customType: 'studio.turn_closed',
				data: { status: 'error' },
			},
		},
	] )( 'does not open chat actions on a $name or its contents', async ( { entry } ) => {
		await setupChat( {
			pinnedProvider: 'wpcom',
			entries: [ { id: 'entry', ...entry } as SessionEntry ],
		} );
		const transcript = document.querySelector( '[data-chat-transcript]' )!;
		const item = transcript.firstElementChild!.firstElementChild!;
		expect( item ).toBeInTheDocument();
		for ( const target of [ item, ...item.querySelectorAll( '*' ) ] ) {
			const event = new MouseEvent( 'contextmenu', { bubbles: true, cancelable: true } );
			fireEvent( target, event );
			expect( event.defaultPrevented ).toBe( false );
			expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		}
	} );

	it( 'opens the provider that refused a turn, which may not be the chat’s own', async () => {
		await setupChat( {
			pinnedProvider: 'wpcom',
			entries: [
				{
					type: 'custom',
					id: 'closed',
					customType: 'studio.turn_closed',
					data: {
						status: 'error',
						errorMessage: 'Anthropic rejected the API key. Connect Anthropic again in Settings.',
						refusedBy: 'anthropic',
					},
				} as SessionEntry,
			],
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Anthropic rejected the API key.' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Open Settings' } ) );

		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		await waitFor( () =>
			expect( settings.querySelector( '[data-setting-id="anthropic-provider"]' ) ).toBeVisible()
		);
	} );

	it.each( [ 'user', 'assistant' ] as const )(
		'preserves the native context menu on %s messages and their actions',
		async ( role ) => {
			const text = 'A message to right-click';
			const entry =
				role === 'user'
					? {
							type: 'custom',
							id: 'message',
							customType: 'studio.user_prompt',
							data: { text, source: 'prompt' },
					  }
					: {
							type: 'message',
							id: 'message',
							message: { role, content: [ { type: 'text', text } ] },
					  };
			await setupChat( { pinnedProvider: 'wpcom', entries: [ entry as SessionEntry ] } );
			for ( const target of [
				await screen.findByText( text ),
				screen.getByRole( 'button', { name: 'Copy message' } ),
			] ) {
				const event = new MouseEvent( 'contextmenu', { bubbles: true, cancelable: true } );
				fireEvent( target, event );
				expect( event.defaultPrevented ).toBe( false );
				expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
			}
		}
	);

	it( 'keeps the active chat rename shortcut available without a header menu', async () => {
		await setupChat( { pinnedProvider: 'wpcom' } );
		fireEvent.keyDown( document.body, {
			code: 'KeyR',
			key: 'r',
			altKey: true,
			ctrlKey: true,
		} );
		expect( await screen.findByRole( 'dialog', { name: 'Rename chat' } ) ).toBeVisible();
	} );

	it( 'leaves the native context menu available on the chat body', async () => {
		await setupChat( { pinnedProvider: 'wpcom', running: true } );
		const body = document.querySelector( '[data-chat-transcript]' )!.parentElement!;
		const event = new MouseEvent( 'contextmenu', { bubbles: true, cancelable: true } );
		fireEvent( body, event );
		expect( event.defaultPrevented ).toBe( false );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
	} );

	it( 'has no chat actions while the chat is loading', async () => {
		const connector = createFakeConnector( {
			sites: [ makeSite( { id: SITE_ID } ) ],
			sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: SITE_ID } ), entries: [] } ],
		} );
		connector.getSession.mockReturnValue( new Promise( () => {} ) );
		renderApp( { connector, path: '/sessions/chat' } );
		await waitFor( () => expect( connector.getSession ).toHaveBeenCalled() );
		const skeleton = document.querySelector( '[inert]' )!;
		const event = new MouseEvent( 'contextmenu', { bubbles: true, cancelable: true } );
		fireEvent( skeleton, event );
		expect( event.defaultPrevented ).toBe( false );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
	} );

	it( 'preserves the native composer context menu and its draft', async () => {
		const { input } = await setupChat( { pinnedProvider: 'wpcom' } );
		setComposerText( input, 'Keep this draft' );
		const event = new MouseEvent( 'contextmenu', { bubbles: true, cancelable: true } );
		fireEvent( input, event );
		expect( event.defaultPrevented ).toBe( false );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		expect( composerText( input ) ).toBe( 'Keep this draft' );
	} );
} );

describe( 'Chat attachment drop target', () => {
	afterEach( () => clearComposerDrafts() );
	const frame = () => document.querySelector( '[data-chat-transcript]' )!;
	const browserDrag = ( html: string, url: string ) => ( {
		types: [ 'text/html', 'text/uri-list' ],
		files: [],
		getData: ( type: string ) => ( type === 'text/html' ? html : url ),
	} );

	it( 'attaches a file once from the chat body and keeps it inside the composer', async () => {
		const { input } = await setupChat();
		const body = frame();
		const dataTransfer = {
			types: [ 'Files' ],
			files: [ new File( [ 'notes' ], 'notes.txt', { type: 'text/plain' } ) ],
			dropEffect: 'none',
		};
		fireEvent.dragEnter( body, { dataTransfer } );
		expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
		fireEvent.dragEnter( body.firstElementChild!, { dataTransfer } );
		fireEvent.dragLeave( body.firstElementChild!, { dataTransfer } );
		expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
		fireEvent.drop( body, { dataTransfer } );
		expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		const attachment = await screen.findByRole( 'listitem', { name: /^notes.txt,/ } );
		expect( input.closest( '[data-slot="input-group"]' ) ).toContainElement( attachment );
		expect( screen.getAllByRole( 'button', { name: 'Remove attachment' } ) ).toHaveLength( 1 );
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
		expect( screen.queryByRole( 'listitem', { name: /^notes.txt,/ } ) ).not.toBeInTheDocument();
	} );

	it( 'clears feedback on exit and cancellation and ignores non-file drags', async () => {
		await setupChat();
		const body = frame();
		fireEvent.dragOver( body, { dataTransfer: { types: [ 'text/plain' ] } } );
		expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		const dataTransfer = { types: [ 'Files' ], files: [], dropEffect: 'none' };
		fireEvent.dragEnter( body, { dataTransfer } );
		fireEvent.dragLeave( body, { dataTransfer } );
		expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		for ( const cancel of [
			() => fireEvent.dragEnd( window ),
			() => fireEvent.keyDown( window, { key: 'Escape' } ),
			() => fireEvent.blur( window ),
			() => fireEvent.drop( window, { dataTransfer } ),
		] ) {
			fireEvent.dragEnter( body, { dataTransfer } );
			expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
			act( () => {
				cancel();
			} );
			expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		}
	} );

	it( 'waits for a dragged web image before sending the draft with its attachment', async () => {
		const { connector, input } = await setupChat( { provider: 'anthropic', running: true } );
		const download = deferred< Blob >();
		connector.downloadChatImage.mockReturnValueOnce( download.promise );
		setComposerText( input, 'Describe this image' );
		const source = 'https://images.example.com/photo.png';
		const page = 'https://example.com/gallery';
		const dataTransfer = browserDrag( `<a href="${ page }"><img src="${ source }"></a>`, page );
		fireEvent.dragEnter( input, { dataTransfer } );
		expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
		expect( fireEvent.drop( input, { dataTransfer } ) ).toBe( false );
		const send = screen.getByRole( 'button', { name: 'Send message' } );
		expect( send ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText( 'Attaching file…', { selector: '[role="status"]' } )
		).toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( connector.continueSession ).not.toHaveBeenCalled();

		download.resolve( new Blob( [ 'image' ], { type: 'image/png' } ) );
		expect( await screen.findByRole( 'listitem', { name: /^photo.png,/ } ) ).toBeVisible();
		expect( send ).not.toHaveAttribute( 'aria-disabled', 'true' );
		expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		expect( connector.downloadChatImage ).toHaveBeenCalledExactlyOnceWith(
			source,
			expect.any( AbortSignal )
		);
		expect( connector.getFilePath ).not.toHaveBeenCalled();
		expect( composerText( input ) ).toBe( 'Describe this image' );
		fireEvent.click( send );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.continueSession.mock.calls[ 0 ].slice( 1, 3 ) ).toEqual( [
			'Describe this image',
			expect.objectContaining( {
				images: [ expect.objectContaining( { mimeType: 'image/png' } ) ],
			} ),
		] );
	} );

	it( 'attaches embedded image data directly and leaves ordinary links alone', async () => {
		const { connector } = await setupChat();
		const page = 'https://example.com/';
		const link = browserDrag( `<a href="${ page }">Example</a>`, page );
		expect( fireEvent.drop( frame(), { dataTransfer: link } ) ).toBe( true );
		fireEvent.drop( frame(), {
			dataTransfer: browserDrag( '', 'data:image/gif;base64,R0lGODlh' ),
		} );
		expect( await screen.findByRole( 'listitem', { name: /^image.gif,/ } ) ).toBeVisible();
		expect( connector.downloadChatImage ).not.toHaveBeenCalled();
	} );

	it( 'reports an oversized image supplied as a browser URL', async () => {
		const { connector } = await setupChat();
		connector.downloadChatImage.mockResolvedValueOnce( 'too-large' );
		fireEvent.drop( frame(), {
			dataTransfer: browserDrag( '', 'https://example.com/photo.webp?size=original' ),
		} );
		expect( await screen.findByText( 'Images must be 5 MB or smaller.' ) ).toBeVisible();
	} );
} );

describe( 'Annotation drafts during an active run', () => {
	afterEach( () =>
		removeAnnotations(
			SITE_ID,
			getSiteAnnotations( SITE_ID ).notes.map( ( note ) => note.id )
		)
	);

	function addNote() {
		const id = pickAnnotation( SITE_ID, { tag: 'h1', selector: 'h1', path: '/' } )!;
		changeAnnotation( SITE_ID, id, { comment: 'Make the heading shorter' } );
		return id;
	}

	it( 'sends a direct annotation immediately while the chat is idle', async () => {
		const { connector, input } = await setupChat( { pinnedProvider: 'wpcom' } );
		setComposerText( input, 'Keep my draft' );
		let accept!: () => void;
		const originalContinue = connector.continueSession.getMockImplementation()!;
		connector.continueSession.mockImplementationOnce( async ( ...args ) => {
			await new Promise< void >( ( resolve ) => {
				accept = resolve;
			} );
			return originalContinue( ...args );
		} );
		const id = addNote();
		act( () => requestAnnotationSend( { siteId: SITE_ID, noteIds: [ id ] } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( getSiteAnnotations( SITE_ID ).notes[ 0 ].staged ).not.toBe( true );
		expect( screen.queryByRole( 'listitem', { name: /^1 annotation,/ } ) ).not.toBeInTheDocument();
		await act( async () => accept() );
		expect( connector.continueSession.mock.calls[ 0 ][ 2 ] ).toEqual(
			expect.objectContaining( {
				visualAnnotations: expect.arrayContaining( [
					expect.objectContaining( { comment: 'Make the heading shorter' } ),
				] ),
			} )
		);
		expect( composerText( input ) ).toBe( 'Keep my draft' );
		await waitFor( () => expect( getSiteAnnotations( SITE_ID ).notes ).toHaveLength( 0 ) );
	} );

	it.each( [ true, false ] )(
		'queues direct annotations and preserves composer saves during a run (direct: %s)',
		async ( direct ) => {
			const { connector, input } = await setupChat( { pinnedProvider: 'wpcom' } );
			setComposerText( input, 'Keep my draft' );
			fireEvent.click( sendButton() );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
			const runId = ( await connector.continueSession.mock.results[ 0 ].value ).runId;
			act( () =>
				connector.emit( 'onAgentEvent', {
					sessionId: 'chat',
					runId,
					event: { type: 'run.started', timestamp: new Date().toISOString() },
				} as AgentRunEvent )
			);
			setComposerText( input, 'Keep my draft' );
			const id = addNote();
			act( () =>
				requestAnnotationSend( { siteId: SITE_ID, noteIds: direct ? [ id ] : undefined } )
			);
			if ( direct ) {
				expect( await screen.findByLabelText( 'Queued messages' ) ).toBeVisible();
				await waitFor( () => expect( getSiteAnnotations( SITE_ID ).notes ).toHaveLength( 0 ) );
			} else {
				expect( await screen.findByRole( 'listitem', { name: /^1 annotation,/ } ) ).toBeVisible();
				expect( screen.queryByLabelText( 'Queued messages' ) ).not.toBeInTheDocument();
			}
			expect( connector.continueSession ).toHaveBeenCalledOnce();
			expect( composerText( input ) ).toBe( 'Keep my draft' );
			act( () =>
				connector.emit( 'onAgentEvent', {
					sessionId: 'chat',
					runId,
					event: {
						type: 'run.exited',
						timestamp: new Date().toISOString(),
						status: 'success',
						code: 0,
					},
				} as AgentRunEvent )
			);
			if ( ! direct ) {
				await waitFor( () => expect( sendButton() ).toBeEnabled() );
				fireEvent.click( sendButton() );
			}
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
			expect( connector.continueSession.mock.calls[ 1 ][ 2 ] ).toEqual(
				expect.objectContaining( {
					visualAnnotations: expect.arrayContaining( [
						expect.objectContaining( { comment: 'Make the heading shorter' } ),
					] ),
				} )
			);
		}
	);
} );

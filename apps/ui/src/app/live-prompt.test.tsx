import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { studioAssistantQuotaSchema } from '@studio/common/lib/studio-assistant-quota';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { createGuestConnector } from '@/data/core/connectors/live';
import { PreviewStart, StartComposer, pendingPreviewChat } from '@/features/chats';
import { StartPageContext, StartSiteContext } from '@/features/cloud';
import { composerText, setComposerText } from '@/test/composer-input';
import { deferred } from '@/test/deferred';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { createTestQueryClient, renderApp, renderWithProviders } from '@/test/render';
import {
	createPromptPreview,
	openPreviewChat,
	readPreviewRequest,
	redirectLegacyNewSiteLink,
	rememberPreviewRequest,
} from './live-prompt';

const image = {
	id: '1',
	kind: 'image',
	mimeType: 'image/png',
	name: 'logo.png',
	dataBase64: 'AA==',
	size: 1,
} as const;

afterEach( () => {
	history.replaceState( null, '', '/' );
	vi.unstubAllGlobals();
	localStorage.removeItem( 'studio-live:pending-build:used' );
} );

describe( 'Live preview links', () => {
	it( 'lets the visitor edit a prompt before sending and keeps Shift+Enter for new lines', async () => {
		const send = vi.fn();
		const { connector } = renderWithProviders(
			<StartComposer initial={ { prompt: 'Build a shop' } } onSend={ send } />
		);
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		expect( composerText( input ) ).toBe( 'Build a shop' );
		expect( input ).toHaveAttribute( 'aria-placeholder', 'Work with WordPress Studio' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		expect( await screen.findByText( 'Add files' ) ).toBeVisible();
		fireEvent.keyDown( input, { key: 'Escape' } );
		const button = screen.getByRole( 'button', { name: 'Send message' } );
		setComposerText( input, '  ' );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		setComposerText( input, '  Build a bakery  ' );
		fireEvent.keyDown( input, { key: 'Enter', shiftKey: true } );
		expect( send ).not.toHaveBeenCalled();
		expect( connector.createLiveSite ).not.toHaveBeenCalled();
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( send ).toHaveBeenCalledExactlyOnceWith( { prompt: 'Build a bakery', attachments: [] } );
	} );

	it( 'opens the guest workspace without loading the account or its chats', async () => {
		const { connector, queryClient } = setupPreview();
		render(
			<StartPageContext.Provider
				value={ <StartComposer initial={ { prompt: 'A bakery' } } onSend={ vi.fn() } /> }
			>
				<App
					connector={ createGuestConnector( connector ) }
					queryClient={ queryClient }
					history={ createMemoryHistory( { initialEntries: [ '/?prompt=Build' ] } ) }
				/>
			</StartPageContext.Provider>
		);
		const brand = await screen.findByText( 'WordPress Studio' );
		expect( brand ).toBeVisible();
		expect( within( brand ).getByAltText( '' ) ).toBeVisible();
		expect( screen.queryByRole( 'complementary', { hidden: true } ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /show sidebar|hide sidebar/i } )
		).not.toBeInTheDocument();
		expect( connector.listAccountSites ).not.toHaveBeenCalled();
		expect( connector.getSessions ).not.toHaveBeenCalled();
		expect( connector.getUserPreferences ).not.toHaveBeenCalled();
	} );
	it( 'keeps edits to a hosted prompt when existing sites load into the sidebar', async () => {
		const { connector, queryClient } = setupPreview();
		const sites = await connector.listAccountSites( 'wpcom' );
		const pending = deferred< typeof sites >();
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'wpcom' ? pending.promise : []
		);
		render(
			<StartPageContext.Provider
				value={ <StartComposer initial={ { prompt: 'Build' } } onSend={ vi.fn() } /> }
			>
				<App
					connector={ connector }
					queryClient={ queryClient }
					history={ createMemoryHistory( { initialEntries: [ '/?prompt=Build' ] } ) }
				/>
			</StartPageContext.Provider>
		);
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( input, 'Build a bakery' );
		pending.resolve( sites );
		expect( await screen.findByText( 'Lather' ) ).toBeVisible();
		expect(
			composerText( screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ) )
		).toBe( 'Build a bakery' );
	} );
	it( 'retries a failed live list in place and records the retry', async () => {
		const { connector, queryClient } = setupPreview();
		const history = createMemoryHistory( { initialEntries: [ '/sites' ] } );
		connector.listAccountSites.mockRejectedValue( new Error( 'offline' ) );
		render(
			<StartSiteContext.Provider value={ vi.fn() }>
				<App connector={ connector } queryClient={ queryClient } history={ history } />
			</StartSiteContext.Provider>
		);
		const retry = await screen.findByRole( 'button', { name: 'Try again' } );
		const pending = deferred< [] >();
		connector.listAccountSites.mockReturnValue( pending.promise );
		fireEvent.click( retry );
		expect( await screen.findByRole( 'button', { name: 'Try again', busy: true } ) ).toBe( retry );
		fireEvent.click( retry );
		pending.resolve( [] );
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.NO_SITES_ACTION_CLICKED
			)
		).toEqual( [ [ TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, { action: 'try_again' } ] ] );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Try again' } ) ).not.toBeInTheDocument()
		);
		await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	} );
	it( 'reopens an existing hosted site on the home route', async () => {
		const { connector, queryClient } = setupPreview();
		const history = createMemoryHistory( { initialEntries: [ '/' ] } );
		render(
			<StartSiteContext.Provider value={ vi.fn() }>
				<App connector={ connector } queryClient={ queryClient } history={ history } />
			</StartSiteContext.Provider>
		);
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:7/new' )
		);
		const sites = await screen.findByRole( 'group', { name: 'Sites' } );
		expect( within( sites ).getByText( 'Lather' ) ).toBeVisible();
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		expect( input.closest( '[data-chat-frame]' )?.querySelector( 'canvas' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'heading', { name: 'What will you make?' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the guest layout with signed-in actions in an empty hosted workspace', async () => {
		const { connector, queryClient } = setupPreview();
		connector.listAccountSites.mockResolvedValue( [] );
		const send = vi.fn();
		render(
			<StartSiteContext.Provider value={ send }>
				<App
					connector={ connector }
					queryClient={ queryClient }
					history={ createMemoryHistory( { initialEntries: [ '/' ] } ) }
				/>
			</StartSiteContext.Provider>
		);
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		expect( composerText( input ) ).toBe( '' );
		expect( screen.getByText( 'WordPress Studio' ) ).toBeVisible();
		expect( screen.getByRole( 'heading', { name: 'What will you make?' } ) ).toBeVisible();
		expect( screen.queryByRole( 'complementary', { hidden: true } ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /show sidebar|hide sidebar/i } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		setComposerText( input, 'A store' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( send ).toHaveBeenCalledExactlyOnceWith( { prompt: 'A store', attachments: [] } );
	} );

	it( 'keeps the same composer and shows the submitted turn before sign-in', async () => {
		const send = vi.fn();
		renderWithProviders( <StartComposer initial={ { prompt: 'Build a shop' } } onSend={ send } /> );
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		const frame = input.closest( '[data-chat-frame]' );
		expect( frame ).toHaveAttribute( 'data-centered' );
		expect( frame?.querySelector( 'canvas' ) ).toBeNull();
		const link = screen.getByRole( 'link', { name: 'Powered by WordPress.com' } );
		expect( link ).toHaveAttribute( 'href', 'https://wordpress.com/' );
		expect( link ).toHaveAttribute( 'target', '_blank' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( await screen.findByText( 'Working' ) ).toBeVisible();
		expect( link ).not.toBeInTheDocument();
		expect( frame ).not.toHaveAttribute( 'data-centered' );
		expect( frame ).toContainElement( input );
		expect( composerText( input ) ).toBe( '' );
		expect( screen.getByText( 'Build a shop' ).closest( '[data-chat-transcript]' ) ).not.toBeNull();
		expect( send ).toHaveBeenCalledOnce();
	} );

	it( 'retries login with the edited prompt and its attachments', async () => {
		const send = vi.fn();
		renderWithProviders(
			<StartComposer
				initial={ { prompt: 'Build a shop', attachments: [ image ], model: 'strong' } }
				notice={ { message: 'We couldn’t log you in to WordPress.com.', retrySignIn: true } }
				onSend={ send }
			/>
		);
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( input, 'Build a bakery' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect( send ).toHaveBeenCalledExactlyOnceWith( {
			prompt: 'Build a bakery',
			attachments: [ image ],
			model: 'strong',
		} );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		expect( await screen.findByText( 'Working' ) ).toBeVisible();
	} );

	it( 'only logs in if the visitor cleared the restored prompt', async () => {
		const send = vi.fn();
		const { connector } = renderWithProviders(
			<StartComposer
				initial={ { prompt: 'Build a shop' } }
				notice={ { message: 'We couldn’t log you in to WordPress.com.', retrySignIn: true } }
				onSend={ send }
			/>
		);
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( input, '' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect( connector.authenticate ).toHaveBeenCalledOnce();
		expect( send ).not.toHaveBeenCalled();
	} );

	it( 'restores the working turn after sign-in without resubmitting the draft', async () => {
		const send = vi.fn();
		renderWithProviders(
			<StartComposer
				initial={ { prompt: 'Use my logo', attachments: [ image ] } }
				resuming
				onSend={ send }
			/>
		);
		expect( await screen.findByText( 'Working' ) ).toBeVisible();
		expect( screen.getByText( 'Use my logo' ) ).toBeVisible();
		expect( screen.getByAltText( 'logo.png' ) ).toBeVisible();
		expect( screen.queryByRole( 'heading' ) ).not.toBeInTheDocument();
		expect( send ).not.toHaveBeenCalled();
	} );

	it( 'leaves a plain visit to workspace restoration', async () => {
		history.replaceState( null, '', '/' );
		expect( await readPreviewRequest() ).toBeUndefined();
	} );

	it.each( [ '/new', '/new/' ] )(
		'redirects %s and keeps the prompt for review',
		async ( path ) => {
			const search = '?prompt=Activate%20Lather%20%26%20Co&source=themes';
			history.replaceState( { key: 'original' }, '', path + search + '#draft' );
			redirectLegacyNewSiteLink();
			expect( location.pathname ).toBe( '/' );
			expect( location.search ).toBe( search );
			expect( location.hash ).toBe( '#draft' );
			expect( history.state ).toEqual( { key: 'original' } );
			expect( await readPreviewRequest() ).toEqual( {
				prompt: 'Activate Lather & Co',
				approval: 'required',
			} );
		}
	);

	it( 'leaves a new chat on an existing site alone', async () => {
		history.replaceState( null, '', '/sites/wpcom:7/new?prompt=Build' );
		redirectLegacyNewSiteLink();
		expect( location.pathname ).toBe( '/sites/wpcom:7/new' );
		expect( await readPreviewRequest() ).toBeUndefined();
	} );

	it.each( [
		'?prompt=',
		'?prompt=+',
		'?prompt=x&prompt=y',
		'?prompt=%00',
		'?prompt=' + 'x'.repeat( 4001 ),
	] )( 'rejects invalid prompt %#', async ( search ) => {
		history.replaceState( null, '', '/' + search );
		await expect( readPreviewRequest() ).rejects.toThrow();
	} );

	it( 'requires review for pasted links and resumes once after sign-in', async () => {
		vi.stubGlobal( 'navigator', {
			locks: { request: ( _key: string, take: () => boolean ) => take() },
		} );
		history.replaceState( null, '', '/?prompt=Build+A%26B' );
		const request = await readPreviewRequest();
		expect( request ).toEqual( { prompt: 'Build A&B', approval: 'required' } );
		const returnTo = rememberPreviewRequest( {
			...request!,
			prompt: 'Edited A&B',
			attachments: [ image ],
		} );
		expect( location.search ).toBe( '?prompt=Build+A%26B' );
		expect( returnTo ).toMatch( /^\/\?resume=[a-f0-9-]+$/ );
		history.replaceState( null, '', returnTo );
		const copy = sessionStorage.getItem( 'studio-live:pending-build' )!;
		expect( await readPreviewRequest() ).toMatchObject( {
			prompt: 'Edited A&B',
			attachments: [ image ],
			approval: 'resumed',
		} );
		await expect( readPreviewRequest() ).rejects.toThrow( /already used/ );
		// A tab duplicated during login has its own copy of this request.
		sessionStorage.setItem( 'studio-live:pending-build', copy );
		await expect( readPreviewRequest() ).rejects.toThrow( /already used/ );
	} );

	it.each( [
		[ 'access_denied', 'canceled' ],
		[ 'server_error', 'failed' ],
	] )( 'restores the draft without authorizing a send on %s', async ( error, result ) => {
		vi.stubGlobal( 'navigator', {
			locks: { request: ( _key: string, take: () => boolean ) => take() },
		} );
		const url = rememberPreviewRequest( { prompt: 'Build', approval: 'required' } );
		history.replaceState( null, '', url + '&error=' + error );
		expect( await readPreviewRequest() ).toMatchObject( {
			prompt: 'Build',
			approval: 'required',
			signInError: result,
		} );
		await expect( readPreviewRequest() ).rejects.toThrow( /already used/ );
	} );

	it( 'restores edits and attachments without sending when going Back during login', async () => {
		history.replaceState( { key: 'original' }, '', '/?prompt=Original' );
		rememberPreviewRequest( { prompt: 'Edited', attachments: [ image ], approval: 'required' } );
		expect( history.state.key ).toBe( 'original' );
		expect( await readPreviewRequest() ).toMatchObject( {
			prompt: 'Edited',
			attachments: [ image ],
			approval: 'required',
			signInError: 'canceled',
		} );
	} );

	it( 'requires confirmation after sign-in without cross-tab locks', async () => {
		vi.stubGlobal( 'navigator', {} );
		history.replaceState(
			null,
			'',
			rememberPreviewRequest( { prompt: 'Build', approval: 'required' } )
		);
		expect( await readPreviewRequest() ).toMatchObject( { approval: 'required' } );
	} );

	it( 'expires a sign-in request instead of starting it later', async () => {
		history.replaceState(
			null,
			'',
			rememberPreviewRequest( { prompt: 'Build', approval: 'required' } )
		);
		const now = vi.spyOn( Date, 'now' ).mockReturnValue( Date.now() + 16 * 60 * 1000 );
		try {
			await expect( readPreviewRequest() ).rejects.toThrow();
		} finally {
			now.mockRestore();
		}
	} );

	it( 'accepts a name from the matching WordPress.com opener and still waits for Send', async () => {
		history.replaceState( null, '', '/?prompt=Build' );
		const source = window;
		vi.stubGlobal( 'opener', source );
		const result = readPreviewRequest();
		const send = ( origin: string, prompt: string, name: string, from: Window | null = source ) =>
			window.dispatchEvent(
				new MessageEvent( 'message', {
					source: from,
					origin,
					data: { type: 'wp-studio:build', prompt, name },
				} )
			);
		send( 'https://example.com', 'Build', 'Wrong origin' );
		send( 'https://wordpress.com', 'Other', 'Wrong prompt' );
		send( 'https://wordpress.com', 'Build', 'Wrong tab', null );
		send( 'https://wordpress.com', 'Build', 'Lather' );
		expect( await result ).toEqual( {
			name: 'Lather',
			prompt: 'Build',
			approval: 'required',
		} );
	} );

	function setupPreview() {
		const connector = createFakeConnector(
			{ user: TEST_USER },
			{
				capabilities: { localMachine: false },
				createLiveSite: async () => 'wpcom:7',
				listAccountSites: async ( provider ) =>
					provider === 'wpcom'
						? [
								{
									id: 7,
									localSiteId: '',
									isStaging: false,
									isPressable: false,
									lastPullTimestamp: null,
									lastPushTimestamp: null,
									hostingFeatures: true,
									name: 'Lather',
									url: 'https://example.test',
									syncSupport: 'syncable',
									preview: { expired: false },
								},
						  ]
						: [],
			}
		);
		return { connector, queryClient: createTestQueryClient() };
	}

	it.each( [ 'createSession', 'continueSession' ] as const )(
		'keeps the preview prompt queued for retry if %s fails',
		async ( operation ) => {
			const { connector, queryClient } = setupPreview();
			connector[ operation ].mockRejectedValueOnce( new Error( 'Chat unavailable' ) );
			const siteId = await createPromptPreview( connector, {
				prompt: 'Build a bakery',
				approval: 'required',
			} );
			await openPreviewChat( connector, queryClient, siteId, { prompt: 'Build a bakery' } );
			const view = renderApp( { connector, queryClient, path: location.pathname } );
			const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
			expect( within( queue ).getByText( 'Build a bakery' ) ).toBeVisible();
			expect( connector.createSession ).toHaveBeenCalledOnce();
			expect( connector.continueSession ).toHaveBeenCalledTimes(
				operation === 'createSession' ? 0 : 1
			);

			const composer = () => screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
			setComposerText( composer(), 'Add a menu' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Retry queue' } ) );
			await waitFor( () => expect( view.history.location.pathname ).toMatch( /^\/sessions\// ) );
			expect( connector.continueSession.mock.calls.at( -1 )?.[ 1 ] ).toBe( 'Build a bakery' );
			expect( connector.createLiveSite ).toHaveBeenCalledOnce();
			await waitFor( () => expect( composerText( composer() ) ).toBe( 'Add a menu' ) );
		}
	);

	it( 'keeps images in the draft when the model available after sign-in only accepts text', async () => {
		const { connector, queryClient } = setupPreview();
		await openPreviewChat( connector, queryClient, 'wpcom:7', {
			prompt: 'Use this logo',
			attachments: [ image ],
		} );
		renderApp( { connector, queryClient, path: location.pathname } );
		expect( await screen.findByRole( 'button', { name: 'Preview logo.png' } ) ).toBeVisible();
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'creates one preview and sends the prompt using the selected model', async () => {
		const { connector, queryClient } = setupPreview();
		connector.getStudioAssistantQuota.mockResolvedValue(
			studioAssistantQuotaSchema.parse( {
				cost_cap: 1000,
				cost_usage: 0,
				purchased_remaining: 500,
				has_payment_method: true,
			} )
		);
		const siteId = await createPromptPreview( connector, {
			name: 'Lather',
			prompt: 'Build a store',
			approval: 'required',
		} );
		expect( connector.createLiveSite ).toHaveBeenCalledExactlyOnceWith( 'Lather' );
		expect( connector.createSite ).not.toHaveBeenCalled();
		await openPreviewChat( connector, queryClient, siteId, {
			prompt: 'Build a store',
			model: 'strong',
			attachments: [ image ],
		} );
		const view = renderApp( { connector, queryClient, path: location.pathname } );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce(), {
			timeout: 4000,
		} );
		expect( connector.createSession ).toHaveBeenCalledWith(
			undefined,
			expect.objectContaining( { id: 'wpcom:7' } )
		);
		expect( connector.setSessionProvider ).toHaveBeenCalledWith(
			expect.any( String ),
			'wpcom',
			'strong'
		);
		expect( connector.continueSession.mock.calls[ 0 ][ 1 ] ).toBe( 'Build a store' );
		expect( connector.continueSession.mock.calls[ 0 ][ 2 ] ).toMatchObject( {
			images: [ { name: 'logo.png' } ],
		} );
		await waitFor( () => expect( view.history.location.pathname ).toMatch( /^\/sessions\// ) );
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
		expect( connector.continueSession ).toHaveBeenCalledOnce();
	} );

	it( 'retries a missing preview without creating another site or queuing an early send', async () => {
		const { connector, queryClient } = setupPreview();
		const siteId = await createPromptPreview( connector, {
			prompt: 'Build',
			approval: 'required',
		} );
		connector.listAccountSites.mockResolvedValueOnce( [] );
		expect( await openPreviewChat( connector, queryClient, siteId, { prompt: 'Build' } ) ).toBe(
			false
		);
		expect( pendingPreviewChat.getSnapshot() ).toBeNull();
		expect( location.pathname ).toBe( '/' );
		expect( await openPreviewChat( connector, queryClient, siteId, { prompt: 'Build' } ) ).toBe(
			true
		);
		expect( connector.createLiveSite ).toHaveBeenCalledOnce();
		renderApp( { connector, queryClient, path: location.pathname } );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	} );

	it( 'restores a refused draft alongside existing sites and waits for a new send', async () => {
		const { connector, queryClient } = setupPreview();
		const send = vi.fn();
		render(
			<StartPageContext.Provider
				value={
					<StartComposer
						initial={ { prompt: 'Build a bakery' } }
						notice={ { message: 'Another site is being created.' } }
						onSend={ send }
					/>
				}
			>
				<App
					connector={ connector }
					queryClient={ queryClient }
					history={ createMemoryHistory( { initialEntries: [ '/sites' ] } ) }
				/>
			</StartPageContext.Provider>
		);
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'Another site is being created.'
		);
		expect( screen.getByRole( 'heading', { name: 'What will you make?' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Try again' } ) ).not.toBeInTheDocument();
		expect( await screen.findByText( 'Lather' ) ).toBeVisible();
		const input = screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
		expect( composerText( input ) ).toBe( 'Build a bakery' );
		expect( send ).not.toHaveBeenCalled();
		setComposerText( input, 'Build a shop' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( send ).toHaveBeenCalledExactlyOnceWith( { prompt: 'Build a shop', attachments: [] } );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the prompt visible while waiting for a created site to appear', () => {
		const run = vi.fn();
		render(
			<PreviewStart
				prompt="Build a bakery"
				error="Your preview hasn’t appeared yet."
				retry={ { label: 'Check again', run } }
			/>
		);
		expect( screen.getByText( 'Build a bakery' ) ).toBeVisible();
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Your preview hasn’t appeared yet.' );
		expect( screen.queryByRole( 'status' ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Check again' } ) );
		expect( run ).toHaveBeenCalledOnce();
	} );

	it( 'offers a way home for expired links without a prompt or a retry', () => {
		render( <PreviewStart error="This request expired." /> );
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'This request expired.' );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'link' ) ).toHaveAttribute( 'href', '/' );
	} );

	it( 'keeps the instructions visible without offering to duplicate an unconfirmed creation', () => {
		render( <PreviewStart error="Connection lost" prompt="Build a bakery" /> );
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Connection lost' );
		expect( screen.getByText( 'Build a bakery' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'link', { name: 'Open WordPress Studio' } ) ).toHaveAttribute(
			'href',
			'/'
		);
	} );

	it( 'stays on the composer route while retrying a refused preview', async () => {
		const connector = createFakeConnector();
		history.replaceState( null, '', '/sites' );
		await createPromptPreview( connector, { prompt: 'Build', approval: 'required' } );
		expect( location.pathname ).toBe( '/sites' );
	} );

	it( 'does not replay a failed creation on refresh', async () => {
		const connector = createFakeConnector();
		connector.createLiveSite.mockRejectedValueOnce( new Error( 'Preview limit' ) );
		history.replaceState( null, '', '/?prompt=Build' );
		await expect(
			createPromptPreview( connector, {
				prompt: 'Build',
				approval: 'required',
			} )
		).rejects.toThrow( 'Preview limit' );
		expect( await readPreviewRequest() ).toBeUndefined();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );
} );

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewStart, pendingPreviewChat } from '@/features/chats';
import { PromptPage } from '@/features/cloud';
import { composerText } from '@/test/composer-input';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { createTestQueryClient, renderApp } from '@/test/render';
import {
	createPromptPreview,
	openPreviewChat,
	readPreviewRequest,
	rememberPreviewRequest,
} from './live-prompt';

afterEach( () => {
	history.replaceState( null, '', '/' );
	vi.unstubAllGlobals();
	localStorage.removeItem( 'studio-live:pending-build:used' );
} );

describe( 'Live preview links', () => {
	it( 'keeps the first message in the chat while the preview starts', () => {
		const { rerender } = render( <PreviewStart prompt="Build a store" status="Connecting" /> );
		const message = screen.getByText( 'Build a store' );
		expect( message.closest( '[data-chat-frame]' ) ).not.toBeNull();
		rerender( <PreviewStart prompt="Build a store" status="Creating your private preview site" /> );
		expect( screen.getByText( 'Build a store' ) ).toBe( message );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Creating your private preview site'
		);
	} );

	it.each( [
		'',
		'?prompt=+',
		'?prompt=x&prompt=y',
		'?prompt=%00',
		'?prompt=' + 'x'.repeat( 4001 ),
	] )( 'rejects invalid prompt %#', async ( search ) => {
		history.replaceState( null, '', '/new' + search );
		await expect( readPreviewRequest() ).rejects.toThrow();
	} );

	it( 'requires review for pasted links and resumes once after sign-in', async () => {
		vi.stubGlobal( 'navigator', {
			locks: { request: ( _key: string, take: () => boolean ) => take() },
		} );
		history.replaceState( null, '', '/new?prompt=Build+A%26B' );
		const request = await readPreviewRequest();
		expect( request ).toEqual( { prompt: 'Build A&B', approval: 'required' } );
		rememberPreviewRequest( request! );
		expect( location.search ).not.toContain( 'prompt' );
		const copy = sessionStorage.getItem( 'studio-live:pending-build' )!;
		expect( await readPreviewRequest() ).toMatchObject( {
			prompt: 'Build A&B',
			approval: 'resumed',
		} );
		await expect( readPreviewRequest() ).rejects.toThrow( /already used/ );
		// A tab duplicated during login has its own copy of this request.
		sessionStorage.setItem( 'studio-live:pending-build', copy );
		await expect( readPreviewRequest() ).rejects.toThrow( /already used/ );
	} );

	it( 'requires confirmation after sign-in without cross-tab locks', async () => {
		vi.stubGlobal( 'navigator', {} );
		rememberPreviewRequest( { prompt: 'Build', approval: 'required' } );
		expect( await readPreviewRequest() ).toMatchObject( { approval: 'required' } );
	} );

	it( 'expires a sign-in request instead of starting it later', async () => {
		rememberPreviewRequest( { prompt: 'Build', approval: 'required' } );
		const now = vi.spyOn( Date, 'now' ).mockReturnValue( Date.now() + 16 * 60 * 1000 );
		try {
			await expect( readPreviewRequest() ).rejects.toThrow();
		} finally {
			now.mockRestore();
		}
	} );

	it( 'only accepts the matching prompt from the opening WordPress.com window', async () => {
		history.replaceState( null, '', '/new?prompt=Build' );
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
			approval: 'wordpress.com',
		} );
	} );

	function setupPreview() {
		const connector = createFakeConnector(
			{ user: TEST_USER },
			{
				capabilities: { localMachine: false, remoteChats: true },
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
		'restores the prompt to the composer if %s fails',
		async ( operation ) => {
			const { connector, queryClient } = setupPreview();
			connector[ operation ].mockRejectedValueOnce( new Error( 'Chat unavailable' ) );
			const siteId = await createPromptPreview( connector, {
				prompt: 'Build a bakery',
				approval: 'wordpress.com',
			} );
			await openPreviewChat( connector, queryClient, siteId, 'Build a bakery' );
			renderApp( { connector, queryClient, path: location.pathname } );
			const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
			await waitFor( () => expect( composerText( input ) ).toBe( 'Build a bakery' ) );
			expect( connector.createSession ).toHaveBeenCalledOnce();
			expect( connector.continueSession ).toHaveBeenCalledTimes(
				operation === 'createSession' ? 0 : 1
			);
		}
	);

	it( 'creates one preview and sends the prompt as its first message', async () => {
		const { connector, queryClient } = setupPreview();
		const siteId = await createPromptPreview( connector, {
			name: 'Lather',
			prompt: 'Build a store',
			approval: 'wordpress.com',
		} );
		expect( connector.createLiveSite ).toHaveBeenCalledExactlyOnceWith( 'Lather' );
		expect( connector.createSite ).not.toHaveBeenCalled();
		await openPreviewChat( connector, queryClient, siteId, 'Build a store' );
		const view = renderApp( { connector, queryClient, path: location.pathname } );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce(), {
			timeout: 4000,
		} );
		expect( connector.createSession ).toHaveBeenCalledWith(
			undefined,
			expect.objectContaining( { id: 'wpcom:7' } )
		);
		expect( connector.continueSession.mock.calls[ 0 ][ 1 ] ).toBe( 'Build a store' );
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
		expect( await openPreviewChat( connector, queryClient, siteId, 'Build' ) ).toBe( false );
		expect( pendingPreviewChat.getSnapshot() ).toBeNull();
		expect( location.pathname ).toBe( '/' );
		expect( await openPreviewChat( connector, queryClient, siteId, 'Build' ) ).toBe( true );
		expect( connector.createLiveSite ).toHaveBeenCalledOnce();
		renderApp( { connector, queryClient, path: location.pathname } );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	} );

	it( 'keeps the instructions visible without offering to duplicate an unconfirmed creation', () => {
		render( <PromptPage error="Connection lost" prompt="Build a bakery" /> );
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Connection lost' );
		expect( screen.getByText( 'Build a bakery' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'link', { name: 'Open WordPress Studio' } ) ).toHaveAttribute(
			'href',
			'/'
		);
	} );

	it( 'does not replay a failed creation on refresh', async () => {
		const connector = createFakeConnector();
		connector.createLiveSite.mockRejectedValueOnce( new Error( 'Preview limit' ) );
		history.replaceState( null, '', '/new?prompt=Build' );
		await expect(
			createPromptPreview( connector, {
				prompt: 'Build',
				approval: 'wordpress.com',
			} )
		).rejects.toThrow( 'Preview limit' );
		expect( await readPreviewRequest() ).toBeUndefined();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );
} );

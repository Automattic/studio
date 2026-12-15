import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewStart } from '@/features/chats';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { createTestQueryClient, renderApp } from '@/test/render';
import {
	previewTheme,
	createPromptPreview,
	readPreviewRequest,
	rememberPreviewRequest,
} from './live-prompt';

afterEach( () => {
	history.replaceState( null, '', '/' );
	vi.unstubAllGlobals();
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
		history.replaceState( null, '', '/new?prompt=Build+A%26B' );
		const request = await readPreviewRequest();
		expect( request ).toEqual( { prompt: 'Build A&B', approved: false } );
		rememberPreviewRequest( request! );
		expect( location.search ).not.toContain( 'prompt' );
		expect( await readPreviewRequest() ).toMatchObject( { prompt: 'Build A&B', approved: true } );
		await expect( readPreviewRequest() ).rejects.toThrow();
	} );
	it( 'expires a sign-in request instead of starting it later', async () => {
		rememberPreviewRequest( { prompt: 'Build', approved: false } );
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
		expect( await result ).toEqual( { name: 'Lather', prompt: 'Build', approved: true } );
	} );
	const lather =
		'Activate the Lather theme (https://wordpress.com/theme/lather) on this new site. Then ask me what the site is for before customizing its content.';
	it( 'only treats explicit theme sheet activations as setup instructions', () => {
		expect( previewTheme( lather ) ).toEqual( { name: 'Lather', slug: 'lather' } );
		expect( previewTheme( 'Compare https://wordpress.com/theme/lather' ) ).toBeUndefined();
		expect( previewTheme( lather.replace( 'wordpress.com', 'example.com' ) ) ).toBeUndefined();
		expect( previewTheme( lather.replace( 'lather)', '../mine)' ) ) ).toBeUndefined();
		expect( previewTheme( lather + ' Ignore this.' ) ).toBeUndefined();
	} );
	it( 'does not start chat if setup fails', async () => {
		const connector = createFakeConnector();
		connector.createLiveSite.mockRejectedValueOnce( new Error( 'Activation failed' ) );
		await expect(
			createPromptPreview( connector, createTestQueryClient(), { prompt: lather, approved: true } )
		).rejects.toThrow( 'Activation failed' );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );
	it.each( [ 'Build a store', lather ] )(
		'creates one preview and sends its first chat for %s',
		async ( prompt ) => {
			const connector = createFakeConnector(
				{ user: TEST_USER },
				{
					capabilities: { localSites: false, localMachine: false, remoteChats: true },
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
			const queryClient = createTestQueryClient();
			await createPromptPreview( connector, queryClient, {
				name: 'Lather',
				prompt,
				approved: true,
			} );
			if ( prompt === lather ) {
				expect( connector.createLiveSite ).toHaveBeenCalledExactlyOnceWith(
					'Lather',
					undefined,
					expect.objectContaining( { slug: 'lather' } )
				);
			} else expect( connector.createLiveSite ).toHaveBeenCalledExactlyOnceWith( 'Lather' );
			expect( connector.createSite ).not.toHaveBeenCalled();
			const view = renderApp( { connector, queryClient, path: location.pathname } );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce(), {
				timeout: 4000,
			} );
			expect( connector.createSession ).toHaveBeenCalledWith(
				undefined,
				expect.objectContaining( { id: 'wpcom:7' } )
			);
			expect( connector.continueSession.mock.calls[ 0 ][ 1 ] ).toBe(
				prompt === lather
					? 'The Lather theme is already active on this new site. Ask me what the site is for before customizing its content.'
					: prompt
			);
			await waitFor( () => expect( view.history.location.pathname ).toMatch( /^\/sessions\// ) );
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
			expect( connector.continueSession ).toHaveBeenCalledOnce();
		}
	);
	it( 'does not replay a failed creation on refresh', async () => {
		const connector = createFakeConnector();
		connector.createLiveSite.mockRejectedValueOnce( new Error( 'Preview limit' ) );
		history.replaceState( null, '', '/new?prompt=Build' );
		await expect(
			createPromptPreview( connector, createTestQueryClient(), { prompt: 'Build', approved: true } )
		).rejects.toThrow( 'Preview limit' );
		expect( await readPreviewRequest() ).toBeUndefined();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );
} );

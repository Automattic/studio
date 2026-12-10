import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { addLiveSite } from '@/data/live-sites';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

describe( 'a live site', () => {
	it( 'continues one site agent session, keeps each reply in place and reloads the preview', async () => {
		addLiveSite( { blogId: 123, url: 'https://bakery.example', name: 'Corner Bakery' } );
		const connector = createFakeConnector();
		let finishTurn = () => {};
		connector.streamSiteAgentTurn = vi.fn( async function* ( { text } ) {
			yield { type: 'text', text: `Done: ${ text }` } as const;
			await new Promise< void >( ( resolve ) => ( finishTurn = resolve ) );
			yield { type: 'completed', text: `Done: ${ text }` } as const;
		} );
		const { user } = renderApp( { connector, path: '/live-sites/123' } );

		const before = await screen.findByTitle( 'Corner Bakery' );
		expect( before ).toHaveAttribute( 'src', 'https://bakery.example' );

		const composer = screen.getByRole( 'textbox', { name: 'Message the site’s agent' } );
		await user.type( composer, 'Change the tagline{Enter}' );
		const reply = await screen.findByText( 'Done: Change the tagline' );
		// The reply stays the same element when the turn ends and it's stored.
		finishTurn();
		await waitFor( () => expect( screen.queryByRole( 'status' ) ).not.toBeInTheDocument() );
		expect( screen.getByText( 'Done: Change the tagline' ) ).toBe( reply );
		await waitFor( () => expect( screen.getByTitle( 'Corner Bakery' ) ).not.toBe( before ) );

		await user.type( composer, 'Now the footer{Enter}' );
		expect( await screen.findByText( 'Done: Now the footer' ) ).toBeVisible();
		finishTurn();

		const calls = vi.mocked( connector.streamSiteAgentTurn! ).mock.calls;
		expect( calls.map( ( [ request ] ) => request.blogId ) ).toEqual( [ 123, 123 ] );
		expect( calls[ 1 ][ 0 ].sessionId ).toBe( calls[ 0 ][ 0 ].sessionId );
	} );

	it( 'sends attached images and keeps only their count in the stored history', async () => {
		addLiveSite( { blogId: 124, url: 'https://florist.example', name: 'Corner Florist' } );
		const connector = createFakeConnector();
		const { user } = renderApp( { connector, path: '/live-sites/124' } );

		const image = new File( [ 'png-bytes' ], 'shot.png', { type: 'image/png' } );
		await user.upload( await screen.findByLabelText( 'Upload images' ), image );
		expect( await screen.findByRole( 'list', { name: 'Attachments' } ) ).toBeVisible();

		await user.click( screen.getByRole( 'button', { name: 'Send' } ) );
		expect( await screen.findByRole( 'img', { name: 'Attached image' } ) ).toBeVisible();

		const [ [ request ] ] = vi.mocked( connector.streamSiteAgentTurn! ).mock.calls;
		expect( request.text ).toBe( '' );
		expect( request.images ).toEqual( [
			expect.objectContaining( {
				name: 'shot.png',
				mimeType: 'image/png',
				dataBase64: btoa( 'png-bytes' ),
			} ),
		] );
		const stored = window.localStorage.getItem( 'studio-live-sites' ) ?? '';
		expect( stored ).toContain( '"imageCount":1' );
		expect( stored ).not.toContain( btoa( 'png-bytes' ) );
	} );
} );

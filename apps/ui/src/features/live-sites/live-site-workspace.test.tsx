import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { addLiveSite, setLiveSitesEnabled } from '@/data/live-sites';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

describe( 'a live site', () => {
	it( 'continues one site agent session and reloads the preview after each reply', async () => {
		setLiveSitesEnabled( true );
		addLiveSite( { blogId: 123, url: 'https://bakery.example', name: 'Corner Bakery' } );
		const connector = createFakeConnector();
		const { user } = renderApp( { connector, path: '/live-sites/123' } );

		const before = await screen.findByTitle( 'Corner Bakery' );
		expect( before ).toHaveAttribute( 'src', 'https://bakery.example' );

		const composer = screen.getByRole( 'textbox', { name: 'Message the site’s agent' } );
		await user.type( composer, 'Change the tagline{Enter}' );
		expect( await screen.findByText( 'Done: Change the tagline' ) ).toBeVisible();
		await waitFor( () => expect( screen.getByTitle( 'Corner Bakery' ) ).not.toBe( before ) );

		await user.type( composer, 'Now the footer{Enter}' );
		expect( await screen.findByText( 'Done: Now the footer' ) ).toBeVisible();

		const calls = vi.mocked( connector.streamSiteAgentTurn! ).mock.calls;
		expect( calls.map( ( [ request ] ) => request.blogId ) ).toEqual( [ 123, 123 ] );
		expect( calls[ 1 ][ 0 ].sessionId ).toBe( calls[ 0 ][ 0 ].sessionId );
	} );
} );

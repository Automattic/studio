import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearComposerDrafts } from '@/features/composer';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { sitePathForUrl } from './chat-link';
import type { SessionEntry } from '@/data/core';

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
} );

function setup( {
	running = true,
	otherRunning = true,
	text,
}: {
	running?: boolean;
	otherRunning?: boolean;
	text: string;
} ) {
	const connector = createFakeConnector( {
		sites: [
			makeSite( { id: 'one', name: 'First', running, port: 8881 } ),
			makeSite( { id: 'two', name: 'Second', running: otherRunning, port: 8882 } ),
		],
		sessions: [
			{
				summary: makeSession( { id: 'chat', ownerSiteId: 'one' } ),
				entries: [
					{
						id: 'prompt',
						type: 'custom',
						customType: 'studio.user_prompt',
						data: { text: 'Where is the about page?', source: 'prompt' },
					} as SessionEntry,
					{
						id: 'reply',
						type: 'message',
						message: { role: 'assistant', content: [ { type: 'text', text } ] },
					} as SessionEntry,
				],
			},
		],
	} );
	return renderApp( { connector, path: '/sessions/chat' } );
}

describe( 'ChatLink', () => {
	it( 'opens a link to the previewed site in a new preview tab', async () => {
		const { connector } = setup( {
			text: 'See [the about page](http://localhost:8881/about/?ref=chat).',
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		const tabCount = ( await screen.findAllByRole( 'tab' ) ).length;
		fireEvent.click( await screen.findByRole( 'link', { name: 'the about page' } ) );
		await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( tabCount + 1 ) );
		expect( screen.getAllByRole( 'tab' ).at( -1 ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( "opens a link to another site in that site's preview", async () => {
		const { connector, history } = setup( {
			text: 'See [the shop](http://localhost:8882/shop/).',
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		fireEvent.click( await screen.findByRole( 'link', { name: 'the shop' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two' ) );
		expect( connector.startSite ).not.toHaveBeenCalled();
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'starts a stopped site before opening its link in the preview', async () => {
		const { connector, history } = setup( {
			otherRunning: false,
			text: 'See [the shop](http://localhost:8882/shop/).',
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		fireEvent.click( await screen.findByRole( 'link', { name: 'the shop' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'two' ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two' ) );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'opens other links in the system browser', async () => {
		const { connector } = setup( { text: '[Docs](https://wordpress.org/documentation/)' } );
		fireEvent.click( await screen.findByRole( 'link', { name: 'Docs' } ) );
		await waitFor( () =>
			expect( connector.openExternalUrl ).toHaveBeenCalledWith(
				'https://wordpress.org/documentation/'
			)
		);
	} );

	it( 'opens site links in the system browser while the preview is closed', async () => {
		const { connector } = setup( {
			running: false,
			text: '[About](http://localhost:8881/about/)',
		} );
		fireEvent.click( await screen.findByRole( 'link', { name: 'About' } ) );
		await waitFor( () =>
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'http://localhost:8881/about/' )
		);
	} );

	it( 'opens site links in the system browser on a modifier click', async () => {
		const { connector } = setup( { text: '[About](http://localhost:8881/about/)' } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		fireEvent.click( await screen.findByRole( 'link', { name: 'About' } ), { metaKey: true } );
		await waitFor( () =>
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'http://localhost:8881/about/' )
		);
	} );
} );

describe( 'sitePathForUrl', () => {
	const site = makeSite( { port: 8881 } );

	it( 'returns the path of a link on the site', () => {
		expect( sitePathForUrl( site, 'http://localhost:8881/blog/?p=2#top' ) ).toBe(
			'/blog/?p=2#top'
		);
	} );

	it( 'matches the custom domain', () => {
		const custom = makeSite( { port: 8881, customDomain: 'my.test', enableHttps: true } );
		expect( sitePathForUrl( custom, 'https://my.test/shop/' ) ).toBe( '/shop/' );
		expect( sitePathForUrl( custom, 'http://localhost:8881/shop/' ) ).toBe( '/shop/' );
	} );

	it( 'ignores other origins and invalid URLs', () => {
		expect( sitePathForUrl( site, 'http://localhost:8882/' ) ).toBeNull();
		expect( sitePathForUrl( site, 'https://example.com/' ) ).toBeNull();
		expect( sitePathForUrl( site, 'not a url' ) ).toBeNull();
	} );
} );

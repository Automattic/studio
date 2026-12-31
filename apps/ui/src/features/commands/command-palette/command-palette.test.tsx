import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts, resetAppMessagesForTests } from '@/data/app-messages';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import {
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
	type FakeConnector,
	type FakeConnectorState,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { AiSessionSummary, SiteDetails } from '@/data/core';
import { assistantTextEntry, promptEntry } from '@/test/session-entries';

const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
const testSite = makeSite( { id: 'one', name: 'Test site' } );

async function renderPalette( {
	connector = createFakeConnector( { sites: [ testSite ] } ),
	path = '/sites/one',
}: { connector?: FakeConnector; path?: string } = {} ) {
	const view = renderApp( { connector, path } );
	await waitFor( () => expect( view.history.location.pathname ).toBe( path ) );
	await screen.findByRole( 'group', { name: 'Sites' } );
	return view;
}

function pressK( target: Document | Element = document ) {
	fireEvent.keyDown( target, { code: 'KeyK', key: 'k', metaKey: isApple, ctrlKey: ! isApple } );
}
const input = () => screen.getByRole( 'combobox', { name: 'Search commands' } );
const search = ( query: string ) => fireEvent.change( input(), { target: { value: query } } );
const option = ( name: string | RegExp ) => screen.getByRole( 'option', { name } );
const paletteClosed = () =>
	waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Command palette' } ) ).not.toBeInTheDocument()
	);

async function openPalette() {
	pressK();
	return screen.findByRole( 'combobox', { name: 'Search commands' } );
}

const revealed = ( setting: string ) =>
	waitFor( () =>
		expect( document.querySelector( '[data-settings-match]' ) ).toHaveAccessibleName( setting )
	);

const searchParams = ( history: { location: { search: string } } ) =>
	Object.fromEntries( new URLSearchParams( history.location.search ) );

afterEach( () =>
	act( () => {
		setCommandPaletteOpen( false );
	} )
);
afterEach( () => vi.unstubAllGlobals() );

describe( 'command palette', () => {
	beforeEach( () => localStorage.clear() );

	it( 'keeps new site and settings available without sidebar commands in an empty hosted workspace', async () => {
		const connector = createFakeConnector(
			{ user: TEST_USER },
			{ capabilities: { localMachine: false } }
		);
		renderApp( { connector, path: '/' } );
		await screen.findByText( 'WordPress Studio' );
		await openPalette();
		expect( option( 'New site…' ) ).toBeVisible();
		expect( option( 'Settings' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'option', { name: /^(Show|Hide) sidebar$/ } )
		).not.toBeInTheDocument();
	} );

	it.each( [ true, false ] )(
		'leaves the unused sidebar unmounted (collapsed: %s)',
		async ( collapsed ) => {
			localStorage.setItem( 'studio-ui-sidebar-collapsed', String( collapsed ) );
			renderApp( {
				connector: createFakeConnector( { sites: [ testSite ] } ),
				path: '/sites/one',
			} );
			await screen.findAllByRole( 'button', { name: /^(Show|Hide) sidebar$/ } );
			await openPalette();
			expect( document.querySelector( '[role="dialog"][aria-label="Sidebar"]' ) ).toBeNull();
		}
	);

	it.each( [ true, false ] )(
		'offers the database tool only when supported: %s',
		async ( phpMyAdminSupported ) => {
			await renderPalette( {
				connector: createFakeConnector( {
					sites: [ { ...testSite, running: true, phpMyAdminSupported } ],
				} ),
				path: '/sites/one/new',
			} );
			await openPalette();
			search( 'Open database' );
			expect( screen.queryByRole( 'option', { name: /^Open database/ } ) !== null ).toBe(
				phpMyAdminSupported
			);
		}
	);

	it.each( [ true, false ] )(
		'lists the interactive tour according to server support (%s) and omits the release guide',
		async ( interactiveTour ) => {
			const connector = createFakeConnector(
				{ sites: [ testSite ] },
				{ capabilities: { interactiveTour } }
			);
			await renderPalette( { connector } );
			if ( ! interactiveTour ) expect( connector.getTourProgress ).not.toHaveBeenCalled();
			await openPalette();
			search( 'Take a tour' );
			expect( !! screen.queryByRole( 'option', { name: 'Take a tour' } ) ).toBe( interactiveTour );
			search( 'New features' );
			expect( screen.queryByRole( 'option', { name: 'What’s New' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'finds the tour by its aliases and replays it without resetting preferences', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			preferences: { colorScheme: 'dark' },
			tourProgress: { step: 'skipped' },
		} );
		const { user, history } = await renderPalette( { connector } );
		await openPalette();
		for ( const query of [ 'Take a tour', 'Getting started', 'Tour guide' ] ) {
			search( query );
			expect( option( 'Take a tour' ) ).toBeVisible();
		}
		await user.click( option( 'Take a tour' ) );
		await screen.findByRole( 'dialog', { name: 'Add a new site' } );
		expect( history.location.pathname ).toBe( '/sites/one/new' );
		expect( connector.state.tourProgress ).toEqual( {
			whatsNewSeenVersion: WHATS_NEW_VERSION,
			step: 'intro',
			pause: null,
			gallery: null,
		} );
		expect( connector.setOnboardingCompleted ).not.toHaveBeenCalled();
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'starts the tour at site creation when there are no sites', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => Response.json( { blueprints: [] } ) )
		);
		const connector = createFakeConnector( { sites: [], tourProgress: { step: 'skipped' } } );
		const { user } = renderApp( { connector, path: '/sites' } );
		await user.click( await screen.findByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		await openPalette();
		search( 'Take a tour' );
		await user.click( option( 'Take a tour' ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start from scratch' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	const recentChats = () =>
		Array.from( { length: 5 }, ( _, index ) =>
			chat( { id: String( index ), title: `Chat ${ index }` } )
		);

	it( 'hides chat search when pinning a chat leaves only four in Recent', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: recentChats(),
			preferences: { sidebarPins: [ 'chat:0' ] },
		} );
		await renderPalette( { connector } );
		const recent = within( await screen.findByRole( 'group', { name: 'Recent' } ) );
		expect( recent.getAllByRole( 'button', { name: /^Chat / } ) ).toHaveLength( 4 );
		expect( recent.queryByRole( 'button', { name: 'Search chats' } ) ).not.toBeInTheDocument();
	} );

	it( 'searches chat titles and archived messages from Recent without showing commands', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: [
				...recentChats(),
				{
					summary: makeSession( { id: 'old', title: 'Homepage', archived: true } ),
					entries: [ promptEntry( 'Update the navigation' ) ],
				},
			],
		} );
		const { history, user } = await renderPalette( { connector } );
		const recent = within( await screen.findByRole( 'group', { name: 'Recent' } ) );
		await user.click( recent.getByRole( 'button', { name: 'Search chats' } ) );
		const field = await screen.findByRole( 'combobox', { name: 'Search chats' } );
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 6 );
		fireEvent.change( field, { target: { value: 'Chat 2' } } );
		expect( option( 'Chat 2 Test site' ) ).toBeVisible();
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 1 );
		fireEvent.change( field, { target: { value: 'Settings' } } );
		expect( await screen.findByText( 'No matching chats' ) ).toBeVisible();
		fireEvent.change( field, { target: { value: 'navigation' } } );
		await user.click(
			await screen.findByRole( 'option', { name: /Homepage.*Archived.*Update the navigation/ } )
		);
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/old' ) );
	} );

	it( 'shows each matching chat once and opens the conversation', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: [
				{
					summary: makeSession( {
						id: 'design',
						title: 'Homepage refresh',
						ownerSiteId: testSite.id,
					} ),
					entries: [
						promptEntry( 'Try terracotta' ),
						assistantTextEntry( 'Use **terracotta** for the cards.' ),
					],
				},
				{
					summary: makeSession( { id: 'archive', title: 'Terracotta ideas', archived: true } ),
					entries: [ promptEntry( 'Terracotta samples' ) ],
				},
			],
		} );
		const { history, user } = await renderPalette( { connector } );
		await openPalette();
		search( 'terracotta' );
		const match = await screen.findByRole( 'option', {
			name: /Homepage refresh.*Test site.*Use terracotta for the cards/,
		} );
		const group = screen.getByRole( 'group', { name: 'Chats' } );
		expect( within( group ).getAllByRole( 'option' ) ).toHaveLength( 2 );
		expect(
			within( group ).getByRole( 'option', {
				name: /Terracotta ideas.*Archived.*Terracotta samples/,
			} )
		).toBeVisible();
		await user.click( match );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/design' ) );
		expect( searchParams( history ).message ).toBeUndefined();
	} );

	it( 'refreshes results when a chat receives a new message', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: [
				{ summary: makeSession( { id: 'chat', ownerSiteId: testSite.id } ), entries: [] },
			],
		} );
		const { queryClient } = await renderPalette( { connector } );
		await openPalette();
		search( 'wool' );
		expect( screen.getByRole( 'status', { name: 'Searching chats…' } ) ).toBeVisible();
		expect( await screen.findByText( 'Nothing found.' ) ).toBeVisible();
		connector.state.sessions[ 0 ].entries.push( promptEntry( 'Add wool texture' ) );
		connector.state.sessions[ 0 ].summary = {
			...connector.state.sessions[ 0 ].summary,
			eventCount: connector.state.sessions[ 0 ].summary.eventCount + 1,
		};
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'sessions' ], exact: true } ) );
		expect( await screen.findByRole( 'option', { name: /Add wool texture/ } ) ).toBeVisible();
	} );

	it( 'cancels an in-flight search as soon as the query changes', async () => {
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: [
				{ summary: makeSession( { id: 'chat', ownerSiteId: testSite.id } ), entries: [] },
			],
		} );
		connector.searchMessages.mockImplementation(
			( _query, _ids, signal ) =>
				new Promise( ( _resolve, reject ) => {
					signal?.addEventListener( 'abort', () => reject( signal.reason ), { once: true } );
				} )
		);
		await renderPalette( { connector } );
		await openPalette();
		search( 'first query' );
		await waitFor( () => expect( connector.searchMessages ).toHaveBeenCalled() );
		const signal = connector.searchMessages.mock.calls[ 0 ][ 2 ];
		search( 'second query' );
		await waitFor( () => expect( signal?.aborted ).toBe( true ) );
	} );

	it( 'opens a new chat for the current site from the application menu', async () => {
		const connector = createFakeConnector( { sites: [ testSite ] } );
		const { history } = await renderPalette( { connector } );
		act( () => connector.emit( 'onNewChat' ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'toggles the sidebar after releasing the palette dialog guard', async () => {
		await renderPalette();
		for ( const label of [ 'Hide sidebar', 'Show sidebar' ] ) {
			await openPalette();
			search( label );
			fireEvent.click( option( label ) );
			await paletteClosed();
			await waitFor( () =>
				expect(
					screen
						.getAllByRole( 'button', {
							name: label === 'Hide sidebar' ? 'Show sidebar' : 'Hide sidebar',
						} )
						.some( ( button ) => ! button.closest( '[inert]' ) )
				).toBe( true )
			);
		}
	} );

	it( 'does not offer notification history', async () => {
		await renderPalette();
		await openPalette();
		search( 'notifications' );
		expect(
			screen.queryByRole( 'option', { name: 'Show notifications' } )
		).not.toBeInTheDocument();
	} );

	it( 'changes only the active chat’s confirmations and offers the reverse action', async () => {
		resetAppMessagesForTests();
		const connector = createFakeConnector( {
			sites: [ testSite ],
			sessions: [
				{
					summary: makeSession( { id: 'current', ownerSiteId: 'one', firstPrompt: 'Current' } ),
					entries: [],
				},
				{
					summary: makeSession( { id: 'other', ownerSiteId: 'one', firstPrompt: 'Other' } ),
					entries: [],
				},
			],
			preferences: { agentAutoMode: true },
		} );
		const { user } = await renderPalette( { connector, path: '/sessions/current' } );
		await openPalette();
		search( 'confirmations' );
		await user.click( await screen.findByRole( 'option', { name: 'Changes: Ask for approval' } ) );
		await paletteClosed();
		await waitFor( () =>
			expect( getVisibleToasts().map( ( item ) => item.title ) ).toContain(
				'This chat now uses “Ask for approval”'
			)
		);
		expect( ( await connector.getSession( 'current' ) ).summary.skipConfirmations ).toBe( false );
		expect( ( await connector.getSession( 'other' ) ).summary.skipConfirmations ).toBeUndefined();
		expect( ( await connector.getUserPreferences() ).agentAutoMode ).toBe( true );
		await openPalette();
		search( 'Approve for me' );
		await user.click( await screen.findByRole( 'option', { name: 'Changes: Approve for me' } ) );
		await paletteClosed();
		await waitFor( () =>
			expect( getVisibleToasts().map( ( item ) => item.title ) ).toContain(
				'This chat now uses “Approve for me”'
			)
		);
		expect( ( await connector.getSession( 'current' ) ).summary.skipConfirmations ).toBe( true );
	} );

	it.each( [ false, true ] )(
		'offers the Usage section only when signed in to WordPress.com: %s',
		async ( signedIn ) => {
			const connector = createFakeConnector( {
				sites: [ testSite ],
				user: signedIn ? TEST_USER : null,
			} );
			await renderPalette( { connector } );
			await openPalette();
			search( 'Usage' );
			expect( screen.queryByRole( 'option', { name: 'Usage' } ) !== null ).toBe( signedIn );
			expect( screen.queryByRole( 'option', { name: /View AI usage/ } ) ).not.toBeInTheDocument();
			search( 'Providers' );
			expect( option( 'Models' ) ).toBeVisible();
		}
	);

	it.each( [
		[ 'Providers', 'Models', 'providers' ],
		[ 'MCP', 'AI apps', 'mcp' ],
		[ 'Agents', 'AI apps', 'mcp' ],
		[ 'Codex', 'ChatGPT', 'mcp' ],
		[ 'Spacefast', 'Spacefast', 'hosting' ],
		[ 'Hosting providers', 'Hosting', 'hosting' ],
		[ 'Model providers', 'Models', 'providers' ],
		[ 'Connect', 'Models', 'providers' ],
		[ 'Connect provider', 'Models', 'providers' ],
		[ 'credits', 'Usage', 'usage' ],
		[ 'AI credits', 'Usage', 'usage' ],
		[ 'credit balance', 'Usage', 'usage' ],
		[ 'Sharing', 'Previews', 'sharing' ],
		[ 'Previews', 'Previews', 'sharing' ],
		[ 'snapshots', 'Previews', 'sharing' ],
	] )( 'searches for %s and opens its settings tab', async ( query, label, tab ) => {
		const { history, user } = await renderPalette();
		await openPalette();
		search( query );
		await user.click( option( label ) );
		await waitFor( () => expect( searchParams( history ).settings ).toBe( tab ) );
	} );

	it( "opens the site's skills library for Skills on this site without changing settings", async () => {
		const { history, user, connector } = await renderPalette();
		await openPalette();
		search( 'Skills on this site' );
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 1 );
		await user.click( option( /^Skills/ ) );
		await waitFor( () => expect( searchParams( history ).settings ).toBe( 'site-skills' ) );
		await waitFor( () =>
			expect(
				document.querySelector( '[data-settings-target="site-wordpress-skills"]' )
			).toBeInTheDocument()
		);
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
		expect( connector.setSiteAgentFileEnabled ).not.toHaveBeenCalled();
		expect( connector.removeSiteAgentFile ).not.toHaveBeenCalled();
	} );

	it( 'opens the skills for all sites through the app Skills destination', async () => {
		const connector = createFakeConnector( { sites: [ testSite ] } );
		connector.getGlobalSkills.mockResolvedValue( [
			{
				id: 'brand-voice',
				displayName: 'Brand voice',
				description: 'Write in the house voice.',
				enabled: true,
				source: 'studio',
				directory: '/skills/brand-voice',
			},
		] );
		const { user } = await renderPalette( { connector } );
		await openPalette();
		search( 'skills' );
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 2 );
		await user.click(
			within( screen.getByRole( 'group', { name: 'Go to' } ) ).getByRole( 'option', {
				name: 'Skills',
			} )
		);
		await waitFor( () =>
			expect( document.querySelector( '[data-settings-target="global-skills"]' ) ).toContainElement(
				screen.getByText( '/brand-voice' )
			)
		);
		expect( connector.setGlobalSkillEnabled ).not.toHaveBeenCalled();
	} );

	it( 'uses Rename site as the only Site name destination and focuses its stable target', async () => {
		const { history, user } = await renderPalette();
		await openPalette();
		search( 'Site name' );
		expect( screen.getAllByRole( 'option' ) ).toHaveLength( 1 );
		await user.click( option( 'Rename site… Test site' ) );
		await waitFor( () => expect( searchParams( history ).settings ).toBe( 'site' ) );
		await revealed( 'Site name' );
		expect( document.querySelector( '[data-settings-match]' ) ).toHaveAttribute(
			'data-setting-id',
			'site-name'
		);
		expect( screen.getByRole( 'textbox', { name: 'Site name' } ) ).toHaveFocus();
	} );

	it( 'searches settings details and runs their deep link, and clears search on reopening', async () => {
		const { history, user } = await renderPalette();
		await openPalette();
		search( 'PHP version' );
		fireEvent.keyDown( input(), { key: 'Escape' } );
		await paletteClosed();
		expect( await openPalette() ).toHaveValue( '' );
		search( 'PHP version' );
		await user.click( option( 'PHP version Test site' ) );
		await waitFor( () =>
			expect( searchParams( history ) ).toMatchObject( {
				settings: 'development',
				settingsSite: 'one',
			} )
		);
		await revealed( 'PHP version' );
		await paletteClosed();
	} );

	it( 'opens from the platform shortcut and supports Enter, Escape, and no results', async () => {
		const { connector } = await renderPalette();
		await openPalette();
		search( 'Toggle theme' );
		await waitFor( () =>
			expect( option( 'Use dark mode' ) ).toHaveAttribute( 'aria-selected', 'true' )
		);
		fireEvent.keyDown( input(), { key: 'Enter' } );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ colorScheme: 'dark' },
				undefined
			)
		);
		await paletteClosed();
		await openPalette();
		search( 'zzzzzzzz' );
		expect( await screen.findByText( 'Nothing found.' ) ).toBeVisible();
		fireEvent.keyDown( input(), { key: 'Escape' } );
		await paletteClosed();
	} );

	it( 'highlights the first row again after dismissing the palette', async () => {
		await renderPalette();
		await openPalette();
		fireEvent.keyDown( input(), { key: 'End' } );
		expect( option( 'Test site' ) ).toHaveAttribute( 'aria-selected', 'true' );
		fireEvent.keyDown( input(), { key: 'Escape' } );
		await paletteClosed();

		await openPalette();
		expect( option( 'New site…' ) ).toHaveAttribute( 'aria-selected', 'true' );
	} );

	it.each( [ { isComposing: true }, { keyCode: 229 } ] )(
		'leaves Enter to the input method during composition (%j)',
		async ( composing ) => {
			const { connector } = await renderPalette();
			await openPalette();
			search( 'Toggle theme' );

			expect( fireEvent.keyDown( input(), { key: 'Enter', ...composing } ) ).toBe( true );
			expect( input() ).toBeVisible();
			expect( connector.setUserPreferences ).not.toHaveBeenCalled();
		}
	);

	it.each( [ false, true ] )(
		'offers live chat commands with a queued message: %s',
		async ( queued ) => {
			const liveChat = makeSession( {
				id: 'live-chat',
				title: 'Hosted conversation',
				firstPrompt: 'Update the homepage',
				ownerSiteId: 'wpcom:123',
			} );
			const connector = createFakeConnector( {
				sites: [ testSite ],
				sessions: [ { summary: liveChat, entries: [] } ],
				user: TEST_USER,
				chatQueues: queued
					? [
							{
								sessionId: liveChat.id,
								pauseReason: 'user',
								messages: [ { id: 'follow-up', prompt: 'Queued follow-up' } ],
							},
					  ]
					: [],
			} );
			connector.listAccountSites.mockImplementation(
				async ( provider ) =>
					( provider === 'wpcom'
						? [
								{
									id: 123,
									name: 'Hosted site',
									url: 'https://example.test',
									syncSupport: 'syncable',
									hostingFeatures: true,
								},
						  ]
						: [] ) as never
			);
			const { history, user } = await renderPalette( { connector } );
			await openPalette();

			for ( const query of [ 'Hosted site', 'example.test' ] ) {
				search( query );
				expect(
					await screen.findByRole( 'option', { name: 'Hosted site example.test' } )
				).toBeVisible();
			}
			await user.click( option( 'Hosted site example.test' ) );
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
			if ( queued ) {
				const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
				expect( within( queue ).getByText( 'Queued follow-up' ) ).toBeVisible();
			}

			await openPalette();
			search( 'archive chat' );
			expect(
				screen.queryByRole( 'option', { name: 'Archive chat Hosted conversation' } ) !== null
			).toBe( ! queued );
			search( 'rename chat' );
			await user.click( option( 'Rename chat… Hosted conversation' ) );
			expect( await screen.findByRole( 'dialog', { name: 'Rename chat' } ) ).toBeVisible();
		}
	);

	it.each( [
		{ count: 0, command: 'Publish…', panel: 'Publish' },
		{ count: 1, command: 'Publish', panel: 'Preview details' },
		{ count: 2, command: 'Publish…', panel: 'Choose a site' },
	] )( 'labels Publish for $count existing previews', async ( { count, command, panel } ) => {
		const connector = createFakeConnector(
			{ sites: [ testSite ], user: TEST_USER },
			{
				getSnapshots: async () =>
					Array.from( { length: count }, ( _, index ) => ( {
						atomicSiteId: index + 1,
						localSiteId: testSite.id,
						userId: TEST_USER.id,
						date: Date.now(),
						url: `preview-${ index + 1 }.example.test`,
					} ) ),
			}
		);
		const { user } = await renderPalette( { connector } );
		await openPalette();
		search( 'publish' );
		await user.click( await screen.findByRole( 'option', { name: `${ command } Test site` } ) );
		expect( await screen.findByRole( 'dialog', { name: panel } ) ).toBeVisible();
	} );

	it( 'hides unavailable actions while the site is busy', async () => {
		const connector = createFakeConnector( { sites: [ testSite ] } );
		connector.startSite.mockImplementation( () => new Promise( () => {} ) );
		const { user } = await renderPalette( { connector } );
		await openPalette();
		search( 'Start site' );
		await user.click( option( 'Start site Test site' ) );
		await paletteClosed();
		await openPalette();
		search( 'Start site' );
		expect(
			screen.queryByRole( 'option', { name: 'Start site Test site' } )
		).not.toBeInTheDocument();
		search( 'Open WordPress Admin' );
		expect(
			screen.queryByRole( 'option', { name: /^Open WordPress Admin/ } )
		).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'Open WordPress Admin', 'Admin' ],
		[ 'Open database', 'Database' ],
		[ 'Open email log', 'Email log' ],
	] )( 'opens %s in the panel with one command', async ( label, tab ) => {
		const connector = createFakeConnector( { sites: [ { ...testSite, running: true } ] } );
		const { user } = await renderPalette( { connector, path: '/sites/one/new' } );
		await openPalette();
		search( label );
		expect( screen.getAllByRole( 'option', { name: new RegExp( `^${ label }` ) } ) ).toHaveLength(
			1
		);
		await user.click( option( `${ label } Test site` ) );
		await paletteClosed();
		expect( await screen.findByRole( 'complementary', { name: 'Panel' } ) ).toBeVisible();
		await waitFor( () =>
			expect( screen.getByRole( 'tab', { name: tab } ) ).toHaveAttribute( 'aria-selected', 'true' )
		);
		expect( connector.openSiteUrl ).not.toHaveBeenCalled();
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'opens the gallery when New site is chosen', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => Response.json( { blueprints: [] } ) )
		);
		await renderPalette( {
			connector: createFakeConnector( { sites: [ testSite ] } ),
		} );
		await openPalette();
		fireEvent.click( option( 'New site…' ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect(
			await within( dialog ).findByRole( 'button', { name: 'Start with Blank site' } )
		).toBeVisible();
	} );

	it( 'omits site commands without a site', async () => {
		const { history, user } = renderApp( { connector: createFakeConnector(), path: '/sites' } );
		fireEvent.keyDown( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ), {
			key: 'Escape',
		} );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await openPalette();
		expect( screen.queryByRole( 'option', { name: /New chat/ } ) ).not.toBeInTheDocument();
		expect( option( 'Settings' ) ).toBeVisible();
		expect( option( 'New site…' ) ).toBeVisible();
		search( 'create' );
		expect( screen.getByRole( 'group', { name: 'Quick actions' } ) ).toContainElement(
			option( 'New site…' )
		);
		await user.click( option( 'New site…' ) );
		await waitFor( () => expect( searchParams( history ).addSite ).toBe( 'create' ) );
	} );

	it( 'lists site actions first and keeps the panel and sidebar controls together', async () => {
		await renderPalette( { path: '/sites/one/new' } );
		await openPalette();
		const rows = within( screen.getByRole( 'group', { name: 'Commands' } ) ).getAllByRole(
			'option'
		);
		expect( rows[ 0 ] ).toHaveAccessibleName( /Rename site/ );
		expect( rows[ rows.indexOf( option( 'Hide sidebar' ) ) + 1 ] ).toHaveAccessibleName(
			'Toggle panel'
		);
	} );

	it( 'shows the available commands and settings destinations before typing', async () => {
		await renderPalette();
		await openPalette();
		for ( const name of [
			'New site…',
			'Hide sidebar',
			'Start site Test site',
			'New chat Test site',
			'Settings',
			'Site settings Test site',
			'Use dark mode',
			'Skills',
			'Skills Test site',
			'Language',
			'Reset appearance',
			'Send feedback…',
		] ) {
			expect( option( name ) ).toBeVisible();
		}
	} );

	it.each( [ true, false ] )(
		'orders New chat before the site action (running: %s)',
		async ( running ) => {
			await renderPalette( {
				connector: createFakeConnector( { sites: [ { ...testSite, running } ] } ),
			} );
			await openPalette();
			const quick = within( screen.getByRole( 'group', { name: 'Quick actions' } ) );
			const rows = quick.getAllByRole( 'option' );
			expect( rows[ 1 ] ).toHaveAccessibleName( 'New chat Test site' );
			expect( rows[ 2 ] ).toHaveAccessibleName(
				running ? 'Stop site Test site' : 'Start site Test site'
			);
		}
	);

	it.each( [ 'add', 'create', 'add site', 'add chat' ] )(
		'keeps creation actions first when searching for %s',
		async ( query ) => {
			await renderPalette();
			await openPalette();
			search( query );
			const expected = query.endsWith( 'site' )
				? [ 'New site…' ]
				: query.endsWith( 'chat' )
				? [ 'New chat Test site' ]
				: [ 'New site…', 'New chat Test site' ];
			const options = screen.getAllByRole( 'option' );
			for ( const [ index, name ] of expected.entries() ) {
				expect( options[ index ] ).toHaveAccessibleName( name );
			}
			await waitFor( () => expect( options[ 0 ] ).toHaveAttribute( 'aria-selected', 'true' ) );
		}
	);

	it( 'opens site settings for the active site', async () => {
		const { history, user } = await renderPalette();
		await openPalette();
		const settings = screen.getByRole( 'group', { name: 'Go to' } );
		await user.click(
			within( settings ).getByRole( 'option', { name: 'Site settings Test site' } )
		);
		await waitFor( () =>
			expect( searchParams( history ) ).toMatchObject( { settings: 'site', settingsSite: 'one' } )
		);
	} );

	it( 'keeps generic terms from surfacing unrelated actions', async () => {
		await renderPalette();
		await openPalette();
		search( 'backup' );
		expect( option( /^Import backup/ ) ).toBeVisible();
		expect( option( /^Export site/ ) ).toBeVisible();
		expect( screen.queryByRole( 'option', { name: /^Duplicate site/ } ) ).not.toBeInTheDocument();
		search( 'download' );
		expect( screen.queryByRole( 'option', { name: /^Publish/ } ) ).not.toBeInTheDocument();
		search( 'team' );
		expect( screen.queryByRole( 'option', { name: 'Send feedback…' } ) ).not.toBeInTheDocument();
	} );

	it( 'finds the settings destinations without matching every setting', async () => {
		await renderPalette();
		await openPalette();
		search( 'settings' );
		const rows = screen.getAllByRole( 'option' );
		expect( rows ).toHaveLength( 2 );
		expect( rows[ 0 ] ).toHaveAccessibleName( 'Settings' );
		expect( rows[ 0 ] ).toHaveAttribute( 'aria-selected', 'true' );
		expect( rows[ 1 ] ).toHaveAccessibleName( 'Site settings Test site' );
		search( 'reset interface' );
		expect( option( 'Reset interface' ) ).toBeVisible();
	} );

	it( 'searches both settings panels and individual controls', async () => {
		await renderPalette();
		await openPalette();
		search( 'Development' );
		expect( option( 'Development Test site' ) ).toBeVisible();
		search( 'PHP' );
		expect( option( 'PHP version Test site' ) ).toBeVisible();
	} );

	it( 'limits initial recent chats to five and searches older chats without duplicates', async () => {
		const sessions = Array.from( { length: 7 }, ( _, index ) => ( {
			summary: makeSession( {
				id: `chat-${ index }`,
				title: `Conversation ${ index }`,
				ownerSiteId: 'one',
				updatedAt: new Date( 2026, 9, 12, 12, index ).toISOString(),
			} ),
			entries: [],
		} ) );
		const { history, user } = await renderPalette( {
			connector: createFakeConnector( { sites: [ testSite ], sessions } ),
		} );
		await openPalette();
		const recent = await screen.findByRole( 'group', { name: 'Chats' } );
		expect(
			within( recent )
				.getAllByRole( 'option' )
				.map( ( row ) => row.textContent )
		).toEqual( [ 6, 5, 4, 3, 2 ].map( ( index ) => `Conversation ${ index }Test site` ) );
		search( 'Conversation 0' );
		expect(
			within( screen.getByRole( 'group', { name: 'Chats' } ) ).getAllByRole( 'option' )
		).toHaveLength( 1 );
		expect( screen.getAllByRole( 'option', { name: 'Conversation 0 Test site' } ) ).toHaveLength(
			1
		);
		await user.click( option( 'Conversation 0 Test site' ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/chat-0' ) );
	} );

	it( 'matches theme aliases and excludes secondary text and misspellings', async () => {
		await renderPalette();
		await openPalette();
		for ( const query of [ 'light', 'dark', 'light mode', 'dark mode' ] ) {
			search( query );
			expect( screen.getAllByRole( 'option' )[ 0 ] ).toHaveTextContent( 'Use dark mode' );
			expect( option( 'Use dark mode' ) ).toHaveAttribute( 'aria-selected', 'true' );
		}
		for ( const query of [ 'monthly', 'Test site', 'lght mode' ] ) {
			search( query );
			if ( query === 'Test site' ) {
				expect(
					within( screen.getByRole( 'listbox', { name: 'Commands' } ) ).getByRole( 'option', {
						name: 'Test site',
					} )
				).toBeVisible();
				for ( const name of [
					'New chat Test site',
					'Start site Test site',
					'Site settings Test site',
				] ) {
					expect( screen.queryByRole( 'option', { name } ) ).not.toBeInTheDocument();
				}
			} else {
				expect( screen.getByText( 'Nothing found.' ) ).toBeVisible();
			}
		}
	} );

	it( 'runs switch settings in place as normal command rows', async () => {
		const { connector, user } = await renderPalette();
		await openPalette();
		search( 'Collapse sidebar groups' );
		const name = /^(Keep one site expanded at a time|Allow multiple sites to stay expanded)$/;
		const row = option( name );
		expect(
			within( screen.getByRole( 'group', { name: 'Commands' } ) ).getByRole( 'option', { name } )
		).toBe( row );
		expect( screen.queryByRole( 'switch' ) ).not.toBeInTheDocument();
		await user.click( row );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{ autoCollapseSites: expect.any( Boolean ) },
				undefined
			)
		);
	} );

	it.each( [
		[ 'color', 'Accent color' ],
		[ 'colour', 'Accent color' ],
		[ 'tint intensity', 'Tint intensity' ],
	] )( 'finds appearance controls with %s', async ( query, label ) => {
		const { history, user } = await renderPalette();
		await openPalette();
		search( query );
		await user.click( option( label ) );
		await waitFor( () => expect( searchParams( history ).settings ).toBe( 'appearance' ) );
		await revealed( label );
	} );
} );

function site( overrides: Partial< SiteDetails > = {} ) {
	return makeSite( { id: 'one', path: '/sites/my-site', ...overrides } );
}

function chat( overrides: Partial< AiSessionSummary > ) {
	return {
		summary: makeSession( {
			ownerSiteId: 'one',
			updatedAt: new Date().toISOString(),
			...overrides,
		} ),
		entries: [],
	};
}

function setup( {
	sites = [ site() ],
	signedIn = false,
	...state
}: { sites?: SiteDetails[]; signedIn?: boolean } & Partial< FakeConnectorState > = {} ) {
	const connector = createFakeConnector( {
		sites,
		user: signedIn ? TEST_USER : null,
		...state,
		preferences: {
			autoCollapseSites: false,
			...state.preferences,
		} as FakeConnectorState[ 'preferences' ],
	} );
	return renderApp( { connector } );
}

async function paletteCommand( query: string, name?: RegExp ) {
	await openPalette();
	search( query );
	fireEvent.click(
		await screen.findByRole( 'option', { name: name ?? new RegExp( `^${ query }` ) } )
	);
	await waitFor( () =>
		expect( screen.queryByLabelText( 'Search commands' ) ).not.toBeInTheDocument()
	);
}

describe( 'Command palette in the Studio workspace', () => {
	beforeEach( () => {
		localStorage.clear();
		resetAppMessagesForTests();
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => Response.json( { blueprints: [] } ) )
		);
	} );

	afterEach( () => vi.unstubAllGlobals() );

	it.each( [ false, true ] )(
		'restarts through the palette after stop settles (fails: %s)',
		async ( fails ) => {
			const { connector } = setup( { sites: [ site( { running: true } ) ] } );
			let finishStop!: () => void;
			connector.stopSite.mockImplementation(
				() =>
					new Promise< void >( ( resolve, reject ) => {
						finishStop = () => ( fails ? reject( new Error( 'Unable to stop' ) ) : resolve() );
					} )
			);
			await screen.findByRole( 'button', { name: 'Site menu' } );
			await paletteCommand( 'Restart site' );
			await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			expect( connector.startSite ).not.toHaveBeenCalled();
			await act( async () => finishStop() );
			if ( fails ) {
				await screen.findAllByText( 'Failed to stop site' );
				expect( connector.startSite ).not.toHaveBeenCalled();
			} else {
				await waitFor( () =>
					expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' )
				);
			}
		}
	);

	it( 'switches sites and starts the selected site from the command palette', async () => {
		const { connector } = setup( {
			sites: [ site(), site( { id: 'two', name: 'Emma &amp; James' } ) ],
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await openPalette();
		search( 'Emma & James' );
		fireEvent.click( await screen.findByRole( 'option', { name: 'Emma & James' } ) );
		expect( await screen.findByRole( 'button', { name: 'Site menu' } ) ).toBeVisible();
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await openPalette();
		search( 'Start site' );
		fireEvent.click( await screen.findByRole( 'option', { name: 'Start site Emma & James' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'two' ) );
	} );

	it( 'opens a recent chat from the command palette on its owning site', async () => {
		const recent = chat( {
			id: 'recent-chat',
			title: 'Build a portfolio',
			ownerSiteId: 'two',
			updatedAt: '2026-10-11T12:00:00Z',
		} );
		const { connector, history } = setup( {
			sites: [ site(), site( { id: 'two', name: 'Second site' } ) ],
			signedIn: true,
			sessions: [
				recent,
				chat( { id: 'archived', title: 'Archived chat', ownerSiteId: 'two', archived: true } ),
				chat( { id: 'missing', title: 'Missing site chat', ownerSiteId: 'missing' } ),
			],
		} );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		pressK();
		const recentGroup = await screen.findByRole( 'group', { name: 'Chats' } );
		expect(
			within( recentGroup ).queryByRole( 'option', { name: /Archived|Missing/ } )
		).not.toBeInTheDocument();
		fireEvent.click(
			within( recentGroup ).getByRole( 'option', { name: 'Build a portfolio Second site' } )
		);
		await waitFor( () => expect( connector.getSession ).toHaveBeenCalledWith( 'recent-chat' ) );
		expect( history.location.pathname ).toBe( '/sessions/recent-chat' );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	} );

	it.each( [ false, true ] )(
		'switches Add site to the command palette (empty: %s)',
		async ( empty ) => {
			vi.stubGlobal(
				'fetch',
				vi.fn( async () => Response.json( { blueprints: [] } ) )
			);
			setup( { sites: empty ? [] : [ site() ] } );
			if ( ! empty ) {
				await screen.findByRole( 'button', { name: 'Site menu' } );
				fireEvent.click( screen.getByRole( 'button', { name: 'Add site' } ) );
			}
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			const blank = await within( dialog ).findByRole( 'button', {
				name: 'Start with Blank site',
			} );
			await waitFor( () => expect( blank ).toHaveFocus() );
			pressK( blank );
			await waitFor( () =>
				expect(
					screen.queryByRole( 'dialog', { name: 'Add a WordPress' } )
				).not.toBeInTheDocument()
			);
			await waitFor( () => expect( input() ).toHaveFocus() );
			fireEvent.change( input(), { target: { value: 'add' } } );
			fireEvent.click( await screen.findByRole( 'option', { name: 'New site…' } ) );
			expect( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
			await waitFor( () =>
				expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toHaveFocus()
			);
			expect( screen.queryByRole( 'tooltip', { name: 'New site' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'uses existing host actions from the command palette', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await openPalette();
		search( 'Open in Finder' );
		fireEvent.click( await screen.findByRole( 'option', { name: 'Open in Finder My site' } ) );
		expect( connector.openSiteFolder ).toHaveBeenCalledWith( 'one' );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	} );

	it( 'reports a failed site URL copy and lets the command run again', async () => {
		const { connector } = setup( { sites: [ site( { running: true } ) ] } );
		connector.copyText.mockRejectedValueOnce( new Error( 'Clipboard unavailable' ) );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await paletteCommand( 'copy site URL', /^Copy site URL/ );
		await waitFor( () =>
			expect( getVisibleToasts() ).toContainEqual(
				expect.objectContaining( { title: 'Could not copy' } )
			)
		);
		await paletteCommand( 'copy site URL', /^Copy site URL/ );
		await waitFor( () =>
			expect( getVisibleToasts() ).toContainEqual(
				expect.objectContaining( { title: 'Site link copied' } )
			)
		);
		expect( connector.copyText ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'executes palette site actions once and reuses import confirmation', async () => {
		const { connector } = setup( {
			sites: [
				site( { running: true, customDomain: 'my-site.local', enableHttps: true } ),
				site( { id: 'two', running: true } ),
			],
		} );
		connector.exportFullSite.mockResolvedValue( '/tmp/site.zip' as never );
		connector.exportDatabase.mockResolvedValue( '/tmp/database.sql' as never );
		connector.copySite.mockResolvedValue( site( { id: 'copy', name: 'Copy' } ) );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await paletteCommand( 'copy site URL', /^Copy site URL/ );
		expect( connector.copyText ).toHaveBeenCalledExactlyOnceWith( 'https://my-site.local' );
		await paletteCommand( 'open in browser', /^Open in Browser My site/ );
		expect( connector.openSiteUrl ).toHaveBeenCalledExactlyOnceWith( 'one', '/', {
			autoLogin: false,
		} );
		await paletteCommand( 'export site', /^Export site/ );
		await waitFor( () =>
			expect( connector.exportFullSite ).toHaveBeenCalledExactlyOnceWith(
				'one',
				expect.objectContaining( { onStarted: expect.any( Function ) } )
			)
		);
		await paletteCommand( 'export database', /^Export database/ );
		await waitFor( () =>
			expect( connector.exportDatabase ).toHaveBeenCalledExactlyOnceWith(
				'one',
				expect.objectContaining( { onStarted: expect.any( Function ) } )
			)
		);
		await paletteCommand( 'duplicate site', /^Duplicate site/ );
		await waitFor( () => expect( connector.copySite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
		await paletteCommand( 'stop other sites', /^Stop other sites/ );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'two' ) );
		const picker = vi.spyOn( HTMLInputElement.prototype, 'click' );
		await paletteCommand( 'import backup', /^Import backup/ );
		expect( picker ).toHaveBeenCalledTimes( 1 );
		const input = picker.mock.contexts[ 0 ] as HTMLInputElement;
		expect( input ).toHaveAttribute( 'type', 'file' );
		fireEvent.change( input, { target: { files: [ new File( [ 'backup' ], 'backup.zip' ) ] } } );
		const confirmation = await screen.findByRole( 'alertdialog', { name: /Overwrite/ } );
		expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
		fireEvent.click( within( confirmation ).getByRole( 'button', { name: 'Cancel' } ) );
		expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
		await paletteCommand( 'reset appearance', /^Reset appearance/ );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledExactlyOnceWith(
				{ accentColor: '#3858e9', tintIntensity: 0, contrast: 0, colorScheme: 'system' },
				undefined
			)
		);
	} );

	it( 'pins, renames and archives the current chat through palette commands', async () => {
		const { connector, history } = setup( {
			sites: [ site( { running: true } ) ],
			signedIn: true,
			sessions: [ chat( { id: 'palette-chat', title: 'Working chat' } ) ],
		} );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/palette-chat' ) );
		await paletteCommand( 'Working chat', /^Working chat/ );
		await waitFor( () => expect( connector.getSession ).toHaveBeenCalledWith( 'palette-chat' ) );
		await paletteCommand( 'pin chat', /^Pin chat/ );
		await screen.findByRole( 'group', { name: 'Pinned' } );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarPins ).toContain( 'chat:palette-chat' )
		);
		await paletteCommand( 'rename chat', /^Rename chat/ );
		const dialog = await screen.findByRole( 'dialog', { name: 'Rename chat' } );
		fireEvent.change( within( dialog ).getByRole( 'textbox', { name: 'Chat title' } ), {
			target: { value: 'Updated chat' },
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'palette-chat', {
				title: 'Updated chat',
			} )
		);
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await paletteCommand( 'archive chat', /^Archive chat/ );
		const confirmation = await screen.findByRole( 'dialog', { name: 'Archive chat?' } );
		fireEvent.click( within( confirmation ).getByRole( 'button', { name: 'Archive' } ) );
		await waitFor( () =>
			expect( connector.updateSessionMetadata ).toHaveBeenCalledWith( 'palette-chat', {
				archived: true,
			} )
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'group', { name: 'Pinned' } ) ).not.toBeInTheDocument()
		);
	} );

	it( 'opens Intensity settings from the palette and focuses its slider', async () => {
		setup();
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await openPalette();
		search( 'Intensity' );
		fireEvent.click( await screen.findByRole( 'option', { name: 'Tint intensity' } ) );
		await screen.findByRole( 'dialog', { name: 'Settings' } );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Tint intensity', { selector: 'input' } ) ).toHaveFocus()
		);
	} );

	it.each( [ 'light', 'dark' ] as const )(
		'toggles from the rendered %s theme with one palette command',
		async ( scheme ) => {
			const { connector } = setup( { preferences: { colorScheme: scheme } as never } );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			await openPalette();
			search( scheme + ' mode' );
			fireEvent.keyDown( input(), { key: 'Enter' } );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledExactlyOnceWith(
					{ colorScheme: scheme === 'dark' ? 'light' : 'dark' },
					undefined
				)
			);
		}
	);
} );

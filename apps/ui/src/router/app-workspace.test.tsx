import { remoteChatMembers } from '@studio/agent/protocol/sessions/chat-members';
import { composerText, setComposerText } from '@/test/composer-input';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts, resetAppMessagesForTests } from '@/data/app-messages';
import {
	NARROW_WORKSPACE_QUERY,
	SITE_CHAT_HIDDEN_STORAGE_KEY,
	LEGACY_PANEL_LAYOUT_STORAGE_KEY,
} from '@/data/resizable-panels';
import { siteThumbnailQueryKey } from '@/data/queries/use-site-thumbnail';
import { setCommandPaletteOpen } from '@/data/use-command-palette';
import {
	changeAnnotation,
	removeAnnotations,
	getSiteAnnotations,
	pickAnnotation,
	setAnnotating,
	stageAnnotations,
} from '@/features/annotations';
import { clearComposerDrafts } from '@/features/composer';
import {
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
	type FakeConnectorInitialState,
	type FakeConnectorState,
} from '@/test/fake-connector';
import { mockNarrowWorkspace, renderApp } from '@/test/render';
import type { AiSessionSummary, Connector, SessionEntry, SiteDetails } from '@/data/core';

const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
let createdChats = 0;

function site( overrides: Partial< SiteDetails > = {} ) {
	return makeSite( { id: 'one', path: '/sites/my-site', ...overrides } );
}

function chat( overrides: Partial< AiSessionSummary >, entries: SessionEntry[] = [] ) {
	return {
		summary: makeSession( {
			ownerSiteId: 'one',
			ownerSitePath: '/sites/my-site',
			updatedAt: new Date().toISOString(),
			firstPrompt: overrides.title,
			...overrides,
		} ),
		entries,
	};
}

const liveChat = chat( {
	id: 'live-chat',
	title: 'Live conversation',
	ownerSiteId: 'wpcom:123',
	ownerSitePath: undefined,
	ownerSiteName: 'Live site',
} );

// Signed in to an account with one WordPress.com site.
function withRemoteSite(
	sessions: ReturnType< typeof chat >[] = [],
	name = 'Live site',
	visibility?: SiteDetails[ 'liveVisibility' ],
	isPressable = false,
	hostingFeatures = true,
	agents?: SiteDetails[ 'agents' ],
	isPreview = false
) {
	return {
		signedIn: true,
		sessions,
		overrides: {
			listAccountSites: async ( provider: string ) =>
				( provider === 'wpcom'
					? [
							{
								id: 123,
								inSidebar: true,
								preview: isPreview ? { expired: false } : undefined,
								url: 'https://example.test',
								name,
								syncSupport: 'syncable',
								visibility,
								isPressable,
								hostingFeatures,
								agents,
							},
					  ]
					: [] ) as never,
		},
	};
}

function prompt( text: string ) {
	return {
		type: 'custom',
		customType: 'studio.user_prompt',
		id: 'message',
		parentId: null,
		timestamp: new Date().toISOString(),
		data: { source: 'prompt', text },
	} as unknown as SessionEntry;
}

function setup( {
	sites = [ site() ],
	signedIn = false,
	path,
	overrides,
	...state
}: {
	sites?: SiteDetails[];
	signedIn?: boolean;
	path?: string;
	overrides?: Partial< Connector >;
} & FakeConnectorInitialState = {} ) {
	const connector = createFakeConnector(
		{
			sites,
			user: signedIn ? TEST_USER : null,
			...state,
			preferences: {
				autoCollapseSites: false,
				...state.preferences,
			} as FakeConnectorState[ 'preferences' ],
		},
		overrides
	);
	// Drafts outlive a render, keyed by chat id, so every chat gets a fresh one.
	connector.createSession.mockImplementation( async ( siteId, remoteSite ) => {
		const owner = connector.state.sites.find( ( entry ) => entry.id === siteId );
		const summary = makeSession( {
			id: `chat-${ ++createdChats }`,
			ownerSiteId: remoteSite?.id ?? owner?.id,
			ownerSitePath: owner?.path,
			ownerSiteName: remoteSite?.name ?? owner?.name,
		} );
		const entries: SessionEntry[] = remoteSite
			? [
					{
						type: 'custom',
						id: 'agent-choice',
						parentId: null,
						timestamp: summary.createdAt,
						customType: 'studio.chat_members',
						data: {
							members: remoteChatMembers(
								remoteSite.id,
								remoteSite.siteAgent,
								remoteSite.responders
							),
						},
					},
			  ]
			: [];
		connector.state.sessions = [ ...connector.state.sessions, { summary, entries } ];
		return summary;
	} );
	const view = renderApp( { connector, path } );
	const refreshSessions = async ( sessions: ReturnType< typeof chat >[] ) => {
		connector.state.sessions = [ ...connector.state.sessions, ...sessions ];
		await act( () => view.queryClient.invalidateQueries( { queryKey: [ 'sessions' ] } ) );
	};
	return { ...view, refreshSessions };
}

const composer = () => screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } );
const findComposer = () => screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );

async function startFromComposer() {
	fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
	fireEvent.click( await screen.findByRole( 'option', { name: 'Start site' } ) );
}

async function paletteCommand( query: string ) {
	fireEvent.keyDown( document, { code: 'KeyK', key: 'k', metaKey: isApple, ctrlKey: ! isApple } );
	fireEvent.change( await screen.findByLabelText( 'Search commands' ), {
		target: { value: query },
	} );
	fireEvent.click( await screen.findByRole( 'option', { name: new RegExp( `^${ query }` ) } ) );
	await waitFor( () =>
		expect( screen.queryByLabelText( 'Search commands' ) ).not.toBeInTheDocument()
	);
}

async function chooseWorkspaceLayout( name: 'Chat' | 'Split view' | 'Panel' ) {
	const toggle = await screen.findByRole( 'button', { name: /^(Show|Hide) panel$/ } );
	const layout = toggle.getAttribute( 'data-workspace-layout' );
	if ( name === 'Chat' ) {
		if ( layout !== 'chat' ) fireEvent.click( toggle );
		return;
	}
	if ( layout === 'chat' ) fireEvent.click( toggle );
	const full = name === 'Panel';
	const button = screen.getByRole( 'button', { name: /^(Expand panel|Show chat)$/ } );
	if ( button.getAttribute( 'aria-label' ) === ( full ? 'Expand panel' : 'Show chat' ) )
		fireEvent.click( button );
}

function getLayoutControl( layout: 'chat' | 'split' | 'panel' ) {
	const control = screen.getByRole( 'button', { name: /^(Show|Hide) panel$/ } );
	expect( control ).toHaveAttribute( 'data-workspace-layout', layout );
	return control;
}

async function findLayoutControl( layout: 'chat' | 'split' | 'panel' ) {
	await waitFor( () =>
		expect( screen.getByRole( 'button', { name: /^(Show|Hide) panel$/ } ) ).toHaveAttribute(
			'data-workspace-layout',
			layout
		)
	);
	return getLayoutControl( layout );
}

async function setChatFullscreen( fullscreen: boolean ) {
	await screen.findByRole( 'button', { name: /^(Show|Hide) panel$/ } );
	await chooseWorkspaceLayout( fullscreen ? 'Panel' : 'Split view' );
}

async function waitForFullscreen( fullscreen: boolean ) {
	await waitFor( () => {
		const input = screen.getByRole( 'combobox', {
			name: 'Message WordPress Studio',
			hidden: true,
		} );
		expect( !! input.closest( '[aria-hidden="true"]' ) ).toBe( fullscreen );
	} );
	return findLayoutControl( fullscreen ? 'panel' : 'split' );
}

function desktopPreview() {
	vi.spyOn( navigator, 'userAgent', 'get' ).mockReturnValue( 'Electron/38.0.0' );
}
async function readyPreviewPage() {
	await waitFor( () => expect( document.querySelector( 'webview' ) ).not.toBeNull() );
	const webview = document.querySelector( 'webview' )!;
	Object.assign( webview, {
		executeJavaScript: vi.fn( async () => '' ),
		getWebContentsId: () => 42,
		loadURL: vi.fn( async () => {} ),
		reload: vi.fn(),
	} );
	await act( async () => {
		fireEvent( webview, new Event( 'dom-ready' ) );
	} );
}

beforeEach( () => {
	clearComposerDrafts();
	localStorage.clear();
	resetAppMessagesForTests();
} );

afterEach( () => {
	vi.restoreAllMocks();
	act( () => setCommandPaletteOpen( false ) );
} );

describe( 'Studio workspace', () => {
	it.each( [
		[ 'MacIntel', { metaKey: true } ],
		[ 'Win32', { ctrlKey: true } ],
	] as const )(
		'opens Keyboard settings with the primary slash shortcut on %s',
		async ( platform, modifier ) => {
			vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( platform );
			const { history } = setup( { path: '/sites/one/new' } );
			fireEvent.keyDown( await findComposer(), { key: '/', code: 'Slash', ...modifier } );
			await waitFor( () => expect( history.location.search ).toContain( 'settings=keyboard' ) );
		}
	);

	it( 'asks for a provider before entering annotations and preserves notes when opening provider settings', async () => {
		desktopPreview();
		const { history, connector } = setup( {
			sites: [ site( { running: true } ) ],
			path: '/sites/one/new',
			overrides: {
				authenticate: async () => {},
				capabilities: {
					nativeFolderPicker: true,
					studioLogs: true,
					loopbackSignIn: true,
					localMachine: true,
					globalSkills: true,
				},
			},
		} );
		await findComposer();
		await chooseWorkspaceLayout( 'Split view' );
		await readyPreviewPage();
		act( () => {
			const id = pickAnnotation( 'one', { selector: 'h1', tag: 'h1', path: '/' } )!;
			changeAnnotation( 'one', id, { comment: 'Make this heading larger' } );
			stageAnnotations( 'one', [ id ], true );
			setAnnotating( 'one', false );
		} );
		try {
			const annotate = screen.getByRole( 'button', { name: 'Annotate' } );
			await waitFor( () => expect( annotate ).toBeEnabled() );
			fireEvent.click( annotate );

			const dialog = await screen.findByRole( 'dialog', { name: 'Put your feedback to work' } );
			const accountAction = within( dialog ).getByRole( 'button', {
				name: 'Log in or create account',
			} );
			fireEvent.click( accountAction );
			await waitFor( () =>
				expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
					false,
					'assistant_tab',
					expect.objectContaining( { placement: 'annotation', account_choice: 'browser' } )
				)
			);
			expect( dialog ).toBeVisible();
			expect( connector.createSession ).not.toHaveBeenCalled();
			expect( getSiteAnnotations( 'one' ).notes[ 0 ].comment ).toBe( 'Make this heading larger' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Choose a different provider' } ) );
			await waitFor( () => expect( history.location.search ).toContain( 'settings=providers' ) );
			expect( getSiteAnnotations( 'one' ).notes ).toHaveLength( 1 );
		} finally {
			act( () => {
				removeAnnotations(
					'one',
					getSiteAnnotations( 'one' ).notes.map( ( note ) => note.id )
				);
				setAnnotating( 'one', false );
			} );
		}
	} );

	it.each( [ 'Split view', 'Panel' ] as const )(
		'enters annotation mode from %s with preview visible',
		async ( layout ) => {
			desktopPreview();
			const { connector } = setup( {
				sites: [ site( { running: true } ) ],
				signedIn: true,
				path: '/sites/one/new',
				preferences: { ...createFakeConnector().state.preferences, openChatOnSiteStart: false },
			} );
			await findComposer();
			await chooseWorkspaceLayout( layout );
			await readyPreviewPage();
			try {
				fireEvent.click( screen.getByRole( 'button', { name: 'Annotate' } ) );
				expect( connector.startSite ).not.toHaveBeenCalled();
				await findLayoutControl( layout === 'Panel' ? 'panel' : 'split' );
				expect( getSiteAnnotations( 'one' ).active ).toBe( true );
			} finally {
				act( () => setAnnotating( 'one', false ) );
			}
		}
	);

	it( 'opens annotation mode when editing a note from the composer chip', async () => {
		desktopPreview();
		setup( { signedIn: true, path: '/sites/one/new', sites: [ site( { running: true } ) ] } );
		await findComposer();
		let id = '';
		act( () => {
			setAnnotating( 'one', true );
			id = pickAnnotation( 'one', { selector: 'h1', path: '/' } )!;
			changeAnnotation( 'one', id, { comment: 'Review this heading' } );
			stageAnnotations( 'one', [ id ], true );
			setAnnotating( 'one', false );
		} );
		try {
			fireEvent.click( await screen.findByRole( 'button', { name: '1 annotation' } ) );

			await waitFor( () => expect( getSiteAnnotations( 'one' ).active ).toBe( true ) );
			await findLayoutControl( 'split' );
			expect( getSiteAnnotations( 'one' ).editingId ).toBe( id );
		} finally {
			act( () => {
				removeAnnotations( 'one', [ id ] );
				setAnnotating( 'one', false );
			} );
		}
	} );

	it.each( [ 'site', 'play' ] )(
		'opens a stopped site from %s without resuming a conversation',
		async ( action ) => {
			const { connector, history } = setup( {
				signedIn: true,
				sites: [ site(), site( { id: 'two', name: 'Other site', path: '/sites/other' } ) ],
				sessions: [
					chat( { id: 'previous', ownerSiteId: 'two', title: 'Previous conversation' }, [
						prompt( 'Old message' ),
					] ),
				],
				path: '/sites/one/new',
			} );
			await findComposer();
			fireEvent.click(
				screen.getByRole( 'button', {
					name: action === 'site' ? 'Other site' : 'Start Other site',
				} )
			);
			await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two/new' ) );
			expect( composerText( await findComposer() ) ).toBe( '' );
			expect( screen.queryByText( 'Old message' ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'button', { name: 'New chat' } ) ).not.toBeInTheDocument();
			expect( connector.createSession ).not.toHaveBeenCalled();
			if ( action === 'play' ) {
				await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
				expect( composer() ).toBeVisible();
			}
			fireEvent.click(
				within( screen.getByRole( 'group', { name: 'Sites' } ) ).getByRole( 'button', {
					name: 'Previous conversation',
				} )
			);
			expect( await screen.findByText( 'Old message' ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/previous' ) );
			expect( composerText( await findComposer() ) ).toBe( '' );
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it( 'resumes an unfinished file attachment only in its original draft after navigation', async () => {
		const { connector, history } = setup( {
			signedIn: true,
			sites: [ site(), site( { id: 'two', name: 'Other site' } ) ],
		} );
		connector.getFilePath.mockReturnValueOnce( new Promise( () => {} ) );
		await findComposer();
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'notes' ], 'draft.txt', { type: 'text/plain' } ) ] },
		} );
		await screen.findByRole( 'button', { name: 'Cancel attaching draft.txt' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () =>
			expect( composer() ).toHaveAttribute( 'aria-placeholder', 'Work with Other site' )
		);
		expect( screen.queryByText( 'draft.txt' ) ).not.toBeInTheDocument();
		await act( () => history.back() );
		expect( await screen.findByRole( 'button', { name: 'Preview draft.txt' } ) ).toBeVisible();
	} );

	it( 'preserves each site’s text and attachments without listing unsent chats', async () => {
		const { connector } = setup( {
			signedIn: true,
			sites: [ site(), site( { id: 'two', name: 'Other site' } ) ],
		} );
		setComposerText( await findComposer(), 'Draft for my site' );
		fireEvent.change( document.querySelector( 'input[type="file"][multiple]' )!, {
			target: { files: [ new File( [ 'notes' ], 'draft.txt', { type: 'text/plain' } ) ] },
		} );
		await screen.findByText( 'draft.txt' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () => expect( composerText( composer() ) ).toBe( '' ) );
		setComposerText( composer(), 'Draft for other site' );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		await waitFor( () => expect( composerText( composer() ) ).toBe( 'Draft for my site' ) );
		expect( screen.getByText( 'draft.txt' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () => expect( composerText( composer() ) ).toBe( 'Draft for other site' ) );
		expect( screen.queryByText( 'draft.txt' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'New chat' } ) ).not.toBeInTheDocument();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'leaves the draft workspace when its site is deleted', async () => {
		const { connector, queryClient, history } = setup( { signedIn: true } );
		await findComposer();
		connector.state.sites = [];
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'sites' ] } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites' ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'restores a failed first message after switching sites and reuses its session on retry', async () => {
		const { connector } = setup( {
			signedIn: true,
			sites: [ site(), site( { id: 'two', name: 'Other site' } ) ],
		} );
		let rejectSend!: ( error: Error ) => void;
		connector.continueSession.mockImplementationOnce(
			() =>
				new Promise( ( _resolve, reject ) => {
					rejectSend = reject;
				} )
		);
		setComposerText( await findComposer(), 'Keep my failed message' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () =>
			expect( composer() ).toHaveAttribute( 'aria-placeholder', 'Work with Other site' )
		);
		await act( async () => rejectSend( new Error( 'Send failed' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getByText( 'Keep my failed message' ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'New chat' } ) ).not.toBeInTheDocument();
		fireEvent.click( within( queue ).getByRole( 'button', { name: 'Steer' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.createSession ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'lists a chat after its first message and leaves a fresh site draft', async () => {
		const { connector, history } = setup( { signedIn: true } );
		connector.continueSession.mockImplementation( async ( sessionId, text ) => {
			connector.state.sessions.find(
				( session ) => session.summary.id === sessionId
			)!.summary.firstPrompt = text;
			return { runId: 'gallery-run' };
		} );
		setComposerText( await findComposer(), 'Build a gallery' );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( screen.queryByRole( 'button', { name: /Build a gallery/ } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		expect(
			await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: /Build a gallery/,
			} )
		).toBeVisible();
		expect( connector.createSession ).toHaveBeenCalledTimes( 1 );
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		expect( composerText( await findComposer() ) ).toBe( '' );
		expect( connector.createSession ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'applies the composer confirmation choice to the first turn and keeps it with that chat', async () => {
		const { connector, history } = setup( { signedIn: true, path: '/sites/one/new' } );
		connector.continueSession.mockImplementation( async ( sessionId, text ) => {
			const session = await connector.getSession( sessionId );
			expect( session.summary.skipConfirmations ).toBe( true );
			session.summary.firstPrompt = text;
			return { runId: 'chat-confirmations-run' };
		} );

		const input = await findComposer();
		setComposerText( input, '/auto' );
		await screen.findByRole( 'option', { name: 'Changes: Approve for me' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () =>
			expect( getVisibleToasts().map( ( item ) => item.title ) ).toContain(
				'This chat now uses “Approve for me”'
			)
		);
		expect( connector.continueSession ).not.toHaveBeenCalled();
		expect( connector.createSession ).not.toHaveBeenCalled();

		setComposerText( input, 'Describe this site' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		const id = history.location.pathname.split( '/' ).at( -1 )!;
		expect( ( await connector.getSession( id ) ).summary.skipConfirmations ).toBe( true );
		expect( ( await connector.getUserPreferences() ).agentAutoMode ).toBe( false );
		expect( screen.queryByRole( 'button', { name: 'Remove Auto' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		expect(
			await screen.findByRole( 'option', { name: 'Changes: Ask for approval' } )
		).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );

		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		expect(
			await screen.findByRole( 'option', { name: 'Changes: Approve for me' } )
		).toBeVisible();
	} );

	it( 'centers notices only while chat is the sole workspace pane', async () => {
		setup( { path: '/sites/one/new', sites: [ site( { running: true } ) ] } );
		const notices = await screen.findByRole( 'region', { name: 'Notifications' } );
		for ( const layout of [ 'Chat', 'Split view', 'Panel', 'Chat' ] as const ) {
			await chooseWorkspaceLayout( layout );
			await waitFor( () =>
				expect( notices.parentElement ).toHaveAttribute(
					'data-placement',
					layout === 'Chat' ? 'top-center' : 'bottom-end'
				)
			);
		}
	} );

	it( 'keeps the Share control available while authentication is loading', async () => {
		const { connector } = setup( { sites: [ site( { running: true } ) ] } );
		connector.getAuthUser.mockImplementation( () => new Promise( () => {} ) );
		expect( await screen.findByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
	} );

	it( 'keeps Publish available through account changes and lets signed-out users choose a destination', async () => {
		const { connector, queryClient } = setup( { sites: [ site( { running: true } ) ] } );
		expect( await screen.findByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Publish…' } ) );
		const panel = await screen.findByRole( 'dialog', { name: 'Publish' } );
		expect( await within( panel ).findByRole( 'combobox', { name: 'Destination' } ) ).toBeVisible();
		expect( connector.authenticate ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Publish…' } ) );
		await waitFor( () => expect( panel ).not.toBeInTheDocument() );
		connector.state.user = TEST_USER;
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'auth-user' ] } ) );
		expect( await screen.findByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		connector.state.user = null;
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'auth-user' ] } ) );
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
	} );

	it.each( [ 'Chat', 'Split view' ] as const )(
		'opens Publish from the site menu without changing the %s layout',
		async ( layout ) => {
			const { connector } = setup( {
				path: '/sites/one/new',
				sites: [ site( { running: true } ) ],
			} );
			await chooseWorkspaceLayout( layout );
			await findLayoutControl( layout === 'Chat' ? 'chat' : 'split' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Publish' } ) );
			expect( await screen.findByRole( 'dialog', { name: 'Publish' } ) ).toBeVisible();
			expect( getLayoutControl( layout === 'Chat' ? 'chat' : 'split' ) ).toBeVisible();
			expect( connector.publishPreviewSite ).not.toHaveBeenCalled();
		}
	);

	it( 'opens Publish for another site without reopening its hidden preview', async () => {
		const { history } = setup( {
			path: '/sites/one/new',
			sites: [
				site( { running: true } ),
				site( { id: 'two', name: 'Other site', running: true } ),
			],
		} );
		await findComposer();
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two/new' ) );
		await chooseWorkspaceLayout( 'Chat' );
		await findLayoutControl( 'chat' );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Other site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two/new' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Publish…' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish' } ) ).toBeVisible();
		expect( getLayoutControl( 'chat' ) ).toBeVisible();
	} );

	it( 'opens Publish from the sidebar for the last previewed site in a standalone chat', async () => {
		const { history, user } = setup( {
			path: '/sites/one/new',
			sites: [ site( { running: true } ) ],
			sessions: [
				chat( {
					id: 'standalone-chat',
					title: 'Standalone chat',
					ownerSiteId: undefined,
					ownerSitePath: undefined,
				} ),
			],
		} );
		await findLayoutControl( 'split' );

		await user.click( await screen.findByRole( 'button', { name: 'Standalone chat' } ) );
		await waitFor( () => {
			expect( history.location.pathname ).toBe( '/sessions/standalone-chat' );
			expect( screen.queryByRole( 'button', { name: 'Publish…' } ) ).not.toBeInTheDocument();
		} );

		await user.click( screen.getByRole( 'button', { name: 'Actions for My site' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Publish' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish' } ) ).toBeVisible();
		expect( history.location.pathname ).toBe( '/sites/one/new' );
	} );

	it( 'keeps an established header during a background site refresh', async () => {
		const { connector, queryClient } = setup( { sites: [ site( { running: true } ) ] } );
		const share = await screen.findByRole( 'button', { name: 'Publish…' } );
		const address = await screen.findByRole( 'textbox', { name: 'Address' } );
		let finish!: ( sites: SiteDetails[] ) => void;
		connector.getSites.mockImplementationOnce(
			() =>
				new Promise( ( resolve ) => {
					finish = resolve;
				} )
		);
		act( () => {
			void queryClient.invalidateQueries( { queryKey: [ 'sites' ] } );
		} );
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBe( share );
		expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toBe( address );
		await act( async () => finish( [ site( { running: true } ) ] ) );
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBe( share );
	} );

	it( 'allows manual startup while offline', async () => {
		const online = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		try {
			const { connector } = setup( { signedIn: true } );
			await screen.findByText( 'You’re offline.' );
			expect( composer() ).toBeEnabled();
			fireEvent.click( screen.getByRole( 'button', { name: 'Start My site' } ) );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			fireEvent.load( document.querySelector( 'iframe' )! );
			await screen.findByRole( 'complementary', { name: 'Panel' } );
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
		} finally {
			online.mockRestore();
		}
	} );

	it( 'allows manual startup when AI credits are exhausted', async () => {
		const { connector } = setup( { signedIn: true } );
		connector.getStudioAssistantQuota.mockResolvedValue( {
			costUsage: 0,
			costCap: 500000,
			costResetDate: '',
			emailVerified: true,
			hasPaymentMethod: true,
			studioCodeAiHasAccess: true,
			studioCodeAiAccess: 'granted',
			allowanceRemaining: 0,
			purchasedRemaining: 0,
			purchasedAtTopUp: 0,
		} as never );
		await screen.findByText( 'You’re out of WordPress.com AI credits.' );
		expect( composer() ).toBeEnabled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Start My site' } ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		await screen.findByRole( 'complementary', { name: 'Panel' } );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
	} );

	it.each( [ 'thumbnail', 'composer' ] as const )(
		'reveals a hidden preview when starting with the %s',
		async ( control ) => {
			const { connector } = setup( {
				signedIn: true,
				path: '/sites/one/new',
				overrides: { getSiteThumbnail: async () => 'data:image/png;base64,eA==' },
			} );
			const input = await findComposer();
			expect( document.querySelector( '[data-workspace-layout="split"]' ) ).not.toBeInTheDocument();
			if ( control === 'thumbnail' ) {
				fireEvent.click( await screen.findByRole( 'button', { name: 'Start from preview' } ) );
			} else {
				await startFromComposer();
			}
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			fireEvent.load( document.querySelector( 'iframe' )! );
			expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
			expect( composer() ).toBe( input );
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it( 'opens the preview over chat when starting from the composer on a narrow screen', async () => {
		const matchMedia = window.matchMedia.bind( window );
		const mediaSpy = vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
			...matchMedia( query ),
			matches: query === NARROW_WORKSPACE_QUERY,
		} ) );
		try {
			const { connector } = setup( { signedIn: true, path: '/sites/one/new' } );
			await findComposer();
			await startFromComposer();
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			fireEvent.load( document.querySelector( 'iframe' )! );
			expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
			await waitFor( () =>
				expect(
					screen.queryByRole( 'combobox', { name: 'Message WordPress Studio' } )
				).not.toBeInTheDocument()
			);
			expect( screen.getByRole( 'tab', { name: 'Chat' } ) ).toBeVisible();
		} finally {
			mediaSpy.mockRestore();
		}
	} );

	it( 'uses the full-view startup preference when starting from its thumbnail', async () => {
		const { connector, history } = setup( {
			signedIn: true,
			path: '/sites/one/new',
			preferences: { openChatOnSiteStart: false } as FakeConnectorState[ 'preferences' ],
			overrides: { getSiteThumbnail: async () => 'data:image/png;base64,eA==' },
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Start from preview' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
		expect( history.location.pathname ).toBe( '/sites/one/new' );
		expect( await waitForFullscreen( true ) ).toBeVisible();
	} );

	it( 'keeps manual startup available when AI needs setup', async () => {
		setup();
		expect( await screen.findByRole( 'button', { name: 'Start My site' } ) ).toBeEnabled();
		expect( await findComposer() ).toBeEnabled();
		expect( document.querySelector( '[data-workspace-layout="split"]' ) ).not.toBeInTheDocument();
	} );

	it( 'shows the expiry date in the sidebar and the countdown on hover', async () => {
		const expiresAt = Date.now() + 29.5 * 86400000;
		const date = new Date( expiresAt ).toLocaleDateString( 'en', {
			month: 'short',
			day: 'numeric',
		} );
		const { user } = setup( {
			signedIn: true,
			preferences: { locale: 'en' },
			sites: [],
			overrides: {
				listAccountSites: async ( provider ) =>
					provider === 'wpcom'
						? ( [
								{
									id: 123,
									name: 'Bakery',
									url: 'https://bakery.example',
									syncSupport: 'syncable',
									inSidebar: true,
									preview: { expired: false, expiresAt },
								},
						  ] as never )
						: [],
			},
		} );
		const sites = await screen.findByRole( 'group', { name: 'Sites' } );
		const site = await within( sites ).findByRole( 'button', { name: 'Bakery' } );
		expect( site ).toHaveAccessibleDescription( `Expires ${ date }` );
		expect( within( sites ).getByText( `Expires ${ date }` ) ).toBeVisible();
		await user.hover( site );
		expect( await screen.findByText( 'Expires in 29 days' ) ).toBeVisible();
		expect( screen.queryByRole( 'img', { name: 'Site preview' } ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Preview · WordPress.com' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Choose a plan and launch' } )
		).not.toBeInTheDocument();
		await user.click( site );
		expect( await screen.findByRole( 'button', { name: 'Preview' } ) ).toHaveTextContent(
			/^Preview$/
		);
		expect( await findComposer() ).toBeVisible();
		expect( screen.queryByText( 'Edits apply directly to the preview.' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Edits here go live immediately.' ) ).not.toBeInTheDocument();
	} );

	it( 'omits the live edit warning in a new hosted-only chat', async () => {
		const remote = withRemoteSite( [ liveChat ] );
		setup( {
			...remote,
			sites: [],
			path: '/sessions/live-chat',
			overrides: {
				...remote.overrides,
				capabilities: {
					localMachine: false,
				} as Connector[ 'capabilities' ],
			},
		} );
		expect( await findComposer() ).toBeVisible();
		expect( await screen.findByRole( 'button', { name: 'Live site status' } ) ).toBeVisible();
		expect( screen.queryByText( 'Edits here go live immediately.' ) ).not.toBeInTheDocument();
	} );

	it( 'puts the notes on a live site’s preview in its chat’s composer', async () => {
		setup( { ...withRemoteSite( [ liveChat ] ), path: '/sessions/live-chat' } );
		await findComposer();
		let id = '';
		act( () => {
			id = pickAnnotation( 'wpcom:123', { selector: 'h1', path: '/' } )!;
			changeAnnotation( 'wpcom:123', id, { comment: 'Make the heading smaller' } );
			stageAnnotations( 'wpcom:123', [ id ], true );
		} );
		try {
			expect( await screen.findByRole( 'button', { name: '1 annotation' } ) ).toBeVisible();
		} finally {
			act( () => removeAnnotations( 'wpcom:123', [ id ] ) );
		}
	} );

	it( 'opens the selected site or chat from the narrow sidebar and keeps the live draft', async () => {
		const matchMedia = window.matchMedia.bind( window );
		vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
			...matchMedia( query ),
			matches: query === NARROW_WORKSPACE_QUERY || matchMedia( query ).matches,
		} ) );
		vi.spyOn( window, 'innerWidth', 'get' ).mockReturnValue( 390 );
		const { connector, history } = setup( {
			...withRemoteSite( [ liveChat ] ),
			path: '/sites/one/new',
		} );
		const openSidebar = async () => {
			fireEvent.click( await screen.findByRole( 'button', { name: 'Show sidebar' } ) );
			return within( await screen.findByRole( 'dialog', { name: 'Sidebar' } ) );
		};
		await findComposer();
		const sidebar = await openSidebar();
		fireEvent.click( await sidebar.findByRole( 'button', { name: 'Chats for Live site' } ) );
		const chats = within( await sidebar.findByRole( 'group', { name: 'Live site chats' } ) );
		expect( history.location.pathname ).toBe( '/sites/one/new' );
		fireEvent.click( chats.getByRole( 'button', { name: 'Live conversation' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
		await findComposer();
		fireEvent.click( ( await openSidebar() ).getByRole( 'button', { name: 'Live site' } ) );
		await screen.findByRole( 'tab', { name: 'Preview', selected: true } );
		expect( screen.getByRole( 'tab', { name: 'Chat', selected: false } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'tablist', { name: 'Preview tabs', hidden: true } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'New tab' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Hide panel' } ) ).not.toBeInTheDocument();
		const siteSidebar = await openSidebar();
		expect( siteSidebar.getByRole( 'button', { name: 'Live site' } ) ).toHaveAttribute(
			'aria-current',
			'page'
		);
		expect(
			siteSidebar.queryByRole( 'button', { name: 'New chat for Live site' } )
		).not.toBeInTheDocument();
		expect(
			siteSidebar.queryByRole( 'button', { name: 'Actions for Live site' } )
		).not.toBeInTheDocument();
		expect(
			siteSidebar.queryByRole( 'button', { name: 'Start My site' } )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Close sidebar' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Site menu for Live site' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'New chat' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/wpcom%3A123/new' ) );
		const draft = await findComposer();
		setComposerText( draft, 'Keep this draft' );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Preview' } ) );
		fireEvent.click( await screen.findByRole( 'tab', { name: 'Chat' } ) );
		expect( composerText( await findComposer() ) ).toBe( 'Keep this draft' );
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it( 'hides the live site notice once the chat has messages', async () => {
		setup( {
			...withRemoteSite( [ { ...liveChat, entries: [ prompt( 'Existing prompt' ) ] } ] ),
			path: '/sessions/live-chat',
		} );
		expect( await screen.findByText( 'Existing prompt' ) ).toBeVisible();
		expect( screen.queryByText( 'Edits here go live immediately.' ) ).not.toBeInTheDocument();
	} );

	it( 'distinguishes a preview from a live site in the sidebar, chat and status panel', async () => {
		setup( {
			...withRemoteSite( [ liveChat ], 'Neutral', undefined, false, true, undefined, true ),
			path: '/sessions/live-chat',
		} );
		expect( await findComposer() ).toBeVisible();
		expect( screen.queryByText( 'Edits here go live immediately.' ) ).not.toBeInTheDocument();
		const sidebar = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		expect( sidebar.getByRole( 'button', { name: 'Neutral' } ) ).toHaveAccessibleDescription(
			'Preview'
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Preview' } ) );
		expect( await screen.findByRole( 'button', { name: 'Copy link' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Live site status' } ) ).not.toBeInTheDocument();
	} );

	it( 'previews a live site’s chat at the site’s own address', async () => {
		const { connector, history } = setup( withRemoteSite( [ liveChat ] ) );
		await findComposer();
		fireEvent.click(
			await within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'Live site',
			} )
		);
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
		await waitFor( () =>
			expect( document.querySelector( 'iframe' ) ).toHaveAttribute(
				'src',
				'https://example.test/?iframe=true&preview=true'
			)
		);
		expect( composer() ).toBeVisible();
		const notice = screen.getByText( 'Edits here go live immediately.' );
		expect( notice ).toBeVisible();
		fireEvent.click(
			within( notice.closest( '[role="status"]' )! ).getByRole( 'button', { name: 'Close' } )
		);
		expect( notice ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Live site status' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Start site' } ) ).not.toBeInTheDocument();
		expect( connector.startSite ).not.toHaveBeenCalled();
		const tabs = within( screen.getByRole( 'tablist', { name: 'Preview tabs' } ) );
		expect( tabs.getAllByRole( 'tab' ) ).toHaveLength( 1 );
		fireEvent.click( screen.getByRole( 'button', { name: 'New tab' } ) );
		expect( tabs.getAllByRole( 'tab' ) ).toHaveLength( 2 );
		expect( tabs.getAllByRole( 'tab' )[ 1 ] ).toHaveAttribute( 'aria-selected', 'true' );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
	} );

	it( 'uses the hosted site actions and changes visibility from the Live panel', async () => {
		const liveSite = withRemoteSite( [ liveChat ] );
		const url = 'https://example.test';
		const { connector, user } = setup( {
			...liveSite,
			path: '/sessions/live-chat',
			overrides: {
				...liveSite.overrides,
				getSiteVisibility: async () => ( { url, visibility: 'coming-soon' } ),
				setSiteVisibility: async ( _provider, _id, visibility ) => ( { url, visibility } ),
			},
		} );
		const liveButton = await screen.findByRole( 'button', { name: 'Live site status' } );
		expect( connector.getSiteVisibility ).not.toHaveBeenCalled();
		await user.click( liveButton );
		const panel = within( await screen.findByRole( 'dialog', { name: 'Live site' } ) );
		await user.click( panel.getByRole( 'button', { name: 'Site actions' } ) );
		const menu = within( await screen.findByRole( 'menu', { name: 'Site actions' } ) );
		await user.click( menu.getByRole( 'menuitem', { name: 'Copy link' } ) );
		expect( connector.copyText ).toHaveBeenCalledWith( url );
		await user.click( menu.getByRole( 'menuitem', { name: 'Manage domains' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://my.wordpress.com/sites/example.test/domains'
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'menu', { name: 'Site actions' } ) ).not.toBeInTheDocument()
		);
		await user.click( panel.getByRole( 'button', { name: 'Site actions' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'View backups' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.com/backup/example.test'
		);

		const access = panel.getByRole( 'combobox', { name: 'Who can view' } );
		await waitFor( () => expect( access ).toHaveTextContent( 'Only you' ) );
		expect( connector.getSiteVisibility ).toHaveBeenCalledWith( 'wpcom', 123 );
		await user.click( access );
		await user.click( await screen.findByRole( 'option', { name: 'Everyone' } ) );
		expect( connector.setSiteVisibility ).toHaveBeenCalledExactlyOnceWith( 'wpcom', 123, 'public' );
		await waitFor( () => expect( access ).toHaveTextContent( 'Everyone' ) );
	} );

	it( 'connects to a live site when its chat opens, and again when the window comes back later', async () => {
		const { connector } = setup( {
			...withRemoteSite( [ liveChat ] ),
			path: '/sessions/live-chat',
		} );
		await waitFor( () =>
			expect( connector.connectLiveSite ).toHaveBeenCalledExactlyOnceWith( 'wpcom:123' )
		);
		act( () => void window.dispatchEvent( new Event( 'focus' ) ) );
		expect( connector.connectLiveSite ).toHaveBeenCalledOnce();
		const later = Date.now() + 61_000;
		const now = vi.spyOn( Date, 'now' ).mockReturnValue( later );
		try {
			act( () => void window.dispatchEvent( new Event( 'focus' ) ) );
		} finally {
			now.mockRestore();
		}
		expect( connector.connectLiveSite ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'doesn’t connect to a live site its chat can’t work on over SSH', async () => {
		const { connector } = setup( {
			...withRemoteSite( [ liveChat ], 'Live site', undefined, false, false ),
			path: '/sessions/live-chat',
		} );
		await findComposer();
		expect( connector.connectLiveSite ).not.toHaveBeenCalled();
	} );

	it( 'says a turn is connecting until it reaches the live site, then working', async () => {
		const chatWithPrompt = chat( liveChat.summary, [ prompt( 'Change the title' ) ] );
		const { connector } = setup( {
			...withRemoteSite( [ chatWithPrompt ] ),
			path: '/sessions/live-chat',
		} );
		await findComposer();
		const timestamp = new Date().toISOString();
		const emit = ( event: Parameters< typeof connector.emit< 'onAgentEvent' > >[ 1 ][ 'event' ] ) =>
			connector.emit( 'onAgentEvent', { sessionId: 'live-chat', runId: 'run', event } );
		act( () => {
			emit( { type: 'run.started', timestamp } );
			emit( { type: 'site.connecting', timestamp, connecting: true } );
		} );
		await screen.findByText( 'Connecting', { selector: '[data-turn-activity] *' } );
		expect( screen.queryByText( 'Working' ) ).not.toBeInTheDocument();
		act( () => emit( { type: 'site.connecting', timestamp, connecting: false } ) );
		expect( await screen.findByText( 'Working' ) ).toBeVisible();
		expect( screen.queryByText( 'Connecting' ) ).not.toBeInTheDocument();
	} );

	it( 'omits visibility controls for a Pressable site', async () => {
		const liveSite = withRemoteSite( [ liveChat ], 'Pressable site', undefined, true );
		const { connector, user } = setup( { ...liveSite, path: '/sessions/live-chat' } );
		await user.click( await screen.findByRole( 'button', { name: 'Live site status' } ) );
		const panel = within( await screen.findByRole( 'dialog', { name: 'Live site' } ) );
		expect( panel.getByRole( 'link', { name: 'Open example.test' } ) ).toBeVisible();
		expect( panel.queryByRole( 'combobox', { name: 'Who can view' } ) ).not.toBeInTheDocument();
		expect( connector.getSiteVisibility ).not.toHaveBeenCalled();
		await user.keyboard( '{Escape}' );
		await user.click( screen.getByRole( 'button', { name: 'Site menu for Pressable site' } ) );
		const menu = within( await screen.findByRole( 'menu', { name: 'Pressable site' } ) );
		expect( menu.getByRole( 'menuitem', { name: 'Open in Browser' } ) ).toBeVisible();
		expect( menu.queryByRole( 'menuitem', { name: 'Open Admin' } ) ).not.toBeInTheDocument();
		expect( menu.queryByRole( 'menuitem', { name: 'Open Dashboard' } ) ).not.toBeInTheDocument();
	} );

	it( 'moves a live site into a shared section from the header', async () => {
		const clients = { id: 'clients', name: 'Clients', siteIds: [ 'one' ] };
		const { connector, user } = setup( {
			...withRemoteSite( [ liveChat ] ),
			path: '/sessions/live-chat',
			preferences: { sidebarSections: [ clients ] },
		} );
		const header = await screen.findByRole( 'button', { name: 'Site menu for Live site' } );
		await user.click( header );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Move to' } ) );
		await user.click( await screen.findByRole( 'menuitemcheckbox', { name: 'Clients' } ) );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarSections ).toEqual( [
				{ ...clients, siteIds: [ 'one', 'wpcom:123' ] },
			] )
		);
		const section = within( screen.getByRole( 'group', { name: 'Clients' } ) );
		expect( section.getByRole( 'button', { name: 'My site' } ) ).toBeVisible();
		expect( section.getByRole( 'button', { name: 'Live site' } ) ).toBeVisible();
	} );

	it( 'shows public site details without a thumbnail', async () => {
		const { connector, user } = setup( withRemoteSite( [], 'Live site', 'public' ) );
		const group = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		const row = await group.findByRole( 'button', { name: 'Live site' } );
		await user.hover( row );
		expect( await screen.findByText( 'Live · WordPress.com' ) ).toBeVisible();
		expect( screen.getByText( 'example.test' ) ).toBeVisible();
		expect( screen.queryByRole( 'img', { name: 'Site preview' } ) ).not.toBeInTheDocument();
		expect( connector.getSiteThumbnail ).not.toHaveBeenCalledWith( 'wpcom:123' );
	} );

	it( 'shares live site actions across the header, context, and sidebar menus', async () => {
		const name = 'Live site';
		const { connector, user } = setup( {
			...withRemoteSite( [ liveChat ] ),
			path: '/sessions/live-chat',
		} );
		await chooseWorkspaceLayout( 'Split view' );
		const headerTrigger = screen.getByRole( 'button', { name: `Site menu for ${ name }` } );
		const sidebar = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		const sidebarTrigger = sidebar.getByRole( 'button', { name: `Actions for ${ name }` } );
		const menu = async () => within( await screen.findByRole( 'menu', { name } ) );
		const labels = async () =>
			( await menu() ).getAllByRole( 'menuitem' ).map( ( item ) => item.textContent );
		const shared = [
			'Open in Browser',
			'Open Dashboard',
			'Copy link',
			expect.stringMatching( /^Pin/ ),
			'Move to',
			expect.stringMatching( /^Rename/ ),
			'Remove',
		];

		await user.click( headerTrigger );
		expect( await labels() ).toEqual( [ 'New chat', ...shared ] );
		expect(
			( await menu() ).getByRole( 'menuitem', { name: 'Copy link' } ).nextElementSibling
		).toHaveRole( 'separator' );
		await user.keyboard( '{Escape}' );

		fireEvent.contextMenu( sidebar.getByRole( 'button', { name } ) );
		expect( await labels() ).toEqual( shared );
		await user.click( ( await menu() ).getByRole( 'menuitem', { name: 'Open in Browser' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith( 'https://example.test' );

		await user.click( sidebarTrigger );
		expect( await labels() ).toEqual( shared );
		await user.click( ( await menu() ).getByRole( 'menuitem', { name: 'Open Dashboard' } ) );
		expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
			'https://my.wordpress.com/sites/example.test'
		);
		expect( connector.startSite ).not.toHaveBeenCalled();

		await user.click( sidebarTrigger );
		const copy = ( await menu() ).getByRole( 'menuitem', { name: 'Copy link' } );
		await user.click( copy );
		expect( connector.copyText ).toHaveBeenCalledWith( 'https://example.test' );
		await waitFor( () =>
			expect( getVisibleToasts() ).toContainEqual(
				expect.objectContaining( { title: 'Link copied', intent: 'success' } )
			)
		);
		expect( copy ).toBeVisible();
		fireEvent.keyDown( copy, {
			code: 'KeyP',
			key: 'p',
			altKey: true,
			metaKey: isApple,
			ctrlKey: ! isApple,
		} );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarPins ).toEqual( [ 'site:wpcom:123' ] )
		);
	} );

	it( 'starts a live site’s new chat on the remote site', async () => {
		const { connector, history } = setup( withRemoteSite() );
		await findComposer();
		fireEvent.click(
			await within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'New chat for Live site',
			} )
		);
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:123/new' )
		);
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();
		setComposerText( input, 'Add a contact page' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.createSession ).toHaveBeenCalledWith( undefined, {
				id: 'wpcom:123',
				name: 'Live site',
				url: 'https://example.test',
			} )
		);
	} );

	it.each( [
		{ agent: 'Site agent', selection: { agentId: 'site-agent', name: 'Site agent' } },
		{ agent: 'Editor', selection: { agentId: 'editor', model: 'fast', name: 'Editor' } },
		{ agent: 'Reviewer', selection: { agentId: 'reviewer', model: 'fast', name: 'Reviewer' } },
		{ agent: 'Studio', selection: undefined },
		{
			agent: 'WordPress Studio, then Site agent',
			selection: { agentId: 'site-agent', name: 'Site agent', includeStudio: true },
		},
	] )( 'starts a live chat with $agent', async ( { agent, selection } ) => {
		const { connector, history, user } = setup( {
			...withRemoteSite( [], 'Live site', undefined, false, true, [
				{ id: 'site-agent', name: 'Site agent' },
				{
					id: 'editor',
					name: 'Editor',
					icon: 'data:image/png;base64,cG5n',
					defaultModel: 'careful',
					models: [
						{ id: 'fast', name: 'Fast' },
						{ id: 'careful', name: 'Careful' },
					],
				},
				{ id: 'reviewer', name: 'Reviewer', models: [ { id: 'fast', name: 'Fast' } ] },
			] ),
			path: '/sites/wpcom%3A123/new',
		} );
		const input = await findComposer();
		const picker = screen.getByRole( 'button', { name: 'Agent' } );
		expect( picker ).toHaveTextContent( 'Site agent' );
		expect( screen.queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
		await user.click( picker );
		const menu = within( await screen.findByRole( 'menu', { name: 'Choose an agent' } ) );
		expect( menu.getAllByRole( 'menuitemradio' ).map( ( item ) => item.textContent ) ).toEqual( [
			'Studio',
			'Site agent',
			'WordPress Studio, then Site agent',
			'Editor',
			'WordPress Studio, then Editor',
			'Reviewer',
			'WordPress Studio, then Reviewer',
		] );
		expect(
			menu.getByRole( 'menuitemradio', { name: 'Editor' } ).querySelector( 'img' )
		).toHaveAttribute( 'src', 'data:image/png;base64,cG5n' );
		await user.click( menu.getByRole( 'menuitemradio', { name: agent } ) );
		if ( agent === 'Editor' ) {
			const model = screen.getByRole( 'button', { name: 'Model' } );
			expect( model ).toHaveTextContent( 'Careful' );
			await user.click( model );
			const models = within( await screen.findByRole( 'menu', { name: 'Choose a model' } ) );
			expect( models.getAllByRole( 'menuitemradio' ).map( ( item ) => item.textContent ) ).toEqual(
				[ 'Fast', 'Careful' ]
			);
			await user.click( models.getByRole( 'menuitemradio', { name: 'Fast' } ) );
		} else if ( agent === 'Reviewer' ) {
			expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveTextContent( 'Fast' );
		} else if ( agent === 'Studio' ) {
			expect( await screen.findByRole( 'button', { name: 'Model' } ) ).toBeVisible();
		}
		setComposerText( input, 'Add a contact page' );
		await user.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.createSession ).toHaveBeenCalledExactlyOnceWith( undefined, {
				id: 'wpcom:123',
				name: 'Live site',
				url: 'https://example.test',
				...( selection ? { siteAgent: selection } : {} ),
			} )
		);
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		await waitFor( () => {
			const savedAgent = screen.getByRole( 'button', { name: 'Agent' } );
			expect( savedAgent ).toBeDisabled();
			expect( savedAgent ).toHaveTextContent( agent );
		} );
		if ( selection?.model ) {
			const savedModel = screen.getByRole( 'button', { name: 'Model' } );
			expect( savedModel ).toBeDisabled();
			expect( savedModel ).toHaveTextContent( 'Fast' );
		}
	} );

	it( 'asks for hosting features before a chat works on a WordPress.com site without them', async () => {
		const { connector } = setup( withRemoteSite( [], 'Live site', undefined, false, false ) );
		await findComposer();
		fireEvent.click(
			await within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'New chat for Live site',
			} )
		);
		expect( await screen.findByText( 'This site needs hosting features.' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Activate' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://my.wordpress.com/sites/example.test?activate-hosting=true'
		);
		setComposerText( await findComposer(), 'Build a site' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'enables hosting from the chat notice on a WordPress.com site that can have it', async () => {
		let initiated = false;
		let transferred = false;
		const remote = {
			id: 123,
			url: 'https://example.test',
			name: 'Live site',
			isPressable: false,
		};
		const { connector } = setup( {
			...withRemoteSite(),
			overrides: {
				listAccountSites: async ( provider: string ) =>
					( provider === 'wpcom'
						? [
								transferred
									? { ...remote, syncSupport: 'syncable', hostingFeatures: true }
									: { ...remote, syncSupport: 'needs-transfer', hostingFeatures: false },
						  ]
						: [] ) as never,
				activateRemoteSite: vi.fn( async ( _provider, _id, step ) => {
					if ( step === 'eligibility' ) return { step, eligible: true, errors: [], warnings: [] };
					if ( step === 'initiate' ) {
						initiated = true;
						return { step };
					}
					if ( ! initiated ) return { step, status: 'none' };
					transferred = true;
					return { step, status: 'completed' };
				} ) as Connector[ 'activateRemoteSite' ],
			},
		} );
		await findComposer();
		fireEvent.click(
			await within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'New chat for Live site',
			} )
		);
		expect( await screen.findByText( 'This site needs hosting features.' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Activate' } ) );
		const dialog = within(
			await screen.findByRole( 'alertdialog', { name: 'Activate hosting features for Live site?' } )
		);
		fireEvent.click( dialog.getByRole( 'button', { name: 'Activate hosting features' } ) );
		await waitFor( () =>
			expect(
				screen.queryByText( /needs hosting features|Activating hosting|Finishing setup/ )
			).not.toBeInTheDocument()
		);
		expect( connector.activateRemoteSite ).toHaveBeenCalledWith( 'wpcom', 123, 'initiate' );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		setComposerText( await findComposer(), 'Build a site' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( connector.createSession ).toHaveBeenCalled() );
	} );

	it( 'shows both site types and exposes the type as an accessible description', async () => {
		setup( withRemoteSite() );
		const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		expect( await sites.findByRole( 'button', { name: 'My site' } ) ).toHaveAccessibleDescription(
			'Local site'
		);
		expect( await sites.findByRole( 'button', { name: 'Live site' } ) ).toHaveAccessibleDescription(
			'Live site'
		);
		expect( screen.queryByRole( 'tablist', { name: 'Sites to show' } ) ).not.toBeInTheDocument();
	} );

	it( 'offers shared actions on mixed site selections without a bulk delete action', async () => {
		setup( withRemoteSite() );
		const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		const local = await sites.findByRole( 'button', { name: 'My site' } );
		const live = await sites.findByRole( 'button', { name: 'Live site' } );
		fireEvent.click( local, { metaKey: true } );
		fireEvent.click( live, { metaKey: true } );
		fireEvent.contextMenu( local );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( menu.getByRole( 'menuitem', { name: 'Move to' } ) ).toBeVisible();
		expect( menu.getByRole( 'menuitem', { name: 'Pin' } ) ).toBeVisible();
		expect( menu.queryByRole( 'menuitem', { name: /Delete/ } ) ).not.toBeInTheDocument();
	} );

	it( 'removes an SSH server from the sidebar', async () => {
		const server = {
			id: 'deploy@acme.test:/srv/www',
			name: 'Acme',
			url: 'https://acme.test',
			contentDir: '/srv/www/wp-content',
		};
		const { connector } = setup( {
			...withRemoteSite(),
			overrides: {
				listAccountSites: async ( provider: string ) =>
					( provider === 'ssh' ? [ server ] : [] ) as never,
			},
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Acme' } ) );
		expect( screen.queryByRole( 'menuitem', { name: 'Open Dashboard' } ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Remove' } ) );
		const dialog = await screen.findByRole( 'alertdialog', {
			name: 'Remove Acme from the sidebar?',
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Remove' } ) );
		await waitFor( () =>
			expect( connector.removeRemoteSite ).toHaveBeenCalledWith( 'ssh', server.id )
		);
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
	} );

	it.each( [ undefined, 'clients' ] )(
		'adds a live server from Existing site to %s',
		async ( sectionId ) => {
			const server = {
				id: 'deploy@acme.test:/srv/www',
				name: 'Acme',
				url: 'https://acme.test',
				contentDir: '/srv/www/wp-content',
			};
			const { connector, history } = setup( {
				...withRemoteSite(),
				preferences: sectionId
					? { sidebarSections: [ { id: sectionId, name: 'Clients', siteIds: [] } ] }
					: {},
			} );
			connector.runSitesAction.mockResolvedValue( [ { name: 'acme' } ] );
			connector.resolveRemoteSite.mockResolvedValue( server );
			connector.addRemoteSite.mockImplementation( async () => {
				connector.listAccountSites.mockImplementation(
					async ( provider ) =>
						( provider === 'ssh'
							? [ server ]
							: [ { id: 123, url: 'https://example.test', name: 'Live site' } ] ) as never
				);
			} );
			fireEvent.click(
				await screen.findByRole( 'button', {
					name: sectionId ? 'Add site to Clients' : 'Add site',
				} )
			);
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			fireEvent.click( within( dialog ).getByRole( 'tab', { name: 'Existing site' } ) );
			fireEvent.click( await within( dialog ).findByRole( 'button', { name: 'Use SSH…' } ) );
			fireEvent.click( within( dialog ).getByRole( 'combobox', { name: 'Host' } ) );
			const host = await screen.findByRole( 'option', { name: 'acme' } );
			fireEvent.pointerDown( host, { pointerType: 'mouse' } );
			fireEvent.click( host );
			fireEvent.change( within( dialog ).getByRole( 'textbox', { name: 'WordPress folder' } ), {
				target: { value: '/srv/www' },
			} );
			fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Find site' } ) );
			fireEvent.click(
				await within( dialog ).findByRole( 'button', { name: 'Work on live site' } )
			);
			await waitFor( () =>
				expect( decodeURIComponent( history.location.pathname ) ).toBe(
					`/sites/ssh:${ server.id }/new`
				)
			);
			expect( connector.addRemoteSite ).toHaveBeenCalledWith( 'ssh', server );
			expect( connector.createSite ).not.toHaveBeenCalled();
			expect( connector.pullSite ).not.toHaveBeenCalled();
			const group = await screen.findByRole( 'group', { name: sectionId ? 'Clients' : 'Sites' } );
			expect( await within( group ).findByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
		}
	);

	it( 'keeps both site types in the sidebar going back and forward', async () => {
		const { history } = setup( withRemoteSite( [ liveChat ] ) );
		const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		const initialPath = history.location.pathname;
		fireEvent.click( await sites.findByRole( 'button', { name: 'Live site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
		act( () => history.back() );
		await waitFor( () => expect( history.location.pathname ).toBe( initialPath ) );
		expect( sites.getByRole( 'button', { name: 'My site' } ) ).toBeVisible();
		expect( sites.getByRole( 'button', { name: 'Live site' } ) ).toBeVisible();
		act( () => history.forward() );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
		expect( sites.getByRole( 'button', { name: 'My site' } ) ).toBeVisible();
	} );

	it( 'keeps chat beside the preview after manual startup', async () => {
		const { connector } = setup( {
			signedIn: true,
			sites: [
				site( { running: true } ),
				site( { id: 'two', name: 'Stopped site', path: '/sites/stopped' } ),
			],
		} );
		await findComposer();
		await setChatFullscreen( true );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stopped site' } ) );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		const input = await findComposer();
		expect( input ).toBeVisible();
		setComposerText( input, 'Keep this draft' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Start Stopped site' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'two' ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		expect( composerText( await findComposer() ) ).toBe( 'Keep this draft' );
		expect( await findLayoutControl( 'split' ) ).toBeVisible();
	} );

	it.each( [ 'thumbnail', 'composer' ] as const )(
		'reveals the preview when starting from full-width chat using the %s',
		async ( control ) => {
			const { connector } = setup( {
				signedIn: true,
				path: '/sites/one/new',
				overrides: { getSiteThumbnail: async () => 'data:image/png;base64,eA==' },
			} );
			const input = await findComposer();
			await waitFor( () => expect( input ).toBeEnabled() );
			if ( control === 'thumbnail' ) setComposerText( input, 'Keep this draft' );
			let finishStart!: () => void;
			connector.startSite.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						finishStart = () => {
							connector.state.sites = [ site( { running: true } ) ];
							resolve();
						};
					} )
			);
			if ( control === 'thumbnail' ) {
				fireEvent.click( await screen.findByRole( 'button', { name: 'Start from preview' } ) );
			} else {
				await startFromComposer();
			}
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) ).not.toBeInTheDocument();
			expect( composer() ).toBeVisible();
			await act( async () => finishStart() );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			fireEvent.load( document.querySelector( 'iframe' )! );
			expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
			expect( screen.getByRole( 'complementary', { name: 'Panel' } ) ).toContainElement(
				document.querySelector( 'iframe' )
			);
			expect( composer() ).toBe( input );
			expect( composerText( input ) ).toBe( control === 'thumbnail' ? 'Keep this draft' : '' );
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it.each( [ '/sites/one', '/sites/one/new' ] )(
		'uses the full-view startup preference from %s',
		async ( path ) => {
			const { connector, history } = setup( {
				signedIn: true,
				path,
				preferences: { openChatOnSiteStart: false } as FakeConnectorState[ 'preferences' ],
				overrides: { getSiteThumbnail: async () => 'data:image/png;base64,eA==' },
			} );
			if ( path.endsWith( '/new' ) ) {
				await findComposer();
				act( () => connector.emit( 'onSetWorkspaceLayout', 'panel' ) );
			}
			const panel = await screen.findByRole( 'complementary', { name: 'Panel' } );
			let finishStart!: () => void;
			connector.startSite.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						finishStart = () => {
							connector.state.sites = [ site( { running: true } ) ];
							resolve();
						};
					} )
			);
			fireEvent.click( await within( panel ).findByRole( 'button', { name: 'Start site B' } ) );
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
			expect( getLayoutControl( 'panel' ) ).toBeVisible();
			await waitFor( () =>
				expect(
					screen.queryByRole( 'combobox', { name: 'Message WordPress Studio' } )
				).not.toBeInTheDocument()
			);
			expect( history.location.pathname ).toBe( '/sites/one/new' );
			await act( async () => finishStart() );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			fireEvent.load( document.querySelector( 'iframe' )! );
			expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
			expect( getLayoutControl( 'panel' ) ).toBeVisible();
			expect( panel ).toContainElement( document.querySelector( 'iframe' ) );
		}
	);

	it( 'offers only the header Start button in a narrow chat without a saved preview', async () => {
		mockNarrowWorkspace();
		const { connector, queryClient } = setup( { signedIn: true, path: '/sites/one/new' } );
		await findComposer();
		await waitFor( () =>
			expect( queryClient.getQueryData( siteThumbnailQueryKey( 'one' ) ) ).toBeNull()
		);

		const start = screen.getByRole( 'button', { name: 'Start site' } );
		expect( start.closest( '[data-site-header-actions]' ) ).not.toBeNull();
		fireEvent.click( start );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' ) );
	} );

	it.each( [ '/sites/one', '/sites/one/new' ] )(
		'shows one mobile view until the local site starts at %s',
		async ( path ) => {
			const matchMedia = window.matchMedia.bind( window );
			const media = vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
				...matchMedia( query ),
				matches: query === NARROW_WORKSPACE_QUERY || matchMedia( query ).matches,
			} ) );
			try {
				const { connector } = setup( {
					signedIn: true,
					path,
					overrides: { getSiteThumbnail: async () => 'data:image/png;base64,eA==' },
				} );
				const input = await findComposer();
				act( () => connector.emit( 'onTogglePanel' ) );
				expect(
					screen.queryByRole( 'tablist', { name: 'Workspace view' } )
				).not.toBeInTheDocument();
				expect( screen.queryByRole( 'group', { name: 'Project tools' } ) ).not.toBeInTheDocument();
				expect( await screen.findByRole( 'img', { name: 'Saved site preview' } ) ).toBeVisible();
				fireEvent.click( await screen.findByRole( 'button', { name: 'Start from preview' } ) );
				await waitFor( () =>
					expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' )
				);
				await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
				fireEvent.load( document.querySelector( 'iframe' )! );
				const showChat = await screen.findByRole( 'tab', { name: 'Chat' } );
				await waitFor( () => expect( input.closest( '[aria-hidden="true"]' ) ).not.toBeNull() );
				fireEvent.click( showChat );
				expect( await findComposer() ).toBe( input );
				expect( screen.getByRole( 'tab', { name: 'Chat', selected: true } ) ).toBeVisible();
				fireEvent.click( screen.getByRole( 'button', { name: 'Stop site' } ) );
				await screen.findByRole( 'button', { name: 'Start from preview' } );
				await waitFor( () =>
					expect(
						screen.queryByRole( 'tablist', { name: 'Workspace view' } )
					).not.toBeInTheDocument()
				);
			} finally {
				media.mockRestore();
			}
		}
	);

	it( 'keeps the chat draft while starting a site and recovering from a start failure', async () => {
		const { connector } = setup( { signedIn: true } );
		connector.startSite.mockRejectedValueOnce( new Error( 'Start failed' ) );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Keep this draft' );
		const createCalls = connector.createSession.mock.calls.length;
		fireEvent.click( screen.getByRole( 'button', { name: 'Start My site' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Start My site' } ) ).toBeEnabled()
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Start My site' } ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		expect( connector.createSession ).toHaveBeenCalledTimes( createCalls );
	} );

	it( 'leaves the new skill form for a new chat that starts with the create-skill command', async () => {
		const { history } = setup( {
			signedIn: true,
			sessions: [ chat( { id: 'skills-chat', title: 'Existing chat' } ) ],
			path: '/sessions/skills-chat?settings=site-skills',
		} );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( await within( settings ).findByRole( 'button', { name: 'Add skill' } ) );
		fireEvent.change( await within( settings ).findByRole( 'textbox', { name: 'Name' } ), {
			target: { value: 'Lookbook post' },
		} );
		fireEvent.click( within( settings ).getByRole( 'button', { name: 'Create in chat instead' } ) );

		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument()
		);
		const label = await screen.findByRole( 'button', { name: 'Create skill' } );
		const composer = await findComposer();
		expect( composer ).toContainElement( label );
		expect( composer ).toHaveTextContent( 'Create skill Lookbook post' );
	} );

	it.each( [ 'Settings', 'Rename' ] )(
		'keeps chat hidden when opening and closing %s from site actions',
		async ( action ) => {
			const { history } = setup( {
				signedIn: true,
				sites: [ site( { running: true } ) ],
				sessions: [ chat( { id: 'settings-chat', title: 'Existing chat' } ) ],
				path: '/sessions/settings-chat',
			} );
			await waitForFullscreen( false );
			const input = await findComposer();
			await waitFor( () => expect( input ).toBeEnabled() );
			setComposerText( input, 'Keep this draft' );
			await setChatFullscreen( true );
			await waitFor( () => expect( input.closest( '[aria-hidden="true"]' ) ).not.toBeNull() );
			const chatPanel = input.closest( '[aria-hidden="true"]' )!;
			fireEvent.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: action } ) );
			expect( await screen.findByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
			expect( chatPanel ).toHaveAttribute( 'aria-hidden', 'true' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
			await waitFor( () =>
				expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument()
			);
			expect( chatPanel ).toHaveAttribute( 'aria-hidden', 'true' );
			expect( history.location.pathname ).toBe( '/sessions/settings-chat' );
			expect( composerText( input ) ).toBe( 'Keep this draft' );
			fireEvent.click(
				within( screen.getByRole( 'group', { name: 'Sites' } ) ).getByRole( 'button', {
					name: 'Existing chat',
				} )
			);
			await waitFor( () => expect( chatPanel ).not.toHaveAttribute( 'aria-hidden', 'true' ) );
		}
	);

	it.each( [ false, true ] )(
		'opens an empty preview from the palette while preserving its chat (thumbnail: %s)',
		async ( thumbnail ) => {
			const { connector } = setup( {
				signedIn: true,
				overrides: {
					getSiteThumbnail: async () => ( thumbnail ? 'data:image/png;base64,eA==' : null ),
				},
			} );
			const input = await findComposer();
			setComposerText( input, 'Keep my draft' );
			expect( document.querySelector( '[data-workspace-layout="split"]' ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) ).not.toBeInTheDocument();
			await paletteCommand( 'Toggle panel' );
			const panel = await screen.findByRole( 'complementary', { name: 'Panel' } );
			expect(
				await within( panel ).findByRole( 'button', {
					name: 'Start site B',
				} )
			).toBeVisible();
			expect( input ).toBeVisible();
			await paletteCommand( 'Toggle panel' );
			await waitFor( () =>
				expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) ).not.toBeInTheDocument()
			);
			await paletteCommand( 'Toggle panel' );
			await findLayoutControl( 'split' );
			expect( composer() ).toBe( input );
			expect( composerText( input ) ).toBe( 'Keep my draft' );
			expect( connector.startSite ).not.toHaveBeenCalled();
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it.each( [ 'slash', 'palette' ] )(
		'shows and hides the panel instantly through %s without changing preferences',
		async ( source ) => {
			const { connector } = setup( {
				path: '/sites/one/new',
				sites: [ site( { running: true } ) ],
			} );
			await findLayoutControl( 'split' );
			for ( const layout of [ 'chat', 'split' ] as const ) {
				if ( source === 'palette' ) {
					await paletteCommand( 'Toggle panel' );
				} else {
					setComposerText( await findComposer(), 'Keep this draft /panel' );
					fireEvent.click( await screen.findByRole( 'option', { name: 'Toggle panel' } ) );
				}
				await findLayoutControl( layout );
				if ( source === 'slash' ) {
					expect( composerText( composer() ) ).toBe( 'Keep this draft ' );
				}
			}
			expect( connector.continueSession ).not.toHaveBeenCalled();
			expect( connector.setUserPreferences ).not.toHaveBeenCalled();
		}
	);

	it( 'toggles a running preview between split and full screen from the header while preserving its chat', async () => {
		const { connector } = setup( {
			signedIn: true,
			path: '/sites/one/new',
			sites: [ site( { running: true } ) ],
		} );
		const input = await findComposer();
		setComposerText( input, 'Keep my draft' );
		const address = await screen.findByRole( 'textbox', { name: 'Address' } );
		expect(
			within( document.querySelector< HTMLElement >( '[data-panel-open]' )! ).getByRole( 'button', {
				name: /^(Show|Hide) panel$/,
			} )
		).toBeVisible();
		const toggle = async ( fullscreen: boolean ) => {
			await chooseWorkspaceLayout( fullscreen ? 'Panel' : 'Split view' );
		};
		await toggle( true );
		expect( getLayoutControl( 'panel' ) ).toHaveAttribute( 'aria-pressed', 'true' );
		await waitForFullscreen( true );
		await toggle( false );
		await waitForFullscreen( false );
		expect( composer() ).toBe( input );
		expect( composerText( input ) ).toBe( 'Keep my draft' );
		expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toBe( address );
		expect( connector.startSite ).not.toHaveBeenCalled();
		expect( connector.stopSite ).not.toHaveBeenCalled();
	} );

	it( 'returns from a full-width site preview to chat using the preview bar', async () => {
		const { history } = setup( {
			signedIn: true,
			path: '/sites/one',
			sites: [ site( { running: true } ) ],
		} );
		await chooseWorkspaceLayout( 'Split view' );
		await waitForFullscreen( false );
		expect( history.location.pathname ).toBe( '/sites/one/new' );
	} );

	it.each( [ false, true ] )(
		'restores the last conversation and visibility when selecting its site (hidden: %s)',
		async ( hidden ) => {
			const { history } = setup( {
				signedIn: true,
				path: '/sessions/remembered',
				sites: [
					site( { running: true } ),
					site( { id: 'two', name: 'Second site', path: '/sites/two', running: true } ),
				],
				sessions: [
					chat( { id: 'remembered', title: 'Remembered chat' } ),
					chat( {
						id: 'other',
						title: 'Other chat',
						ownerSiteId: 'two',
						ownerSitePath: '/sites/two',
					} ),
				],
			} );
			await waitForFullscreen( false );
			if ( hidden ) await setChatFullscreen( true );
			await act( () => history.push( '/sessions/other' ) );
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/other' ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/remembered' ) );
			await waitForFullscreen( hidden );
		}
	);

	it( 'returns to a new-chat draft instead of an older conversation', async () => {
		const { history } = setup( {
			signedIn: true,
			path: '/sites/one/new',
			sites: [
				site( { running: true } ),
				site( { id: 'two', name: 'Second site', path: '/sites/two', running: true } ),
			],
			sessions: [ chat( { id: 'older', title: 'Older chat' } ) ],
		} );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Unsent draft' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Second site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two/new' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		expect( composerText( await findComposer() ) ).toBe( 'Unsent draft' );
	} );

	it( 'keeps manual layouts during the session and discards them on reload', async () => {
		const initial = {
			signedIn: true,
			path: '/sites/one/new',
			sites: [
				site( { running: true } ),
				site( { id: 'two', name: 'Second site', path: '/sites/two', running: true } ),
			],
		};
		const { unmount } = setup( initial );
		await setChatFullscreen( true );
		fireEvent.click( screen.getByRole( 'button', { name: 'Second site' } ) );
		await waitForFullscreen( false );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		await waitForFullscreen( true );
		unmount();

		setup( initial );
		await waitForFullscreen( false );
	} );

	it( 'keeps the shared running layout when visiting or expanding a stopped site', async () => {
		const { history } = setup( {
			signedIn: true,
			path: '/sites/one/new',
			sites: [
				site( { running: true } ),
				site( { id: 'two', name: 'Stopped site', path: '/sites/two' } ),
			],
		} );
		await setChatFullscreen( true );
		fireEvent.click( screen.getByRole( 'button', { name: 'Stopped site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/two/new' ) );
		expect( await findComposer() ).toBeVisible();
		expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) ).not.toBeInTheDocument();
		await paletteCommand( 'Toggle panel' );
		await screen.findByRole( 'complementary', { name: 'Panel' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Show sidebar' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		await waitForFullscreen( true );
	} );

	it.each( [ 'sidebar', 'command palette' ] )(
		'reveals a hidden chat from the %s',
		async ( source ) => {
			setup( {
				signedIn: true,
				path: '/sites/one/new',
				sites: [ site( { running: true } ) ],
				sessions: [ chat( { id: 'remembered', title: 'Remembered chat' } ) ],
			} );
			await chooseWorkspaceLayout( 'Panel' );
			await waitForFullscreen( true );
			if ( source === 'sidebar' ) {
				fireEvent.click(
					await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
						name: 'Remembered chat',
					} )
				);
			} else {
				await paletteCommand( 'Remembered chat' );
			}
			await waitFor( () => expect( getLayoutControl( 'split' ) ).toBeVisible() );
		}
	);

	it.each( [ false, true ] )(
		'resets preview visibility to the fresh-site default (running: %s)',
		async ( running ) => {
			localStorage.setItem(
				'studio-ui-preview-open-by-site',
				JSON.stringify( { one: ! running, two: true } )
			);
			localStorage.setItem(
				SITE_CHAT_HIDDEN_STORAGE_KEY,
				JSON.stringify( { one: true, two: true } )
			);
			setup( { signedIn: true, path: '/sites/one/new', sites: [ site( { running } ) ] } );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			fireEvent.click(
				await screen.findByRole( 'button', { name: running ? 'Hide panel' : 'Show panel' } )
			);
			if ( ! running ) fireEvent.click( screen.getByRole( 'button', { name: 'Show sidebar' } ) );
			fireEvent.click( screen.getByRole( 'button', { name: TEST_USER.displayName } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: /Settings/ } ) );
			const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
			fireEvent.click( within( settings ).getByRole( 'button', { name: 'Reset interface' } ) );
			await waitFor( () =>
				expect( localStorage.getItem( SITE_CHAT_HIDDEN_STORAGE_KEY ) ).toBeNull()
			);
			fireEvent.click( within( settings ).getByRole( 'button', { name: 'Close settings' } ) );
			await waitFor( () =>
				expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) !== null ).toBe( running )
			);
			expect( await findLayoutControl( running ? 'split' : 'chat' ) ).toBeVisible();
			expect( composer() ).toBeVisible();
			expect( localStorage.getItem( 'studio-ui-preview-open-by-site' ) ).toBeNull();
		}
	);

	it( 'reveals a hidden chat when resetting the interface', async () => {
		setup( { signedIn: true, path: '/sites/one/new', sites: [ site( { running: true } ) ] } );
		await chooseWorkspaceLayout( 'Panel' );
		await waitForFullscreen( true );
		fireEvent.click( screen.getByRole( 'button', { name: TEST_USER.displayName } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /Settings/ } ) );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( within( settings ).getByRole( 'button', { name: 'Reset interface' } ) );
		await waitFor( () =>
			expect( localStorage.getItem( SITE_CHAT_HIDDEN_STORAGE_KEY ) ).toBeNull()
		);
		fireEvent.click( within( settings ).getByRole( 'button', { name: 'Close settings' } ) );
		expect( await waitForFullscreen( false ) ).toBeVisible();
	} );

	it.each( [
		{ entry: 'sidebar', path: '/sites/one/new' },
		{ entry: 'site menu', path: '/sessions/existing-chat' },
		{ entry: 'command palette', path: '/sessions/existing-chat' },
		{ entry: 'application menu', path: '/sites/one/new' },
	] )( 'reveals a new chat from full screen via $entry at $path', async ( { entry, path } ) => {
		const { connector, history } = setup( {
			signedIn: true,
			path,
			sites: [ site( { running: true } ) ],
			sessions: [
				chat( { id: 'existing-chat', title: 'Existing conversation' }, [ prompt( 'Hello' ) ] ),
			],
		} );
		await findComposer();
		await setChatFullscreen( true );
		await waitForFullscreen( true );
		if ( entry === 'site menu' ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'New chat' } ) );
		} else if ( entry === 'command palette' ) {
			fireEvent.keyDown( document, {
				code: 'KeyK',
				key: 'k',
				metaKey: isApple,
				ctrlKey: ! isApple,
			} );
			fireEvent.change( await screen.findByLabelText( 'Search commands' ), {
				target: { value: 'New chat' },
			} );
			fireEvent.click( await screen.findByRole( 'option', { name: /^New chat/ } ) );
		} else if ( entry === 'application menu' ) {
			act( () => connector.emit( 'onNewChat' ) );
		} else {
			fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		}
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		await waitFor( () => expect( composer() ).toHaveFocus() );
		expect( await findLayoutControl( 'split' ) ).toBeVisible();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'toggles an empty site draft between split and full screen from the sidebar', async () => {
		const { connector, history } = setup( {
			signedIn: true,
			sites: [ site( { running: true } ) ],
		} );
		await findComposer();
		await findLayoutControl( 'split' );
		const button = screen.getByRole( 'button', { name: 'New chat for My site' } );
		fireEvent.click( button );
		expect( await waitForFullscreen( true ) ).toBeVisible();
		expect( history.location.pathname ).toBe( '/sites/one/new' );
		fireEvent.click( button );
		expect( await waitForFullscreen( false ) ).toBeVisible();
		await waitFor( () => expect( composer() ).toHaveFocus() );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'keeps an empty chat visible when the site preview is closed', async () => {
		setup( { signedIn: true, sites: [ site( { running: true } ) ] } );
		await findComposer();
		await chooseWorkspaceLayout( 'Chat' );
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		expect( await findLayoutControl( 'chat' ) ).toBeVisible();
		await waitFor( () => expect( composer() ).toHaveFocus() );
	} );

	it( 'keeps an empty stopped-site chat visible from the sidebar', async () => {
		setup( { signedIn: true } );
		await findComposer();
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		await waitFor( () => expect( composer() ).toHaveFocus() );
		expect( composer().closest( '[aria-hidden="true"]' ) ).toBeNull();
	} );

	it( 'keeps a chat with staged annotation notes visible from the sidebar', async () => {
		setup( { signedIn: true, sites: [ site( { running: true } ) ] } );
		await findComposer();
		let noteId!: string;
		act( () => {
			noteId = pickAnnotation( 'one', { selector: 'h1', tag: 'h1', path: '/' } )!;
			changeAnnotation( 'one', noteId, { comment: 'Make this heading larger' } );
			stageAnnotations( 'one', [ noteId ], true );
			setAnnotating( 'one', false );
		} );
		try {
			fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
			expect( await findLayoutControl( 'split' ) ).toBeVisible();
			expect( composerText( composer() ) ).toBe( '' );
			expect( getSiteAnnotations( 'one' ).notes ).toHaveLength( 1 );
		} finally {
			act( () => removeAnnotations( 'one', [ noteId ] ) );
		}
	} );

	it( 'keeps the chat visible from the sidebar until its only pending attachment is canceled', async () => {
		const { connector } = setup( { signedIn: true, sites: [ site( { running: true } ) ] } );
		connector.getFilePath.mockReturnValueOnce( new Promise( () => {} ) );
		await findComposer();
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'notes' ], 'draft.txt', { type: 'text/plain' } ) ] },
		} );

		const newChat = screen.getByRole( 'button', { name: 'New chat for My site' } );
		fireEvent.click( newChat );
		expect( await findLayoutControl( 'split' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel attaching draft.txt' } ) );
		fireEvent.click( newChat );
		expect( await findLayoutControl( 'panel' ) ).toBeVisible();
	} );

	it( 'keeps a chat with only an attachment visible from the sidebar', async () => {
		setup( { signedIn: true, sites: [ site( { running: true } ) ] } );
		await findComposer();
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'notes' ], 'draft.txt', { type: 'text/plain' } ) ] },
		} );
		// Clicks as soon as the attachment is ready, before React runs any deferred effects.
		const newChat = screen.getByRole( 'button', { name: 'New chat for My site' } );
		await waitFor( () => {
			screen.getByRole( 'button', { name: 'Preview draft.txt' } );
			fireEvent.click( newChat );
		} );
		expect( await findLayoutControl( 'split' ) ).toBeVisible();
		expect( composerText( composer() ) ).toBe( '' );
		expect( screen.getByText( 'draft.txt' ) ).toBeVisible();
	} );

	it( 'reveals a hidden draft and keeps it visible when New chat is pressed again', async () => {
		const { connector } = setup( { signedIn: true, sites: [ site( { running: true } ) ] } );
		await findComposer();
		await setChatFullscreen( true );
		await waitForFullscreen( true );
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		const input = await findComposer();
		setComposerText( input, 'Keep this draft' );
		for ( let index = 0; index < 2; index++ ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
			await waitFor( () => expect( composer() ).toHaveFocus() );
			expect( composerText( composer() ) ).toBe( 'Keep this draft' );
			expect( composer().closest( '[aria-hidden="true"]' ) ).toBeNull();
		}
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'focuses the existing draft from the sidebar when no preview is showing', async () => {
		const { connector } = setup( { signedIn: true } );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Keep this draft' );
		const newChat = screen.getByRole( 'button', { name: 'New chat for My site' } );
		for ( let index = 0; index < 2; index++ ) {
			newChat.focus();
			fireEvent.click( newChat );
			await waitFor( () => expect( composer() ).toHaveFocus() );
			expect( composerText( composer() ) ).toBe( 'Keep this draft' );
		}
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ false, false ],
		[ false, true ],
		[ true, false ],
		[ true, true ],
	] )(
		'focuses a new draft when switching sites (source running: %s, target running: %s)',
		async ( sourceRunning, targetRunning ) => {
			const { connector } = setup( {
				sites: [
					site( { running: sourceRunning } ),
					site( { id: 'two', name: 'Other site', running: targetRunning } ),
				],
			} );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			const newChat = screen.getByRole( 'button', { name: 'New chat for Other site' } );
			newChat.focus();
			fireEvent.click( newChat );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			await waitFor( () => expect( composer() ).toHaveFocus() );
			expect( screen.getByRole( 'button', { name: 'Site menu' } ) ).toBeVisible();
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it( 'starts a fresh draft from the sidebar when the selected chat has messages', async () => {
		const { connector, history, refreshSessions } = setup( {
			signedIn: true,
			sites: [ site( { running: true } ) ],
		} );
		await findComposer();
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		const draftChat = history.location.pathname;
		await refreshSessions( [
			chat( { id: 'existing-chat', title: 'Existing conversation' }, [
				prompt( 'Existing message' ),
			] ),
		] );
		fireEvent.click(
			await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'Existing conversation',
			} )
		);
		await screen.findByText( 'Existing message' );
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( draftChat ) );
		expect( composerText( await findComposer() ) ).toBe( '' );
		expect( screen.queryByText( 'Existing message' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'New chat for My site' } ) ).toBeVisible();
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'recovers a failed site draft on reload, blocks stale edits and sends just one chosen message', async () => {
		const first = setup( { user: { ...TEST_USER, email: 'test@automattic.com' } } );
		first.connector.continueSession.mockRejectedValueOnce( new Error( 'Offline' ) );
		const input = await findComposer();
		setComposerText( input, 'First request' );
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'image' ], 'saved.png', { type: 'image/png' } ) ] },
		} );
		await screen.findByRole( 'button', { name: 'Preview saved.png' } );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).toBeEnabled()
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( first.connector.continueSession ).toHaveBeenCalledOnce() );
		await screen.findByRole( 'button', { name: 'Steer' } );
		setComposerText( input, 'Second request' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await screen.findByText( 'Second request' );
		const sessionId = first.connector.continueSession.mock.calls[ 0 ][ 0 ];
		first.unmount();
		const { connector } = setup( {
			user: first.connector.state.user,
			sessions: first.connector.state.sessions,
			path: '/sites/one/new',
		} );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getByText( 'First request' ) ).toBeVisible();
		expect( within( queue ).getByText( 'Second request' ) ).toBeVisible();
		fireEvent.click(
			within( queue ).getAllByRole( 'button', { name: 'Edit queued message' } )[ 0 ]
		);
		expect( await screen.findByRole( 'listitem', { name: /^saved\.png,/ } ) ).toBeVisible();
		expect( within( queue ).queryByRole( 'button', { name: 'Steer' } ) ).not.toBeInTheDocument();
		setComposerText( composer(), 'Revised first request' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await within( queue ).findByText( 'Revised first request' );
		connector.continueSession.mockResolvedValueOnce( { runId: 'second-run' } );
		fireEvent.click( within( queue ).getAllByRole( 'button', { name: 'Steer' } )[ 1 ] );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledWith(
				sessionId,
				'Second request',
				expect.anything()
			)
		);
		expect( connector.createSession ).not.toHaveBeenCalled();
		await act( async () =>
			connector.emit( 'onAgentEvent', {
				sessionId,
				runId: 'second-run',
				event: {
					type: 'run.exited',
					status: 'success',
					code: 0,
					timestamp: new Date().toISOString(),
				},
			} )
		);
		expect( await screen.findByRole( 'button', { name: 'Resume queue' } ) ).toBeVisible();
		expect( screen.getByText( 'Revised first request' ) ).toBeVisible();
		expect( connector.continueSession ).toHaveBeenCalledOnce();
	} );

	it( 'creates a conversation on first send and retries a failed send without creating another', async () => {
		const { connector } = setup( { signedIn: true } );
		connector.continueSession
			.mockRejectedValueOnce( new Error( 'Send failed' ) )
			.mockResolvedValue( { runId: 'first-run' } as never );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Help me plan this site' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
		const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
		expect( within( queue ).getByText( 'Help me plan this site' ) ).toBeVisible();
		setComposerText( input, 'Newer draft' );
		fireEvent.click( within( queue ).getByRole( 'button', { name: 'Steer' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.continueSession.mock.calls[ 1 ][ 2 ]?.turnId ).toBe(
			connector.continueSession.mock.calls[ 0 ][ 2 ]?.turnId
		);
		await waitFor( () => expect( composerText( composer() ) ).toBe( 'Newer draft' ) );
		expect( connector.createSession ).toHaveBeenCalledTimes( 1 );
		expect( connector.createSession ).toHaveBeenCalledWith( 'one' );
		expect(
			await within( screen.getByRole( 'main' ) ).findByText( 'Help me plan this site' )
		).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Start My site' } ) ).toBeVisible();
		expect( document.querySelector( 'iframe' ) ).toBeNull();
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps saved chat drafts when starting an unsaved new chat', async () => {
		const { connector, history, refreshSessions } = setup( {
			signedIn: true,
			sites: [ site( { running: true } ) ],
		} );
		await findComposer();
		await refreshSessions( [
			chat( { id: 'saved-draft', title: 'Saved chat' }, [ prompt( 'Saved message' ) ] ),
		] );
		const sites = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		fireEvent.click( await sites.findByRole( 'button', { name: 'Saved chat' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/saved-draft' ) );
		await screen.findByText( 'Saved message' );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Draft for saved chat' );
		fireEvent.click( screen.getByRole( 'button', { name: 'New chat for My site' } ) );
		await waitFor( () => expect( history.location.pathname ).not.toBe( '/sessions/saved-draft' ) );
		await waitFor( () => expect( composerText( composer() ) ).toBe( '' ) );
		fireEvent.click( sites.getByRole( 'button', { name: 'Saved chat' } ) );
		await waitFor( () => expect( composerText( composer() ) ).toBe( 'Draft for saved chat' ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );
	it.each( [ false, true ] )(
		'waits for an uncached chat before showing access controls (signed in: %s)',
		async ( signedIn ) => {
			const { connector, history, refreshSessions } = setup( { signedIn } );
			await findComposer();
			const summary = makeSession( {
				id: 'delayed-chat',
				firstPrompt: 'Delayed message',
				title: 'Delayed conversation',
				ownerSiteId: 'one',
				ownerSitePath: '/sites/my-site',
				updatedAt: new Date().toISOString(),
			} );
			let resolveSession!: ( value: {
				summary: AiSessionSummary;
				entries: SessionEntry[];
			} ) => void;
			const loadSession = connector.getSession.getMockImplementation()!;
			connector.getSession.mockImplementation( ( id ) =>
				id === summary.id
					? new Promise( ( resolve ) => {
							resolveSession = resolve;
					  } )
					: loadSession( id )
			);
			await refreshSessions( [ { summary, entries: [] } ] );
			fireEvent.click(
				await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
					name: 'Delayed conversation',
				} )
			);
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/delayed-chat' ) );
			await waitFor( () => expect( connector.getSession ).toHaveBeenCalledWith( summary.id ) );
			expect(
				screen.queryByRole( 'button', { name: /Chat actions for/ } )
			).not.toBeInTheDocument();
			expect( screen.queryByText( 'No AI provider connected.' ) ).not.toBeInTheDocument();
			const pending = screen.queryByRole( 'combobox', { name: 'Message WordPress Studio' } );
			if ( pending ) {
				expect( pending ).toBeDisabled();
				expect( screen.getByRole( 'button', { name: 'Send message' } ) ).toBeDisabled();
			}
			await act( async () =>
				resolveSession( { summary, entries: [ prompt( 'Existing conversation content' ) ] } )
			);
			expect( await screen.findByText( 'Existing conversation content' ) ).toBeVisible();
			expect( await findComposer() ).toBeVisible();
		}
	);

	it( 'shows icon-only Annotate in the browser header after starting from the composer', async () => {
		const { connector } = setup( {
			signedIn: true,
			overrides: {
				capabilities: {
					nativeFolderPicker: true,
					studioLogs: true,
					loopbackSignIn: true,
					localMachine: true,
					globalSkills: true,
				},
			},
		} );
		await findComposer();
		expect( screen.queryByRole( 'button', { name: 'Annotate' } ) ).not.toBeInTheDocument();
		await startFromComposer();
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		const annotate = await screen.findByRole( 'button', { name: 'Annotate' } );
		expect( document.querySelector( '[data-site-header-actions]' ) ).not.toContainElement(
			annotate
		);
		expect( annotate ).toHaveTextContent( /^$/ );
		expect( annotate ).toHaveAttribute( 'data-variant', 'accent-ghost' );
		expect(
			await screen.findByRole( 'toolbar', { name: 'Preview browser controls' } )
		).toContainElement( annotate );
	} );

	it( 'starts from the composer and stops through the site menu without a sidebar start button', async () => {
		const { connector, history, refreshSessions } = setup( { signedIn: true } );
		await findComposer();
		for ( const name of [ 'Address', 'Back', 'Forward', 'Reload' ] ) {
			expect( screen.queryByRole( 'button', { name } ) ).not.toBeInTheDocument();
		}
		expect( screen.queryByRole( 'textbox', { name: 'Address' } ) ).not.toBeInTheDocument();
		expect(
			within( screen.getByRole( 'complementary' ) ).queryByRole( 'button', { name: 'Start site' } )
		).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		await refreshSessions( [ chat( { id: 'toolbar-chat', title: 'Plan my site' } ) ] );
		fireEvent.click(
			await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
				name: 'Plan my site',
			} )
		);
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/toolbar-chat' ) );
		expect( screen.queryByRole( 'button', { name: /Chat actions/ } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Site menu' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Annotate' } ) ).not.toBeInTheDocument();
		fireEvent.click(
			within( screen.getByRole( 'main' ) ).getByRole( 'button', { name: 'Hide sidebar' } )
		);
		expect(
			within( document.querySelector< HTMLElement >( '[data-site-header-actions]' )! ).queryByRole(
				'button',
				{ name: 'Start site' }
			)
		).toBeVisible();
		await startFromComposer();
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
		await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
		fireEvent.load( document.querySelector( 'iframe' )! );
		await waitFor( () => expect( getLayoutControl( 'split' ) ).toBeVisible() );
		expect( await screen.findByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Stop site' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'one' ) );
		expect( await screen.findByRole( 'button', { name: 'Start site' } ) ).toBeVisible();
	} );

	it.each( [
		{ path: '/sites/one/new', layout: 'split' },
		{ path: '/sites/one', layout: 'panel' },
	] as const )(
		'shows chat on $path when stopping from the sidebar',
		async ( { path, layout } ) => {
			const { connector, history } = setup( {
				signedIn: true,
				path,
				sites: [ site( { running: true } ) ],
			} );
			await findLayoutControl( layout );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for My site' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
			await screen.findByRole( 'button', { name: 'Start My site' } );
			expect( connector.stopSite ).toHaveBeenCalledWith( 'one' );
			expect( await findComposer() ).toBeVisible();
			expect( await findLayoutControl( 'chat' ) ).toBeVisible();
			expect( localStorage.getItem( LEGACY_PANEL_LAYOUT_STORAGE_KEY ) ).toBeNull();
			expect( history.location.pathname ).toBe( '/sites/one/new' );
			expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) ).not.toBeInTheDocument();
			expect( connector.createSession ).not.toHaveBeenCalled();
		}
	);

	it( 'preserves draft and attachments through external start and stop events', async () => {
		const { connector } = setup( { signedIn: true } );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Keep this draft' );
		fireEvent.change( document.querySelector( 'input[type="file"][multiple]' )!, {
			target: { files: [ new File( [ 'notes' ], 'notes.txt', { type: 'text/plain' } ) ] },
		} );
		await screen.findByText( 'notes.txt' );
		input.focus();
		const model = screen
			.getByRole( 'button', { name: 'Model' } )
			.getAttribute( 'aria-description' );
		const emitSites = async ( next: SiteDetails ) => {
			connector.state.sites = [ next ];
			await act( async () =>
				connector.emit( 'onSiteEvent', {
					event: SITE_EVENTS.UPDATED,
					siteId: 'one',
					running: !! next.running,
				} )
			);
		};
		await emitSites( site( { running: true, operation: { kind: 'start', pid: 1 } } as never ) );
		await waitFor( () =>
			expect(
				within( screen.getByRole( 'group', { name: 'Sites' } ) ).getByRole( 'button', {
					name: 'Starting',
				} )
			).toHaveAttribute( 'aria-disabled', 'true' )
		);
		expect( input ).toBeEnabled();
		expect( screen.queryByRole( 'textbox', { name: 'Address' } ) ).not.toBeInTheDocument();
		for ( const running of [ true, false, true ] ) {
			await emitSites( site( { running } ) );
			await screen.findByRole( 'button', {
				name: running ? 'Actions for My site' : 'Start My site',
			} );
			if ( running ) {
				await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
				fireEvent.load( document.querySelector( 'iframe' )! );
			}
			await waitFor( () =>
				expect( screen.queryByRole( 'complementary', { name: 'Panel' } ) !== null ).toBe( running )
			);
			expect( composer() ).toBe( input );
			expect( composerText( input ) ).toBe( 'Keep this draft' );
			expect( screen.getByText( 'notes.txt' ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveAttribute(
				'aria-description',
				model!
			);
		}
		expect( connector.createSession ).not.toHaveBeenCalled();
	} );

	it( 'toggles chat full screen through the header without replacing its draft', async () => {
		const { history } = setup( {
			signedIn: true,
			sites: [ site( { running: true } ) ],
			sessions: [ chat( { id: 'fullscreen-chat', title: 'Palette chat' } ) ],
		} );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/fullscreen-chat' ) );
		const input = await findComposer();
		await waitFor( () => expect( input ).toBeEnabled() );
		setComposerText( input, 'Keep this draft' );
		await screen.findByRole( 'button', { name: 'Publish…' } );
		await chooseWorkspaceLayout( 'Panel' );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible()
		);
		await chooseWorkspaceLayout( 'Split view' );
		expect( await screen.findByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
		expect( composer() ).toBe( input );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
	} );

	describe( 'automatic site startup on chat', () => {
		async function prepare( enabled = true, ownerSite = site() ) {
			const state = setup( {
				signedIn: true,
				sites: [ ownerSite ],
				preferences: { autoStartSiteOnChat: enabled } as never,
			} );
			const input = await findComposer();
			await waitFor( () => expect( input ).toBeEnabled() );
			return { ...state, input };
		}

		it( 'sends immediately while startup is pending and does not start again for queued messages', async () => {
			const { connector, input } = await prepare();
			let finishStart!: () => void;
			connector.startSite.mockImplementation(
				( id ) =>
					new Promise( ( resolve ) => {
						finishStart = () => {
							connector.state.sites = [ site( { id, running: true } ) ];
							resolve();
						};
					} )
			);
			setComposerText( input, 'Build a home page' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
			expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' );
			expect( screen.queryByRole( 'textbox', { name: 'Address' } ) ).not.toBeInTheDocument();
			expect( document.querySelector( 'iframe' ) ).toBeNull();
			const nextInput = composer();
			setComposerText( nextInput, 'Add a footer too' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
			await waitFor( () => expect( composerText( nextInput ) ).toBe( '' ) );
			expect( connector.startSite ).toHaveBeenCalledTimes( 1 );
			expect( connector.continueSession ).toHaveBeenCalledTimes( 1 );
			await act( async () => finishStart() );
			await waitFor( () => expect( document.querySelector( 'iframe' ) ).toBeInTheDocument() );
			expect( screen.queryByRole( 'textbox', { name: 'Address' } ) ).not.toBeInTheDocument();
			fireEvent.load( document.querySelector( 'iframe' )! );
			expect( await findLayoutControl( 'split' ) ).toBeVisible();
			expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toBeVisible();
		} );

		it.each( [
			[ 'disabled preference', false, site() ],
			[ 'running site', true, site( { running: true } ) ],
			[ 'pending site operation', true, site( { operation: { kind: 'start', pid: 1 } } as never ) ],
		] as const )( 'does not start for %s', async ( _label, enabled, ownerSite ) => {
			const { connector, input } = await prepare( enabled, ownerSite );
			setComposerText( input, 'Help me plan' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
			expect( connector.startSite ).not.toHaveBeenCalled();
			expect( composerText( composer() ) ).toBe( '' );
		} );

		it( 'reports startup failure without restoring a sent prompt', async () => {
			const { connector, input } = await prepare();
			connector.startSite.mockRejectedValue( new Error( 'Startup failed' ) );
			setComposerText( input, 'Build a home page' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
			await waitFor( () => expect( composerText( composer() ) ).toBe( '' ) );
			await waitFor( () =>
				expect(
					getVisibleToasts().some( ( item ) => item.description?.includes( 'Startup failed' ) )
				).toBe( true )
			);
		} );

		it( 'opens the auto-start setting from the command palette and saves it from the dialog', async () => {
			const { connector, input } = await prepare( false );
			setComposerText( input, 'Keep this text' );
			await paletteCommand( 'Start the site when you send a message' );
			const setting = await screen.findByRole( 'switch', {
				name: 'Start the site when you send a message',
			} );
			expect( setting ).not.toBeChecked();
			expect( connector.setUserPreferences ).not.toHaveBeenCalled();
			fireEvent.click( setting );
			await waitFor( () => expect( connector.state.preferences.autoStartSiteOnChat ).toBe( true ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
			await waitFor( () => expect( composerText( composer() ) ).toBe( 'Keep this text' ) );
			expect(
				screen.queryByRole( 'button', { name: 'Remove Auto-start' } )
			).not.toBeInTheDocument();
			expect( connector.startSite ).not.toHaveBeenCalled();
			expect( connector.continueSession ).not.toHaveBeenCalled();
		} );

		it( 'keeps a failed first prompt available to retry even when site startup succeeds', async () => {
			const { connector, input } = await prepare();
			connector.continueSession.mockRejectedValue( new Error( 'Send failed' ) );
			setComposerText( input, 'Keep my draft' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			const queue = await screen.findByRole( 'region', { name: 'Queued messages' } );
			expect( within( queue ).getByText( 'Keep my draft' ) ).toBeVisible();
			expect( within( queue ).getByRole( 'button', { name: 'Steer' } ) ).toBeEnabled();
			expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'one' );
		} );

		it( 'does not start the local site for a live conversation', async () => {
			const { connector, history } = setup( {
				...withRemoteSite( [ liveChat ] ),
				preferences: { autoStartSiteOnChat: true },
			} );
			await findComposer();
			fireEvent.click(
				await within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole(
					'button',
					{
						name: 'Live site',
					}
				)
			);
			await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/live-chat' ) );
			const input = await findComposer();
			await waitFor( () => expect( input ).toBeEnabled() );
			setComposerText( input, 'Review my live site' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledTimes( 1 ) );
			expect( connector.startSite ).not.toHaveBeenCalled();
		} );

		it( 'keeps the preference disabled when saving fails', async () => {
			const { connector } = await prepare( false );
			connector.setUserPreferences.mockRejectedValue( new Error( 'Preference failed' ) );
			await paletteCommand( 'Start the site when you send a message' );
			const setting = await screen.findByRole( 'switch', {
				name: 'Start the site when you send a message',
			} );
			fireEvent.click( setting );
			await waitFor( () =>
				expect( connector.setUserPreferences ).toHaveBeenCalledWith(
					{ autoStartSiteOnChat: true },
					undefined
				)
			);
			await waitFor( () => expect( setting ).not.toBeChecked() );
			expect( connector.startSite ).not.toHaveBeenCalled();
		} );
	} );
} );

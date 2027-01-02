import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { expect, it, vi } from 'vitest';
import { composerText, setComposerText } from '@/test/composer-input';
import {
	aiSettings,
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import {
	assistantTextEntry,
	botTurnEntry,
	promptEntry,
	turnClosedEntry,
} from '@/test/session-entries';

const ICON = 'data:image/png;base64,aWNvbg==';
const avatar = ( name: HTMLElement ) => name.querySelector( 'img' )?.getAttribute( 'src' );

it( 'mentions the organization’s bots and credits each reply in a group chat', async () => {
	const ledger = { id: 'ledger', name: 'Ledger' };
	const onSite = assistantTextEntry( 'Booked.' );
	if ( onSite.type !== 'message' ) throw new Error( 'Expected a message entry' );
	Object.assign( onSite.message, { provider: 'a2a', agent: 'shop-bookings' } );
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sites: [ makeSite( { id: 'local', name: 'Shop', running: true } ) ],
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: 'local' } ),
					entries: [
						promptEntry( 'Who pays on the 9th?' ),
						botTurnEntry( ledger ),
						assistantTextEntry( 'Blue Heron.' ),
						turnClosedEntry( 'success' ),
						botTurnEntry(),
						assistantTextEntry( 'Any time.' ),
						turnClosedEntry( 'success' ),
						// A bot on the site, whose reply carries only its id there.
						botTurnEntry( { id: 'local-shop-bookings', name: 'Booker' } ),
						onSite,
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{
			getOrganizationBots: async () => [
				{ ...ledger, icon: ICON },
				{ id: 'baker', name: 'Baker', sites: [ 'elsewhere' ] },
				STUDIO_BOT,
			],
			getSiteAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
		}
	);
	renderApp( { connector, path: '/sessions/chat' } );
	expect( await screen.findByText( 'Who pays on the 9th?' ) ).toBeVisible();
	expect( screen.getAllByText( 'Ledger' ) ).toHaveLength( 1 );
	const studioReply = screen.getByText( STUDIO_BOT.name );
	expect( studioReply.nextElementSibling ).toHaveTextContent( 'Any time.' );
	expect( avatar( studioReply ) ).toBe( STUDIO_BOT.icon );
	expect( screen.getByText( 'Booker' ).nextElementSibling ).toHaveTextContent( 'Booked.' );
	await waitFor( () => expect( avatar( screen.getByText( 'Ledger' ) ) ).toBe( ICON ) );
	// Who answers and on which model is each bot's own.
	expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: /Model/ } ) ).not.toBeInTheDocument();

	const input = await screen.findByRole( 'combobox' );
	await waitFor( () => expect( connector.getOrganizationBots ).toHaveBeenCalled() );
	setComposerText( input, '@led' );
	// The site's own bot of that name is there too, told apart by the site.
	fireEvent.click( await screen.findByRole( 'option', { name: /Ledger.*Shop/ } ) );
	expect( composerText( input ) ).toBe( '@[Ledger](bot:local-ledger) ' );
	setComposerText( input, '@led' );
	fireEvent.click( await screen.findByRole( 'option', { name: /Ledger.*ledger/ } ) );
	expect( composerText( input ) ).toBe( '@[Ledger](bot:ledger) ' );
	setComposerText( input, '@bak' );
	await waitFor( () => expect( screen.queryByRole( 'option' ) ).not.toBeInTheDocument() );
	setComposerText( input, '@wordp' );
	expect( await screen.findByRole( 'option', { name: /WordPress Studio/ } ) ).toBeVisible();
} );

it( 'mentions and edits a bot from its name above a reply', async () => {
	const ledger = { id: 'ledger', name: 'Ledger', job: 'Track invoices.' };
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sites: [ makeSite( { id: 'local', running: true } ) ],
			sessions: [
				{
					summary: makeSession( { id: 'chat', ownerSiteId: 'local' } ),
					entries: [
						promptEntry( 'Who pays?' ),
						botTurnEntry( ledger ),
						assistantTextEntry( 'Blue Heron.' ),
						turnClosedEntry( 'success' ),
						botTurnEntry( { id: 'gone', name: 'Gone' } ),
						assistantTextEntry( 'Bye.' ),
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{
			getOrganizationBots: async () => [ ledger, STUDIO_BOT ],
			getOrganizationChatMembers: async () => ( {
				ledger: { policy: { respond: 'mention' }, overrides: {} },
			} ),
		}
	);
	const { user } = renderApp( { connector, path: '/sessions/chat' } );
	const name = await screen.findByRole( 'button', { name: 'Ledger' } );
	// A deleted bot's replies stay, with nothing to do.
	expect( screen.getByText( 'Gone' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Gone' } ) ).not.toBeInTheDocument();
	setComposerText( await screen.findByRole( 'combobox' ), 'Thanks' );
	await user.click( name );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Mention' } ) );
	expect( composerText( screen.getByRole( 'combobox' ) ) ).toBe( 'Thanks @[Ledger](bot:ledger) ' );
	await user.click( name );
	await user.click( await screen.findByRole( 'menuitem', { name: 'When it answers' } ) );
	expect( await screen.findByRole( 'button', { name: 'Ledger Bot' } ) ).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	await user.click( name );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Edit bot' } ) );
	const job = await screen.findByRole( 'textbox', { name: 'What should it do?' } );
	expect( job ).toHaveValue( ledger.job );
	await user.type( job, ' Weekly.' );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( connector.saveOrganizationBot ).toHaveBeenCalledWith(
		expect.objectContaining( { id: 'ledger', job: 'Track invoices. Weekly.' } )
	);
} );

it.each( [ 'stopped', 'starting' ] )(
	'waits for a %s site before asking its bot',
	async ( state ) => {
		const connector = createFakeConnector(
			{
				user: TEST_USER,
				preferences: { multiplayer: true, autoStartSiteOnChat: true },
				sites: [ makeSite( { id: 'local', name: 'Shop', running: true } ) ],
				sessions: [ { summary: makeSession( { id: 'chat', ownerSiteId: 'local' } ), entries: [] } ],
			},
			{
				getOrganizationBots: async () => [ { id: 'studio', name: 'WordPress Studio' } ],
				getSiteAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			}
		);
		renderApp( { connector, path: '/sessions/chat' } );
		const input = await screen.findByRole( 'combobox' );
		await waitFor( () => expect( connector.getSiteAgents ).toHaveBeenCalled() );
		await act( () => connector.stopSite( 'local' ) );
		await screen.findByRole( 'button', { name: 'Start site' } );
		let started = () => {};
		const start = connector.startSite.getMockImplementation()!;
		connector.startSite.mockImplementation( async ( ...args ) => {
			await new Promise< void >( ( resolve ) => ( started = resolve ) );
			return start( ...args );
		} );
		if ( state === 'starting' ) {
			fireEvent.click( screen.getByRole( 'button', { name: 'Start site' } ) );
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalled() );
		}
		setComposerText( input, '@[Ledger](bot:local-ledger) who is due?' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalled() );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		await act( async () => started() );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.startSite ).toHaveBeenCalledOnce();
	}
);

it( 'sets when a running site’s bot answers in a new local chat', async () => {
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sites: [ makeSite( { id: 'local', running: true } ) ],
		},
		{
			getOrganizationBots: async () => [ STUDIO_BOT ],
			getSiteAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			getOrganizationChatMembers: async () => ( {
				studio: { policy: { respond: 'always' }, overrides: {} },
				'local-ledger': { policy: { respond: 'mention' }, overrides: {} },
			} ),
		}
	);
	const { user } = renderApp( { connector, path: '/sites/local/new' } );
	await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	await dialog.findByText( TEST_USER.displayName );
	expect( avatar( dialog.getByRole( 'button', { name: 'WordPress Studio Bot' } ) ) ).toBe(
		STUDIO_BOT.icon
	);
	expect( dialog.queryByRole( 'combobox' ) ).not.toBeInTheDocument();
	expect( connector.createSession ).not.toHaveBeenCalled();
	await user.click( dialog.getByRole( 'button', { name: 'Ledger Bot' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Advanced' } ) );
	expect( dialog.queryByText( 'Other messages it doesn’t answer' ) ).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'combobox', { name: 'First message in the chat' } ) );
	expect( await screen.findByRole( 'option', { name: 'Answer when mentioned' } ) ).toBeVisible();
	expect(
		screen.queryByRole( 'option', { name: 'Answer commands only' } )
	).not.toBeInTheDocument();
	await user.keyboard( '{Escape}' );
	await user.click( dialog.getByRole( 'combobox', { name: 'Messages from other bots' } ) );
	await user.click( await screen.findByRole( 'option', { name: 'Never answer them' } ) );
	await user.click( dialog.getByRole( 'combobox', { name: 'When Ledger answers' } ) );
	await user.click( await screen.findByRole( 'option', { name: 'Never' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const { id } = await vi.mocked( connector.createSession ).mock.results[ 0 ].value;
	expect( connector.getOrganizationChatMembers ).toHaveBeenCalledWith( {
		session: id,
		site: 'local',
		changes: {
			'local-ledger': {
				respond: 'never',
				agents: 'never',
				continue: 'eligible',
				criteria: '',
				start: 'message',
			},
		},
	} );
} );

it( 'shows only the last addressed bot in the local channel composer', async () => {
	const ledger = { id: 'ledger', name: 'Ledger' };
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sessions: [
				{
					summary: makeSession( { id: 'main', channelId: '2', isChannelMain: true } ),
					entries: [
						promptEntry( '@[Ledger](bot:ledger) Can you check this?' ),
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{
			getOrganizationChannels: async () => [ { id: '2', name: 'Planning' } ],
			getOrganizationBots: async () => [ STUDIO_BOT, ledger ],
			getOrganizationChatMembers: async () =>
				Object.fromEntries(
					[ STUDIO_BOT, ledger ].map( ( bot ) => [
						bot.id,
						{
							policy: { respond: 'mention', continue: 'addressed' },
							overrides: {},
							policySource: {},
						},
					] )
				),
		}
	);
	renderApp( { connector, path: '/sessions/main' } );
	expect( await screen.findByText( 'To Ledger' ) ).toBeVisible();
	expect( screen.queryByText( /To .*WordPress Studio/ ) ).not.toBeInTheDocument();
} );

it( 'mentions WordPress Studio in a channel, and changes how it answers there', async () => {
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sessions: [
				{
					summary: makeSession( { id: 'main', channelId: '2', isChannelMain: true } ),
					entries: [],
				},
			],
		},
		{
			getOrganizationChannels: async () => [ { id: '2', name: 'Planning' } ],
			getOrganizationBots: async () => [ STUDIO_BOT ],
			getOrganizationChatMembers: async () => ( {
				studio: { policy: { respond: 'fallback' }, overrides: {} },
			} ),
		}
	);
	const { user } = renderApp( { connector, path: '/sessions/main' } );
	const input = await screen.findByRole( 'combobox' );
	setComposerText( input, '@wordp' );
	fireEvent.click( await screen.findByRole( 'option', { name: /WordPress Studio/ } ) );
	expect( composerText( input ) ).toBe( '@[WordPress Studio](bot:studio) ' );
	await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	await user.click( await dialog.findByRole( 'button', { name: 'WordPress Studio Bot' } ) );
	const answers = dialog.getByRole( 'combobox', { name: 'When WordPress Studio answers' } );
	expect( answers ).toHaveTextContent( 'When no other bot does' );
	await user.click( answers );
	await user.click( await screen.findByRole( 'option', { name: 'Every message' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect( connector.getOrganizationChatMembers ).toHaveBeenCalledWith(
			expect.objectContaining( {
				changes: { studio: expect.objectContaining( { respond: 'always' } ) },
			} )
		)
	);
} );

it( 'mentions a bot in a channel when its name is typed without picking it', async () => {
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer: true },
			sessions: [
				{
					summary: makeSession( { id: 'main', channelId: '2', isChannelMain: true } ),
					entries: [],
				},
			],
		},
		{
			getOrganizationChannels: async () => [ { id: '2', name: 'Planning' } ],
			getOrganizationBots: async () => [ { id: 'scout', name: 'Scout' }, STUDIO_BOT ],
		}
	);
	renderApp( { connector, path: '/sessions/main' } );
	const input = await screen.findByRole( 'combobox' );
	setComposerText( input, '@sco' );
	await screen.findByRole( 'option', { name: /Scout/ } );
	setComposerText( input, '@Scout are you there?' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
	await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
	expect( JSON.stringify( connector.continueSession.mock.calls[ 0 ] ) ).toContain(
		'@[Scout](bot:scout) are you there?'
	);
} );

const AGENTS = [
	{ id: 'ledger', name: 'Ledger', icon: ICON },
	{ id: 'editor', name: 'Editor' },
];
const LIVE = 'ssh:deploy@acme.test:/srv/www';

const chatOn = ( siteId: string, multiplayer: boolean ) => {
	const reply = assistantTextEntry( '' );
	if ( reply.type !== 'message' ) throw new Error( 'Expected a message entry' );
	const content = [
		{ type: 'text', text: 'Blue Heron.', agent: 'ledger' },
		{ type: 'text', text: 'Reminder drafted.', agent: 'editor' },
	];
	return createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer },
			sites: [ makeSite( { id: 'local', running: true } ) ],
			sessions: [
				{
					summary: makeSession( { id: siteId, ownerSiteId: siteId } ),
					entries: [
						{
							type: 'custom',
							id: 'selection',
							parentId: null,
							timestamp: '2026-06-05T12:00:00.000Z',
							customType: 'studio.site_agent',
							data: { siteId, agentId: 'ledger' },
						},
						promptEntry( '@[Ledger](bot:ledger) @[Editor](bot:editor) who is due?' ),
						{ ...reply, message: { ...reply.message, provider: 'a2a', content } } as typeof reply,
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{
			getSiteAgents: async () => AGENTS,
			getAiSettings: async () => aiSettings( 'wpcom', [ 'wpcom', 'ssh' ] ),
			listAccountSites: async ( provider ) =>
				provider === 'ssh'
					? [
							{
								id: 'deploy@acme.test:/srv/www',
								name: 'Acme',
								url: 'https://acme.test',
								contentDir: '/srv/www/wp-content',
								agents: AGENTS,
							},
					  ]
					: [],
		}
	);
};

it.each( [ LIVE, 'local' ] )(
	'mentions an agent of %s and credits each reply',
	async ( siteId ) => {
		renderApp( {
			connector: chatOn( siteId, true ),
			path: `/sessions/${ encodeURIComponent( siteId ) }`,
		} );
		expect( await screen.findByText( '@Ledger @Editor who is due?' ) ).toBeVisible();
		expect( ( await screen.findByText( 'Editor' ) ).firstElementChild ).toHaveAttribute(
			'data-initial',
			'E'
		);
		expect( avatar( screen.getAllByText( 'Ledger' )[ 0 ] ) ).toBe( ICON );
		// A mention brings in another bot, and no menu switches between them.
		expect( screen.queryByRole( 'button', { name: 'Agent' } ) ).not.toBeInTheDocument();

		const input = await screen.findByRole( 'combobox' );
		setComposerText( input, '@edi' );
		fireEvent.click( await screen.findByRole( 'option', { name: /Editor/ } ) );
		expect( composerText( input ) ).toBe( '@[Editor](bot:editor) ' );
	}
);

it.each( [ LIVE, 'local' ] )(
	'switches the agent of %s with the menu while multiplayer is off',
	async ( siteId ) => {
		renderApp( {
			connector: chatOn( siteId, false ),
			path: `/sessions/${ encodeURIComponent( siteId ) }`,
		} );
		const picker = await screen.findByRole( 'button', { name: 'Agent' } );
		await waitFor( () => expect( picker ).toBeEnabled() );

		setComposerText( await screen.findByRole( 'combobox' ), '@edi' );
		expect( screen.queryByRole( 'option', { name: /Editor/ } ) ).not.toBeInTheDocument();
		// Replies already in the chat still say who wrote them.
		expect( screen.getByText( 'Editor' ) ).toBeVisible();
		expect( screen.getByText( 'Editor' ).childElementCount ).toBe( 0 );
	}
);

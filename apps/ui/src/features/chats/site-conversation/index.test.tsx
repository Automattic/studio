import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearComposerDrafts } from '@/features/composer';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { createTestQueryClient, renderApp } from '@/test/render';
import type { SiteConversation, SiteConversationSummary, UserPreferences } from '@/data/core';

const FIRST = '2026-12-22T21:30:18+00:00';
const LATER = '2026-12-22T21:35:00+00:00';
const messages: SiteConversation[ 'messages' ] = [
	{ id: 'm1', role: 'user', text: 'Is the menu live?', author: 'Chris Huber' },
	{ id: 'm2', role: 'assistant', text: 'It is live.', agent: 'site-agent' },
	{ id: 'm3', role: 'assistant', text: 'I checked too.', agent: 'franklin' },
];

beforeEach( () => {
	localStorage.clear();
	clearComposerDrafts();
	vi.useFakeTimers( { shouldAdvanceTime: true } );
} );
afterEach( () => {
	vi.useRealTimers();
} );

function setup( { multiplayer = true, path = '/', hasAgents = true } = {} ) {
	let list: SiteConversationSummary[] = [
		{ id: 'u1-abc', title: 'Spring menu', updatedAt: FIRST },
		{ id: 'u1-def', updatedAt: FIRST },
	];
	let conversation: SiteConversation = { id: 'u1-abc', updatedAt: FIRST, messages };
	// The first agent refuses this person.
	const answer = < T, >( agentId: string, value: T ) => {
		if ( agentId === 'private-agent' ) throw new Error( 'Forbidden' );
		return value;
	};
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			preferences: { autoCollapseSites: false, multiplayer } as UserPreferences,
		},
		{
			listAccountSites: async ( provider ) =>
				( provider === 'wpcom'
					? [
							{
								id: 123,
								inSidebar: true,
								url: 'https://example.test',
								name: 'Bakery',
								syncSupport: 'syncable',
								agents: hasAgents
									? [
											{ id: 'private-agent', name: 'Private Bot' },
											{ id: 'site-agent', name: 'Baker Bot' },
									  ]
									: [],
							},
					  ]
					: [] ) as never,
			listSiteConversations: async ( _provider, _id, agentId ) => answer( agentId, list ),
			listConversationAgents: async () => [ { id: 'franklin', name: 'Franklin' } ],
			getSiteConversation: async ( _provider, _id, agentId ) => answer( agentId, conversation ),
		}
	);
	return {
		...renderApp( { connector, queryClient: createTestQueryClient(), path } ),
		receive( text: string ) {
			list = [
				{ ...list[ 0 ], updatedAt: LATER },
				{ id: 'u2-new', title: 'Summer menu', updatedAt: LATER },
				list[ 1 ],
			];
			conversation = {
				...conversation,
				updatedAt: LATER,
				messages: [ ...messages, { id: 'm4', role: 'user', text, author: 'Ana' } ],
			};
		},
	};
}

const pass = ( ms: number ) => act( () => vi.advanceTimersByTimeAsync( ms ) );
const row = ( name: RegExp ) => screen.findByRole( 'button', { name } );

it( 'lists a site’s conversations, marks new messages unread, and follows an open one', async () => {
	const { connector, receive, user } = setup();
	expect( await row( /^Untitled conversation/ ) ).toBeVisible();
	const conversation = await row( /^Spring menu/ );
	expect( within( conversation ).queryByText( 'Unread' ) ).not.toBeInTheDocument();

	receive( 'Thanks both!' );
	await pass( 30_000 );
	expect( await row( /^Spring menu.*Unread/ ) ).toBeVisible();
	// Someone else started this one after the first listing.
	expect( await row( /^Summer menu.*Unread/ ) ).toBeVisible();
	expect( await row( /^Untitled conversation/ ) ).not.toHaveAccessibleName( /Unread/ );

	await user.click( await row( /^Spring menu/ ) );
	expect( await screen.findByText( 'Chris Huber' ) ).toBeVisible();
	expect( screen.getByText( 'Is the menu live?' ) ).toBeVisible();
	expect( screen.getByText( 'Baker Bot' ) ).toBeVisible();
	expect( screen.getByText( 'Franklin' ) ).toBeVisible();
	await waitFor( async () =>
		expect( await row( /^Spring menu/ ) ).not.toHaveAccessibleName( /Unread/ )
	);
	expect( connector.listSiteConversations ).toHaveBeenCalledWith( 'wpcom', 123, 'site-agent' );
} );

it( 'shows a message that arrives while the conversation is open', async () => {
	const { receive } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	receive( 'Thanks both!' );
	await pass( 5_000 );
	expect( await screen.findByText( 'Thanks both!' ) ).toBeVisible();
	expect( screen.getByText( 'Ana' ) ).toBeVisible();
} );

it.each( [
	[ 'existing', 'main' ],
	[ 'not created yet', null ],
] )(
	'opens a channel chat (%s) and follows the thread the site starts',
	async ( _case, mainConversationId ) => {
		const { connector, user, history } = setup();
		let answered = false;
		connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
			switch ( action ) {
				case 'listChannels':
					return [ { id: '42', name: 'Kitchen', mainConversationId, threads: [] } ];
				case 'openChannel':
					return { id: 'main' };
				case 'readChannelConversation':
					return input?.conversation === 'thread'
						? {
								id: 'thread',
								channelId: '42',
								messages: [
									{ id: 'reply', role: 'assistant', text: 'Ready to serve.', agent: 'franklin' },
								],
						  }
						: {
								id: 'main',
								channelId: '42',
								isMain: true,
								messages: [
									...messages,
									...( answered
										? [
												{
													id: 'posted',
													role: 'user',
													text: 'Is lunch ready?',
													author: 'Ana',
													thread: {
														id: 'thread',
														title: 'Lunch plans',
														messageCount: 2,
														updatedAt: LATER,
													},
												},
										  ]
										: [] ),
								],
						  };
				default:
					return null;
			}
		} );
		const channel = await row( /^Kitchen$/ );
		const opens = () =>
			connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'openChannel' );
		expect( opens() ).toHaveLength( 0 );
		await user.click( channel );
		const composer = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
		expect( screen.getByText( 'Chris Huber' ) ).toBeVisible();
		expect( opens() ).toEqual(
			mainConversationId ? [] : [ [ 'wpcom', 'openChannel', { site: '123', channel: '42' } ] ]
		);
		connector.sendSiteConversationMessage.mockReturnValue( new Promise( () => {} ) );
		await user.type( composer, 'Is lunch ready?{Enter}' );
		expect( connector.sendSiteConversationMessage.mock.lastCall?.slice( 3 ) ).toEqual( [
			'main',
			{ text: 'Is lunch ready?', mentions: [] },
		] );
		expect( screen.queryByRole( 'link', { name: /Lunch plans/ } ) ).not.toBeInTheDocument();
		answered = true;
		await pass( 2_000 );
		const link = await screen.findByRole( 'link', { name: /Lunch plans.*2 messages/ } );
		expect( link.querySelector( 'time' ) ).toHaveAttribute(
			'datetime',
			new Date( LATER ).toISOString()
		);
		await user.click( link );
		expect( await screen.findByText( 'Ready to serve.' ) ).toBeVisible();
		expect( decodeURIComponent( history.location.pathname ) ).toBe(
			'/sites/wpcom:123/conversations/thread'
		);
	}
);

it( 'offers to retry a conversation the site can’t return', async () => {
	const { connector, user } = setup( { path: '/' } );
	connector.getSiteConversation
		.mockRejectedValueOnce( new Error( 'Offline' ) )
		.mockRejectedValueOnce( new Error( 'Offline' ) );
	await user.click( await row( /^Spring menu/ ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'could not load' );
	await user.click( screen.getByRole( 'button', { name: 'Retry' } ) );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
} );

it( 'asks the site for nothing when multiplayer mode is off', async () => {
	const { connector, history } = setup( {
		multiplayer: false,
		path: '/sites/wpcom:123/conversations/u1-abc',
	} );
	expect( ( await screen.findAllByText( 'Bakery' ) )[ 0 ] ).toBeInTheDocument();
	await pass( 60_000 );
	expect( connector.listSiteConversations ).not.toHaveBeenCalled();
	expect( connector.getSiteConversation ).not.toHaveBeenCalled();
	expect( connector.runSitesAction ).not.toHaveBeenCalled();
	// Its address opens a new chat instead of an empty page.
	expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:123/new' );
} );

it( 'says so when no bot can read the conversation', async () => {
	const { connector } = setup( {
		hasAgents: false,
		path: '/sites/wpcom:123/conversations/u1-abc',
	} );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'could not load' );
	await pass( 30_000 );
	expect( connector.runSitesAction ).not.toHaveBeenCalled();
} );

it( 'sends a message that mentions a bot, and shows who answers', async () => {
	const { connector, receive, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	let finish = () => {};
	connector.sendSiteConversationMessage.mockReturnValue(
		new Promise< void >( ( resolve ) => ( finish = resolve ) )
	);
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'Thanks @Fra' );
	await user.click( await screen.findByRole( 'option', { name: /Franklin/ } ) );
	await user.keyboard( '{Enter}' );

	expect( await screen.findByText( 'Thanks @Franklin' ) ).toBeVisible();
	expect( screen.getByText( 'Working' ) ).toBeVisible();
	// The first agent refuses this person, so the message goes through the one that let them read.
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledWith(
		'wpcom',
		123,
		'site-agent',
		'u1-abc',
		{ text: 'Thanks @Franklin', mentions: [ { type: 'agent', id: 'franklin' } ] }
	);
	receive( 'Thanks @Franklin' );
	await pass( 2_000 );
	expect( await screen.findByText( 'Ana' ) ).toBeVisible();
	expect( screen.getAllByText( 'Thanks @Franklin' ) ).toHaveLength( 1 );
	finish();
	await waitFor( () => expect( screen.queryByText( 'Working' ) ).not.toBeInTheDocument() );
} );

it( 'mentions a person in the conversation', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'members'
			? { canUpdate: false, members: [ { type: 'person', id: '5', name: 'Dana Baker' } ] }
			: []
	);
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'Hi @dan' );
	await user.click( await screen.findByRole( 'option', { name: /Dana Baker/ } ) );
	await user.keyboard( '{Enter}' );
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledWith(
		'wpcom',
		123,
		'site-agent',
		'u1-abc',
		{ text: 'Hi @Dana Baker', mentions: [ { type: 'user', id: '5' } ] }
	);
} );

it( 'puts a message the site didn’t take back in the composer', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	connector.sendSiteConversationMessage.mockRejectedValue( new Error( 'Offline' ) );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'Hello all{Enter}' );
	expect( await screen.findByText( 'Couldn’t send the message' ) ).toBeVisible();
	await waitFor( () => expect( composer ).toHaveTextContent( 'Hello all' ) );
} );

it( 'offers to send a failed message again when the next one is being written', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	let fail = ( _error: Error ) => {};
	connector.sendSiteConversationMessage.mockReturnValueOnce(
		new Promise< void >( ( _resolve, reject ) => ( fail = reject ) )
	);
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'Hello all{Enter}' );
	await user.type( composer, 'Next' );
	await pass( 1_000 );
	fail( new Error( 'Offline' ) );
	await user.click( await screen.findByRole( 'button', { name: 'Try again' } ) );
	expect( composer ).toHaveTextContent( 'Next' );
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledTimes( 2 );
	expect( connector.sendSiteConversationMessage.mock.lastCall?.[ 4 ] ).toEqual( {
		text: 'Hello all',
		mentions: [],
	} );
} );

it( 'keeps both messages when two fail together', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const fails: Array< ( error: Error ) => void > = [];
	connector.sendSiteConversationMessage.mockImplementation(
		() => new Promise< void >( ( _resolve, reject ) => fails.push( reject ) )
	);
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'First{Enter}' );
	await user.type( composer, 'Second{Enter}' );
	await pass( 1_000 );
	fails.forEach( ( fail ) => fail( new Error( 'Offline' ) ) );
	const retry = await screen.findByRole( 'button', { name: 'Try again' } );
	await waitFor( () => expect( composer ).toHaveTextContent( /First|Second/ ) );
	const other = composer.textContent.includes( 'First' ) ? 'Second' : 'First';

	// The site had the other one after all, so it isn't sent twice.
	const conversation = await connector.getSiteConversation( 'wpcom', 123, 'site-agent', 'u1-abc' );
	connector.getSiteConversation.mockResolvedValue( {
		...conversation,
		messages: [ ...conversation.messages, { id: 'late', role: 'user', text: other } ],
	} );
	await user.click( retry );
	expect( await screen.findByText( other ) ).toBeVisible();
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledTimes( 2 );
	await waitFor( () => expect( retry ).not.toBeInTheDocument() );
} );

import { INSPECTOR_BRIDGE_PREFIX } from '@studio/agent/protocol/inspector/page-script';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearComposerDrafts, hasComposerDraft, saveComposerDraft } from '@/features/composer';
import { composerText } from '@/test/composer-input';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { deferred } from '@/test/deferred';
import { createTestQueryClient, renderApp } from '@/test/render';
import type { SiteConversation, SiteConversationSummary, UserPreferences } from '@/data/core';
import type { SiteMembers, SiteMention } from '@studio/providers';

const channelList = < T, >( channels: T[] ) => ( { channels, addedThreads: [] } );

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

function setup( {
	multiplayer = true,
	path = '/',
	hasAgents = true,
	hasChannels = false,
	market = false,
	gcTime = Infinity,
	preferences = {} as Partial< UserPreferences >,
} = {} ) {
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
			preferences: { autoCollapseSites: false, multiplayer, ...preferences } as UserPreferences,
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
								syncSupport: hasChannels ? 'missing-permissions' : 'syncable',
								...( hasChannels && { hasChannels } ),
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
	if ( market ) {
		const original = connector.listAccountSites.getMockImplementation()!;
		connector.listAccountSites.mockImplementation( async ( ...args ) => {
			const sites = await original( ...args );
			const first = sites[ 0 ];
			return first && 'syncSupport' in first
				? [ ...sites, { ...first, id: 456, name: 'Market', url: 'https://market.test' } ]
				: sites;
		} );
	}
	const queryClient = createTestQueryClient();
	const defaults = queryClient.getDefaultOptions();
	queryClient.setDefaultOptions( { ...defaults, queries: { ...defaults.queries, gcTime } } );
	return {
		...renderApp( { connector, queryClient, path } ),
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

it.each( [ true, false ] )(
	'marks new main messages unread only when activity is available (%s)',
	async ( supported ) => {
		const { connector, user } = setup();
		let mainActivityAt = FIRST;
		let threadActivity = FIRST;
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			if ( action === 'listChannels' )
				return channelList( [
					{
						id: '42',
						name: 'Kitchen',
						mainConversationId: 'main',
						...( supported && { mainActivityAt } ),
						threads: [ { id: 'lunch', title: 'Lunch plans', updatedAt: threadActivity } ],
					},
				] );
			if ( action === 'readChannelConversation' )
				return { id: 'main', channelId: '42', isMain: true, updatedAt: mainActivityAt, messages };
			return null;
		} );
		expect( await row( /^Kitchen$/ ) ).toBeVisible();
		mainActivityAt = LATER;
		await pass( 30_100 );
		const kitchen = await row( supported ? /^Kitchen Unread$/ : /^Kitchen$/ );
		if ( supported ) expect( within( kitchen ).getAllByLabelText( 'Unread' ) ).toHaveLength( 1 );
		await user.click( kitchen );
		expect( await row( /^Kitchen$/ ) ).toHaveAttribute( 'aria-current', 'page' );
		mainActivityAt = new Date( Date.now() ).toISOString();
		await pass( 30_100 );
		expect( await row( /^Kitchen$/ ) ).toHaveAttribute( 'aria-current', 'page' );
		await openEarlierChats( user );
		await user.click( await row( /^Spring menu/ ) );
		expect( await row( /^Kitchen$/ ) ).toBeVisible();
		threadActivity = mainActivityAt = new Date( Date.now() ).toISOString();
		await pass( 30_100 );
		await user.click(
			screen.getByRole( 'button', { name: 'Threads for Kitchen', expanded: true } )
		);
		expect( within( await row( /^Kitchen Unread$/ ) ).getAllByLabelText( 'Unread' ) ).toHaveLength(
			1
		);
	}
);

it( 'opens a link to the site in a message through the site’s own connection', async () => {
	const { connector, user } = setup();
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' )
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
			] );
		if ( action === 'readChannelConversation' )
			return {
				id: 'main',
				channelId: '42',
				isMain: true,
				updatedAt: FIRST,
				messages: [
					{
						id: 'a',
						role: 'assistant',
						text: '[Menu](https://example.test/menu/) and [docs](https://wordpress.org/)',
						author: 'Baker Bot',
					},
				],
			};
		return null;
	} );
	await user.click( await row( /^Kitchen$/ ) );
	fireEvent.click( await screen.findByRole( 'link', { name: 'Menu' } ), { metaKey: true } );
	expect( connector.openExternalUrl ).toHaveBeenLastCalledWith(
		'https://example.test/menu/',
		'wpcom:123'
	);
	await user.click( screen.getByRole( 'link', { name: 'docs' } ) );
	expect( connector.openExternalUrl ).toHaveBeenLastCalledWith( 'https://wordpress.org/' );
} );

it.each( [ 'main', 'thread', 'older', 'added' ] )(
	'shows a new mention for %s and clears it when opened',
	async ( target ) => {
		vi.setSystemTime( new Date( '2027-01-05T00:00:00Z' ) );
		const isMain = target === 'main';
		const added = target === 'added';
		const { connector, user } = setup( { hasAgents: ! added, hasChannels: added } );
		const newAt = new Date().toISOString();
		const thread = {
			id: target,
			title: 'Lunch plans',
			updatedAt: target === 'older' ? FIRST : newAt,
		};
		const mention: SiteMention = {
			conversationId: target,
			conversationTitle: 'Lunch plans',
			channel: { id: added ? '89' : '42', name: 'Kitchen' },
			messageId: 'old',
			author: { displayName: 'Rich' },
			preview: 'Hi!',
			createdAt: FIRST,
		};
		let mentions = [ mention ];
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			if ( action === 'listMentions' ) return mentions;
			if ( action === 'listChannels' )
				return {
					channels: added
						? []
						: [
								{
									id: '42',
									name: 'Kitchen',
									mainConversationId: 'main',
									threads: isMain ? [] : [ thread ],
								},
						  ],
					addedThreads: added ? [ { ...thread, channelId: '89' } ] : [],
				};
			if ( action === 'readChannelConversation' )
				return { id: target, channelId: mention.channel?.id, isMain, updatedAt: newAt, messages };
			return null;
		} );
		await row( added ? /^Lunch plans/ : /^Kitchen$/ );
		await waitFor( () =>
			expect(
				connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'listMentions' )
			).toHaveLength( 1 )
		);
		expect( screen.queryByLabelText( 'You were mentioned' ) ).not.toBeInTheDocument();
		mentions = [ { ...mention, messageId: 'new', createdAt: newAt }, mention ];
		// A hidden sidebar still checks, for the desktop alert.
		await user.click( screen.getByRole( 'button', { name: 'Hide sidebar' } ) );
		await pass( 30_100 );
		expect(
			connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'listMentions' )
		).toHaveLength( 2 );
		await user.click( screen.getByRole( 'button', { name: 'Show sidebar' } ) );
		expect(
			within( await row( added ? /^Lunch plans/ : /^Kitchen/ ) ).getByLabelText(
				'You were mentioned'
			)
		).toBeVisible();
		if ( target === 'older' ) return; // The sidebar does not list the older thread.
		if ( target === 'thread' )
			await user.click( screen.getByRole( 'button', { name: 'Threads for Kitchen' } ) );
		const targetRow = await row( isMain ? /^Kitchen/ : /^Lunch plans/ );
		expect( within( targetRow ).getByLabelText( 'You were mentioned' ) ).toBeVisible();
		await user.click( targetRow );
		await screen.findByText( 'Is the menu live?' );
		expect( screen.queryByLabelText( 'You were mentioned' ) ).not.toBeInTheDocument();
		if ( added ) return;
		await user.click( await row( /^General$/ ) );
		await waitFor( () => expect( targetRow ).not.toHaveAttribute( 'aria-current', 'page' ) );
		expect( screen.queryByLabelText( 'You were mentioned' ) ).not.toBeInTheDocument();
	}
);

it( 'backs off when the site does not support mentions', async () => {
	const { connector } = setup();
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'listChannels'
			? channelList( [ { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] } ] )
			: null
	);
	const mentionReads = () =>
		connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'listMentions' );
	await row( /^Kitchen$/ );
	await waitFor( () => expect( mentionReads() ).toHaveLength( 1 ) );
	await pass( 4 * 60_000 );
	expect( mentionReads() ).toHaveLength( 1 );
	await pass( 61_000 );
	expect( mentionReads() ).toHaveLength( 2 );
} );

it( 'opens the chat from a desktop mention alert', async () => {
	const { connector, history } = setup();
	expect( await row( /^Earlier chats$/ ) ).toHaveAttribute( 'aria-expanded', 'false' );
	act( () =>
		connector.emit( 'onOpenSiteConversation', { siteId: 'wpcom:123', conversationId: 'u1-abc' } )
	);
	await waitFor( () => expect( history.location.pathname ).toMatch( /\/conversations\/u1-abc$/ ) );
	expect( await row( /^Spring menu$/ ) ).toHaveAttribute( 'aria-current', 'page' );
} );

it( 'marks the first channel someone is added to as unread', async () => {
	const { connector } = setup();
	let channels: Parameters< typeof channelList >[ 0 ] = [];
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'listChannels' ? channelList( channels ) : null
	);
	await row( /^Earlier chats$/ );
	channels = [
		{ id: '42', name: 'Kitchen', mainConversationId: 'main', mainActivityAt: FIRST, threads: [] },
	];
	await pass( 30_100 );
	expect( await row( /^Kitchen Unread$/ ) ).toBeVisible();
} );

it.each( [ 'channel', 'thread' ] as const )(
	'confirms leaving a directly joined %s and forgets its saved state',
	async ( scope ) => {
		const channel = scope === 'channel';
		const id = channel ? 'main' : 'lunch';
		const site = 'wpcom:123';
		const { connector, user, history } = setup( {
			path: `/sites/${ site }/conversations/${ id }`,
		} );
		const thread = {
			id: 'lunch',
			title: 'Lunch plans',
			channelId: '42',
			updatedAt: new Date().toISOString(),
		};
		connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
		const draftKey = `site-conversation:${ site }/${ id }`;
		saveComposerDraft( draftKey, { text: 'Draft', attachments: [] } );
		let left = false;
		let fail = true;
		const removeInput = {
			site: '123',
			member: 'user:5',
			...( channel ? { channel: '42' } : { conversation: id } ),
		};
		connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
			switch ( action ) {
				case 'listChannels':
					return channelList(
						left && channel
							? []
							: [
									{
										id: '42',
										name: 'Kitchen',
										mainConversationId: 'main',
										visibility: 'members',
										threads: left ? [] : [ thread ],
									},
							  ]
					);
				case 'readChannelConversation':
					return {
						id: input?.conversation,
						channelId: '42',
						isMain: input?.conversation === 'main',
						viewer: 'user:5',
						messages,
						updatedAt: FIRST,
					};
				case 'members':
					return {
						canUpdate: false,
						members: [ { type: 'person', id: '5', name: 'Dana', inherited: false } ],
					};
				case 'listChannelThreads':
					return { threads: [ thread ], nextOffset: null };
				case 'removeMember':
					if ( fail ) throw new Error( 'The site refused this change.' );
					left = true;
					return { success: true };
				default:
					return null;
			}
		} );
		await screen.findByText( 'Is the menu live?' );
		expect( connector.runSitesAction ).not.toHaveBeenCalledWith( 'wpcom', 'members', {
			site: '123',
			channel: '42',
		} );
		const header = within( screen.getByRole( 'banner' ) );
		await user.click(
			header.getByRole( 'button', { name: channel ? 'Channel actions' : 'Thread actions' } )
		);
		await user.click( await screen.findByRole( 'menuitem', { name: `Leave ${ scope }` } ) );
		const dialog = within(
			await screen.findByRole( 'alertdialog', {
				name: channel ? 'Leave Kitchen?' : 'Leave Lunch plans?',
			} )
		);
		const confirm = dialog.getByRole( 'button', { name: 'Leave' } );
		await user.click( confirm );
		expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent(
			'The site refused this change.'
		);
		expect( hasComposerDraft( draftKey ) ).toBe( true );
		fail = false;
		await user.click( dialog.getByRole( 'button', { name: 'Leave' } ) );
		await waitFor( () =>
			expect(
				connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'removeMember' )
			).toHaveLength( 2 )
		);
		// Following is separate from membership, and is put back when the site refuses.
		expect(
			connector.runSitesAction.mock.calls
				.filter( ( [ , action ] ) => action === 'setThreadJoined' )
				.map( ( [ , , input ] ) => input?.joined )
		).toEqual( channel ? [] : [ 'false', 'true', 'false' ] );
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( `/sites/${ site }` )
		);
		await waitFor( () =>
			expect(
				screen.queryByRole( 'button', { name: channel ? /^Kitchen/ : /^Lunch plans/ } )
			).not.toBeInTheDocument()
		);
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'removeMember', removeInput );
		expect( hasComposerDraft( draftKey ) ).toBe( false );
		expect(
			localStorage.getItem( `studio-ui-site-conversation-seen:${ site }/${ id }` )
		).toBeNull();
	}
);

it( 'does not offer to leave a thread when membership is inherited', async () => {
	const { connector, run, user } = setupThreads( { path: threadPath, joined: true } );
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		if ( action === 'members' )
			return {
				canUpdate: false,
				members: [ { type: 'person', id: '5', name: 'Dana', inherited: true } ],
			};
		if ( action === 'readChannelConversation' )
			return {
				...( ( await run( provider, action, input ) ) as SiteConversation ),
				viewer: 'user:5',
			};
		return run( provider, action, input );
	} );
	const header = within( await screen.findByRole( 'banner' ) );
	await user.click( await header.findByRole( 'button', { name: 'Thread actions' } ) );
	expect( await screen.findByRole( 'menuitem', { name: 'Unfollow thread' } ) ).toBeVisible();
	expect( screen.queryByRole( 'menuitem', { name: 'Leave thread' } ) ).not.toBeInTheDocument();
} );

it( 'opens a directly shared thread without its channel and moves it when the channel becomes readable', async () => {
	const { connector, user } = setup();
	const shared = { id: 'shared', title: 'Lunch plans', channelId: '42', updatedAt: FIRST };
	let thread = shared;
	let canReadChannel = false;
	connector.listSiteConversations.mockResolvedValue( [ shared ] );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		switch ( action ) {
			case 'listChannels':
				return canReadChannel
					? channelList( [
							{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [ thread ] },
					  ] )
					: { channels: [], addedThreads: [ thread ] };
			case 'readChannelConversation':
				return { ...thread, messages };
			default:
				return null;
		}
	} );
	const sharedRow = await row( /^Lunch plans$/ );
	expect( sharedRow ).toHaveAccessibleDescription( 'Thread on the site' );
	expect( screen.queryByRole( 'button', { name: 'Kitchen' } ) ).not.toBeInTheDocument();
	thread = { ...shared, updatedAt: new Date().toISOString() };
	await pass( 30_100 );
	const unread = await row( /^Lunch plans Unread$/ );
	unread.focus();
	await user.keyboard( '{Enter}' );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	expect( screen.getByRole( 'combobox', { name: 'Message this thread' } ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Lunch plans', current: 'page' } ) ).toBeVisible();
	const header = within( screen.getByRole( 'banner' ) );
	expect( header.getByText( 'Lunch plans' ) ).toHaveAttribute( 'aria-current', 'page' );
	expect( header.queryByRole( 'link', { name: 'Kitchen' } ) ).not.toBeInTheDocument();
	expect( header.queryByRole( 'button', { name: 'Join' } ) ).not.toBeInTheDocument();
	canReadChannel = true;
	await pass( 30_100 );
	const threads = within( await screen.findByRole( 'group', { name: 'Kitchen threads' } ) );
	expect( threads.getByRole( 'button', { name: 'Lunch plans', current: 'page' } ) ).toBeVisible();
	expect( screen.getAllByRole( 'button', { name: 'Lunch plans' } ) ).toHaveLength( 1 );
	expect( header.getByRole( 'link', { name: 'Kitchen' } ) ).toBeVisible();
} );

it.each( [
	{
		access: { canUpdate: true, canDelete: true, viewer: 'user:5' },
		items: [ 'Channel settings', 'Bots in this channel', 'Leave channel', 'Delete channel' ],
	},
	{
		access: { canUpdate: false, canDelete: false },
		items: [ 'Bots in this channel' ],
	},
] )(
	'opens the channel menu without asking when the site already said $access',
	async ( { access, items } ) => {
		const { connector, user } = setup();
		connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
			action === 'listChannels'
				? channelList( [
						{ id: '42', name: 'Kitchen', mainConversationId: null, threads: [], access },
				  ] )
				: null
		);
		await user.click(
			await screen.findByRole( 'button', { name: 'Channel actions for Kitchen' } )
		);
		expect( screen.getAllByRole( 'menuitem' ).map( ( item ) => item.textContent ) ).toEqual(
			items
		);
		for ( const action of [ 'members', 'openChannel', 'readChannelConversation' ] ) {
			expect( connector.runSitesAction ).not.toHaveBeenCalledWith(
				'wpcom',
				action,
				expect.anything()
			);
		}
	}
);

it.each( [
	[ { viewer: 'user:5' }, 'Leave thread' ],
	[ {}, 'Unfollow thread' ],
] )( 'opens the thread menu without asking when the site said %j', async ( access, name ) => {
	const { connector, user } = setup();
	const thread = { id: 'lunch', title: 'Lunch plans', updatedAt: new Date().toISOString(), access };
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'listChannels'
			? channelList( [
					{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [ thread ] },
			  ] )
			: null
	);
	await user.click( await screen.findByRole( 'button', { name: 'Threads for Kitchen' } ) );
	await user.click(
		await screen.findByRole( 'button', { name: 'Thread actions for Lunch plans' } )
	);
	expect( screen.getByRole( 'menuitem', { name } ) ).toBeVisible();
	for ( const action of [ 'members', 'readChannelConversation' ] ) {
		expect( connector.runSitesAction ).not.toHaveBeenCalledWith(
			'wpcom',
			action,
			expect.anything()
		);
	}
} );

it( 'opens the channel menu while the site is still checking access', async () => {
	const { connector, user } = setup();
	const members = deferred< object >();
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' )
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
			] );
		return action === 'members' ? members.promise : null;
	} );
	const button = await screen.findByRole( 'button', { name: 'Channel actions for Kitchen' } );
	button.focus();
	await user.keyboard( '{Enter}' );
	expect( await screen.findByRole( 'menuitem', { name: /Checking access…/ } ) ).toBeVisible();
	await act( async () => members.resolve( { members: [], canUpdate: true } ) );
	expect( await screen.findByRole( 'menuitem', { name: 'Channel settings' } ) ).toBeVisible();
	expect( screen.getByRole( 'menuitem', { name: 'Delete channel' } ) ).toBeVisible();
	expect( screen.queryByRole( 'menuitem', { name: /Checking access…/ } ) ).not.toBeInTheDocument();
	await user.keyboard( '{Enter}' );
	expect( await screen.findByRole( 'dialog', { name: 'Channel settings' } ) ).toBeVisible();
} );

it( 'confirms once, keeps a failed deletion, and clears only the deleted channel and threads on retry', async () => {
	const site = 'wpcom:123';
	const thread = { id: 'thread', title: 'Today’s specials', updatedAt: new Date().toISOString() };
	const kitchen = { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [ thread ] };
	const pantry = { id: '43', name: 'Pantry', mainConversationId: 'other', threads: [] };
	const ids = [ 'main', 'thread', 'unfollowed', 'other' ];
	const { connector, user, history } = setup( {
		preferences: {
			sidebarPins: ids.map( ( id ) => `chat:${ id }` ),
			sidebarChatOrder: { [ site ]: ids },
		},
	} );
	const first = deferred< Error >();
	const stale = deferred< ( typeof kitchen )[] >();
	let polling = false;
	let attempts = 0;
	let deleted = false;
	const draftKey = ( id: string ) => `site-conversation:${ site }/${ id }`;
	for ( const id of ids ) {
		saveComposerDraft( draftKey( id ), { text: 'Draft', attachments: [] } );
		localStorage.setItem(
			`studio-ui-site-conversation-seen:${ site }/${ id }`,
			JSON.stringify( FIRST )
		);
	}
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		switch ( action ) {
			case 'listChannels':
				return channelList(
					deleted ? [ pantry ] : polling ? await stale.promise : [ kitchen, pantry ]
				);
			case 'members':
				return {
					members: [ { type: 'person', id: '5', name: 'Dana', inherited: false } ],
					canUpdate: attempts === 0 || input?.channel === '42',
				};
			case 'readChannelConversation':
				return {
					id: input?.conversation,
					channelId: input?.conversation === 'other' ? '43' : '42',
					isMain: input?.conversation === 'main' || input?.conversation === 'other',
					viewer: 'user:5',
					messages,
				};
			case 'listChannelThreads':
				return input?.offset === '0'
					? { threads: [ thread ], nextOffset: 30 }
					: { threads: attempts === 0 ? [ { id: 'unfollowed' } ] : [], nextOffset: null };
			case 'deleteChannel':
				if ( ++attempts === 1 ) throw await first.promise;
				deleted = true;
				return { deleted: true };
			default:
				return null;
		}
	} );
	await user.click( await row( /^Kitchen(?: Unread)?$/ ) );
	const headerMenu = await screen.findByRole( 'button', { name: 'Channel actions' } );
	const ask = async ( menu: HTMLElement ) => {
		await user.click( menu );
		// Also after a deletion failed.
		expect( await screen.findByRole( 'menuitem', { name: 'Leave channel' } ) ).toBeVisible();
		await user.click( screen.getByRole( 'menuitem', { name: 'Delete channel' } ) );
		return screen.findByRole( 'alertdialog', { name: 'Delete Kitchen?' } );
	};
	const confirmation = await ask( headerMenu );
	expect( confirmation ).toHaveAccessibleDescription(
		/threads.*messages for everyone.*can’t be undone/i
	);
	expect( within( confirmation ).getByRole( 'button', { name: 'Cancel' } ) ).toHaveFocus();
	await user.click( within( confirmation ).getByRole( 'button', { name: 'Cancel' } ) );
	expect( attempts ).toBe( 0 );
	await user.click( await row( /^Today’s specials/ ) );
	const dialog = within(
		await ask( screen.getByRole( 'button', { name: 'Channel actions for Kitchen' } ) )
	);
	const confirm = dialog.getByRole( 'button', { name: 'Delete' } );
	act( () => {
		fireEvent.click( confirm );
		fireEvent.click( confirm );
	} );
	await waitFor( () => expect( attempts ).toBe( 1 ) );
	await act( async () =>
		first.resolve( new Error( 'The site didn’t complete the channel request.' ) )
	);
	expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent(
		'The site didn’t complete the channel request.'
	);
	expect( history.location.pathname ).toMatch( /\/conversations\/thread$/ );
	expect( hasComposerDraft( draftKey( 'unfollowed' ) ) ).toBe( true );
	await user.click( dialog.getByRole( 'button', { name: 'Cancel' } ) );
	const retry = within(
		await ask( screen.getByRole( 'button', { name: 'Channel actions for Kitchen' } ) )
	);
	polling = true;
	await pass( 30_000 );
	await user.click( retry.getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () =>
		expect( decodeURIComponent( history.location.pathname ) ).toBe( `/sites/${ site }` )
	);
	await waitFor( () =>
		expect( screen.queryByRole( 'button', { name: 'Kitchen' } ) ).not.toBeInTheDocument()
	);
	await act( async () => stale.resolve( [ kitchen, pantry ] ) );
	expect( screen.queryByRole( 'button', { name: /^Kitchen/ } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: /^Today’s specials/ } ) ).not.toBeInTheDocument();
	expect( await row( /^Pantry$/ ) ).toBeVisible();
	expect( attempts ).toBe( 2 );
	for ( const id of ids ) {
		expect( hasComposerDraft( draftKey( id ) ) ).toBe( id === 'other' );
		expect(
			localStorage.getItem( `studio-ui-site-conversation-seen:${ site }/${ id }` ) !== null
		).toBe( id === 'other' );
	}
	expect( connector.state.preferences.sidebarPins ).toEqual( [ 'chat:other' ] );
	expect( connector.state.preferences.sidebarChatOrder ).toEqual( { [ site ]: [ 'other' ] } );
} );

const pass = ( ms: number ) => act( () => vi.advanceTimersByTimeAsync( ms ) );
const row = ( name: RegExp ) => screen.findByRole( 'button', { name } );

async function openEarlierChats( user: ReturnType< typeof setup >[ 'user' ] ) {
	await user.click(
		await screen.findByRole( 'button', { name: /^Earlier chats/, expanded: false } )
	);
}

async function openKitchen(
	conversation: Pick< SiteConversation, 'messages' | 'viewer' >,
	members: () => SiteMembers | Promise< SiteMembers > = () => ( { members: [], canUpdate: false } )
) {
	const { connector, user } = setup();
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' )
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
			] );
		if ( action === 'readChannelConversation' )
			return { id: 'main', channelId: '42', isMain: true, ...conversation };
		if ( action === 'members' ) return members();
		return null;
	} );
	await user.click( await row( /^Kitchen(?: Unread)?$/ ) );
	return { connector, user };
}

it( 'keeps your message on the right and another person’s on the left while their avatar loads', async () => {
	const members = deferred< SiteMembers >();
	const { connector, user } = await openKitchen(
		{
			viewer: 'user:17',
			messages: [
				{ id: 'own', role: 'user', authorId: '17', author: 'Chris', text: 'Menu is ready.' },
				{
					id: 'peer',
					role: 'user',
					authorId: '42',
					author: 'Ana',
					text: '**Nice work!**',
					thread: { id: 'lunch', title: 'Lunch thread', messageCount: 1 },
				},
			],
		},
		() => members.promise
	);
	const own = await screen.findByRole( 'group', { name: 'Chris' } );
	const peer = screen.getByRole( 'group', { name: 'Ana' } );
	expect( own.querySelector( '[data-side="user"]' ) ).toHaveTextContent( 'Menu is ready.' );
	expect( peer.querySelector( '[data-side="peer"]' ) ).toHaveTextContent( '**Nice work!**' );
	expect( screen.queryByText( 'Chris', { exact: true } ) ).not.toBeInTheDocument();
	const heading = screen.getByText( 'Ana', { exact: true } );
	expect( heading.querySelector( '[data-initial="A"]' ) ).toBeVisible();
	expect( screen.getByRole( 'link', { name: /Lunch thread/ } ) ).toHaveAttribute( 'data-leading' );
	await act( async () =>
		members.resolve( {
			canUpdate: false,
			members: [
				{ type: 'person', id: '42', name: 'Ana', avatar: 'https://example.test/ana.png' },
			],
		} )
	);
	await waitFor( () =>
		expect( screen.getByText( 'Ana', { exact: true } ).querySelector( 'img' ) ).toHaveAttribute(
			'src',
			'https://example.test/ana.png'
		)
	);
	expect( peer.querySelector( '[data-side="peer"]' ) ).toBeVisible();
	await user.click( within( peer ).getByRole( 'button', { name: 'Copy message' } ) );
	expect( connector.copyText ).toHaveBeenCalledWith( '**Nice work!**' );
	expect( within( own ).getByRole( 'button', { name: 'Reply in thread' } ) ).toBeInTheDocument();
} );

it( 'shares a heading for the same author but separates two people with the same name', async () => {
	await openKitchen( {
		viewer: null,
		messages: [ '17', '17', '42' ].map( ( authorId, index ) => ( {
			id: String( index ),
			role: 'user',
			authorId,
			author: 'Ana',
			text: `Message ${ index + 1 }`,
		} ) ),
	} );
	expect( await screen.findAllByText( 'Ana', { exact: true } ) ).toHaveLength( 2 );
	expect( screen.getAllByRole( 'group', { name: 'Ana' } ) ).toHaveLength( 3 );
} );

it( 'keeps people’s messages as they were on sites that omit the viewer', async () => {
	await openKitchen( { messages: [ { ...messages[ 0 ], authorId: '17' } ] } );
	const message = await screen.findByRole( 'group', { name: 'Chris Huber' } );
	expect( message.querySelector( '[data-side="user"]' ) ).toHaveTextContent( 'Is the menu live?' );
	expect( screen.getByText( 'Chris Huber' ) ).toBeVisible();
} );

it( 'shows the bot’s name, avatar and Bot label above its answer', async () => {
	await openKitchen( { viewer: 'agent:site-agent', messages: [ messages[ 1 ] ] }, () => ( {
		canUpdate: false,
		members: [
			{
				type: 'bot',
				id: 'site-agent',
				name: 'Baker',
				avatar: 'https://example.test/baker.png',
				policy: {},
				overrides: {},
			},
		],
	} ) );
	const answer = await screen.findByRole( 'group', { name: 'Baker' } );
	expect( within( answer ).getByText( 'It is live.' ) ).toBeVisible();
	expect( screen.getByText( 'Bot', { exact: true } ) ).toBeVisible();
	expect( screen.getByText( 'Baker', { exact: true } ).querySelector( 'img' ) ).toHaveAttribute(
		'src',
		'https://example.test/baker.png'
	);
} );

it( 'mentions someone from their name, or shows them in the members', async () => {
	const bot = { type: 'bot' as const, policy: {}, overrides: {} };
	const { user } = await openKitchen(
		{
			viewer: 'user:17',
			messages: [
				{ id: 'peer', role: 'user', authorId: '42', author: 'Ana', text: 'Hi' },
				messages[ 2 ],
			],
		},
		() => ( {
			canUpdate: true,
			members: [
				{ type: 'person', id: '42', name: 'Ana', inherited: false },
				{ ...bot, id: 'franklin', name: 'Franklin' },
				{ ...bot, id: 'site-agent', name: 'Baker Bot' },
			],
		} )
	);
	await user.click( await screen.findByRole( 'button', { name: 'Ana' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Mention' } ) );
	const input = screen.getByRole( 'combobox' );
	expect( composerText( input ) ).toBe( '@[Ana](user:42) ' );
	await user.click( screen.getByRole( 'button', { name: 'Franklin Bot' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Mention' } ) );
	expect( composerText( input ) ).toBe( '@[Ana](user:42) @[Franklin](bot:franklin) ' );
	await user.click( screen.getByRole( 'button', { name: 'Franklin Bot' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'When it answers' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	expect( await dialog.findByRole( 'button', { name: 'Franklin Bot' } ) ).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	expect( dialog.getByRole( 'button', { name: 'Baker Bot Bot' } ) ).toHaveAttribute(
		'aria-expanded',
		'false'
	);
} );

it( 'lists a site’s conversations, marks new messages unread, and follows an open one', async () => {
	const { connector, receive, user } = setup();
	await openEarlierChats( user );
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

it( 'preloads a listed chat once through the bot that listed it, without marking it read', async () => {
	const { connector, user } = setup();
	await openEarlierChats( user );
	const chat = await row( /^Spring menu/ );
	await pass( 600 );
	const reads = () =>
		connector.getSiteConversation.mock.calls.filter( ( call ) => call[ 3 ] === 'u1-abc' );
	expect( reads() ).toEqual( [ [ 'wpcom', 123, 'site-agent', 'u1-abc' ] ] );
	const seen = 'studio-ui-site-conversation-seen:wpcom:123/u1-abc';
	expect( localStorage.getItem( seen ) ).toBeNull();
	await user.click( chat );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	expect( reads() ).toHaveLength( 1 );
	expect( localStorage.getItem( seen ) ).not.toBeNull();
} );

it( 'preloads the two most recent chats of all sites together', async () => {
	const { connector, user } = setup( { market: true } );
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action === 'listChannels' )
			return channelList(
				input?.site === '456'
					? [
							{
								id: '42',
								name: 'Kitchen',
								mainConversationId: 'main',
								mainActivityAt: FIRST,
								threads: [ { id: 'lunch', title: 'Lunch', updatedAt: '2026-12-22T21:40:00Z' } ],
							},
					  ]
					: []
			);
		return action === 'readChannelConversation' ? { id: input?.conversation, messages } : null;
	} );
	connector.listSiteConversations.mockImplementation( async ( _provider, site ) => [
		{ id: `old-${ site }`, title: `Old ${ site }`, updatedAt: FIRST },
		...( site === 456 ? [ { id: 'new', title: 'Fresh bread', updatedAt: LATER } ] : [] ),
	] );
	await row( /^Earlier chats/ );
	await pass( 2_000 );
	// A folded site's chats aren't what someone opens next.
	expect( connector.getSiteConversation.mock.calls.map( ( call ) => call[ 3 ] ) ).not.toContain(
		'new'
	);
	connector.getSiteConversation.mockClear();
	connector.runSitesAction.mockClear();
	await user.click( await row( /^Market/ ) );
	await waitFor( () =>
		expect( screen.getAllByRole( 'button', { name: /^Earlier chats/ } ) ).toHaveLength( 2 )
	);
	await pass( 2_000 );
	const reads = [
		...connector.getSiteConversation.mock.calls.map( ( call ) => call[ 3 ] ),
		...connector.runSitesAction.mock.calls.flatMap( ( [ , action, input ] ) =>
			action === 'readChannelConversation' ? [ input?.conversation ] : []
		),
	];
	expect( [ ...new Set( reads ) ].sort() ).toEqual( [ 'lunch', 'new' ] );
} );

it( 'offers to retry a site’s channels and chats, and keeps the ones it had', async () => {
	const { connector, user } = setup( { hasChannels: true } );
	const list = connector.listSiteConversations.getMockImplementation()!;
	connector.listSiteConversations.mockRejectedValue( new Error( 'Offline' ) );
	connector.runSitesAction.mockRejectedValue( new Error( 'Offline' ) );
	const retry = await row( /^Retry loading site chats$/ );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'listChannels'
			? channelList( [ { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] } ] )
			: null
	);
	connector.listSiteConversations.mockImplementation( list );
	await user.click( retry );
	expect( await row( /^Kitchen$/ ) ).toBeVisible();
	await user.click( await row( /^Earlier chats/ ) );
	expect( await row( /^Spring menu/ ) ).toBeVisible();
	expect( retry ).not.toBeInTheDocument();

	connector.listSiteConversations.mockClear();
	connector.listSiteConversations.mockImplementation( async ( _provider, _site, agentId ) => {
		if ( agentId === 'site-agent' ) throw new Error( 'Offline' );
		return [ { id: 'other', title: 'Other bot’s chat', updatedAt: LATER } ];
	} );
	await pass( 30_100 );
	expect( await row( /^Other bot’s chat/ ) ).toBeVisible();
	expect( await row( /^Spring menu/ ) ).toBeVisible();
} );

it.each( [ true, false ] )(
	'removes a channel’s messages once the person loses access, but not when offline (%s)',
	async ( refused ) => {
		const { connector } = setup( { path: '/sites/wpcom:123/conversations/main' } );
		let lost = false;
		connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			if ( action === 'listChannels' )
				return channelList(
					lost && refused
						? []
						: [ { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] } ]
				);
			if ( action !== 'readChannelConversation' || ( lost && refused ) ) return null;
			if ( lost ) throw new Error( 'Offline' );
			return { id: 'main', channelId: '42', isMain: true, updatedAt: FIRST, messages };
		} );
		expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
		lost = true;
		await pass( 30_100 );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			refused
				? 'You don’t have access to this conversation.'
				: 'New messages could not load from the site.'
		);
		expect( screen.queryAllByText( 'Is the menu live?' ) ).toHaveLength( refused ? 0 : 1 );
	}
);

it( 'shares an in-flight sidebar preload with the chat when opened', async () => {
	const { connector, user } = setup();
	const pending = deferred< SiteConversation >();
	connector.getSiteConversation.mockImplementation( ( _provider, _site, _agent, id ) =>
		id === 'hover' ? pending.promise : Promise.resolve( { id, messages: [] } )
	);
	connector.listSiteConversations.mockResolvedValue( [
		{ id: 'first', updatedAt: LATER },
		{ id: 'second', updatedAt: LATER },
		{ id: 'hover', title: 'Hover chat', updatedAt: FIRST },
	] );
	await openEarlierChats( user );
	const chat = await row( /^Hover chat/ );
	const reads = () =>
		connector.getSiteConversation.mock.calls.filter( ( call ) => call[ 3 ] === 'hover' );
	await user.hover( chat );
	await pass( 100 );
	expect( reads() ).toHaveLength( 0 );
	await pass( 100 );
	expect( reads() ).toHaveLength( 1 );
	expect( localStorage.getItem( 'studio-ui-site-conversation-seen:wpcom:123/hover' ) ).toBeNull();
	await user.click( chat );
	await act( async () => pending.resolve( { id: 'hover', updatedAt: FIRST, messages } ) );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	expect( reads() ).toHaveLength( 1 );
} );

it( 'shows the previous messages immediately on reopening while the chat refreshes', async () => {
	const { connector, history, user } = setup( { gcTime: 5 * 60_000 } );
	await openEarlierChats( user );
	await user.click( await row( /^Spring menu/ ) );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	act( () => history.push( '/' ) );
	await waitFor( () =>
		expect( screen.queryByText( 'Is the menu live?' ) ).not.toBeInTheDocument()
	);
	const pending = deferred< SiteConversation >();
	await pass( 6 * 60_000 );
	connector.getSiteConversation.mockClear().mockReturnValue( pending.promise );
	await openEarlierChats( user );
	await user.click( await row( /^Spring menu/ ) );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	await waitFor( () =>
		expect( connector.getSiteConversation ).toHaveBeenCalledWith(
			'wpcom',
			123,
			'site-agent',
			'u1-abc'
		)
	);
	await act( async () =>
		pending.resolve( {
			id: 'u1-abc',
			updatedAt: LATER,
			messages: [ ...messages, { id: 'new', role: 'assistant', text: 'The menu has changed.' } ],
		} )
	);
	expect( await screen.findByText( 'The menu has changed.' ) ).toBeVisible();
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
					return channelList( [ { id: '42', name: 'Kitchen', mainConversationId, threads: [] } ] );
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
		const link = await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } );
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

it( 'lets a site member without a bot open a channel and post a message mentioning a person', async () => {
	const { connector, user } = setup( { hasAgents: false, hasChannels: true } );
	const channelMessages = [ { id: 'm1', role: 'user', text: 'Lunch is ready.' } ];
	const thread = { id: 'lunch', title: 'Lunch plans', messageCount: 1 };
	let replied = false;
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		switch ( action ) {
			case 'postChannelMessage':
				if ( input?.conversation === thread.id ) {
					replied = true;
					return true;
				}
				channelMessages.push( { id: 'm2', role: 'user', text: input!.text } );
				return true;
			case 'listChannels':
				return channelList( [
					{
						id: '42',
						name: 'Kitchen',
						mainConversationId: null,
						// The site adds the threads a message brings its author into.
						threads:
							channelMessages.length > 1
								? [
										{ id: 'dinner', title: 'Dinner plans', updatedAt: new Date().toISOString() },
										...( replied ? [ thread ] : [] ),
								  ]
								: [],
					},
				] );
			case 'openChannel':
				return { id: 'main' };
			case 'readChannelConversation':
				return input?.conversation === thread.id
					? { ...thread, channelId: '42', messages: [ channelMessages[ 0 ] ] }
					: {
							id: 'main',
							channelId: '42',
							isMain: true,
							messages: channelMessages.map( ( message ) =>
								message.id === 'm1' && replied
									? { ...message, thread: { ...thread, messageCount: 2 } }
									: message
							),
					  };
			case 'startChannelThread':
				return thread;
			case 'members':
				return { canUpdate: false, members: [ { type: 'person', id: '5', name: 'Dana Baker' } ] };
			default:
				return null;
		}
	} );
	await user.click( await row( /^Kitchen$/ ) );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
	expect( screen.getByText( 'Lunch is ready.' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'New chat for Bakery' } ) ).not.toBeInTheDocument();
	await user.type( composer, 'Thanks @Dan' );
	await user.click( await screen.findByRole( 'option', { name: /Dana Baker/ } ) );
	await user.keyboard( '{Enter}' );

	await waitFor( () => expect( screen.queryByText( 'Working' ) ).not.toBeInTheDocument() );
	expect( screen.getByText( 'Thanks @Dana Baker' ) ).toBeVisible();
	expect( await screen.findByText( 'Dinner plans' ) ).toBeVisible();
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'postChannelMessage', {
		site: '123',
		conversation: 'main',
		text: 'Thanks @Dana Baker',
		mentions: JSON.stringify( [ { type: 'user', id: '5' } ] ),
	} );
	expect( connector.sendSiteConversationMessage ).not.toHaveBeenCalled();
	await user.click( screen.getAllByRole( 'button', { name: 'Reply in thread' } )[ 0 ] );
	await user.type( composer, 'For lunch{Enter}' );
	await waitFor( () =>
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'postChannelMessage', {
			site: '123',
			conversation: 'lunch',
			text: 'For lunch',
			mentions: '[]',
		} )
	);
	await user.click( await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } ) );
	expect( await screen.findByRole( 'combobox', { name: 'Message this thread' } ) ).toBeVisible();
	expect(
		await screen.findByRole( 'button', { name: 'Lunch plans', current: 'page' } )
	).toBeVisible();
	expect( connector.listSiteConversations ).not.toHaveBeenCalled();
	expect( connector.getSiteConversation ).not.toHaveBeenCalled();
	expect( connector.listConversationAgents ).not.toHaveBeenCalled();
} );

const mainPath = '/sites/wpcom:123/conversations/main';

it( 'reports an unanswered send without Working', async () => {
	const { connector, user } = setup( { path: mainPath, hasAgents: false, hasChannels: true } );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' )
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
			] );
		if ( action === 'readChannelConversation' )
			return {
				id: 'main',
				isMain: true,
				channelId: '42',
				viewer: 'user:5',
				messages: [
					{
						id: 'prior',
						role: 'user',
						text: '@Franklin check this',
						authorId: '5',
						mentions: [ { type: 'agent', id: 'franklin' } ],
					},
				],
			};
		if ( action === 'members' )
			return {
				canUpdate: false,
				members: [ 'Franklin', 'Ledger' ].map( ( name ) => ( {
					type: 'bot',
					id: name.toLowerCase(),
					name,
					overrides: {},
					policySource: {},
					policy: { respond: 'mention', continue: 'addressed' },
				} ) ),
			};
		if ( action === 'postChannelMessage' ) return { responders: [] };
		return null;
	} );
	const input = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
	await user.type( input, 'And this?{Enter}' );
	expect(
		await screen.findByText( 'No bot was asked to answer. Mention a bot to get a reply.' )
	).toBeVisible();
	expect( screen.queryByText( /working/i ) ).not.toBeInTheDocument();
} );

it.each( [ 'unsupported', 'single', 'multiple' ] )(
	'offers channel creation for %s supported sites',
	async ( scenario ) => {
		const { connector, user } = setup( { market: scenario === 'multiple' } );
		const created = deferred< object >();
		const stale = deferred< [] >();
		let polling = false;
		const calls = ( actionName: string ) =>
			connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === actionName );
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			switch ( action ) {
				case 'listChannels':
					return scenario === 'unsupported'
						? null
						: channelList( polling ? await stale.promise : [] );
				case 'createChannel':
					return created.promise;
				case 'openChannel':
					return { id: 'main' };
				case 'readChannelConversation':
					return { id: 'main', isMain: true, channelId: '42', messages };
				default:
					return null;
			}
		} );
		if ( scenario === 'unsupported' ) {
			await row( /^Earlier chats$/ );
			expect( calls( 'listChannels' ) ).toHaveLength( 1 );
			await user.click( await row( /^Actions for Bakery$/ ) );
			expect( screen.queryByRole( 'menuitem', { name: 'New channel' } ) ).not.toBeInTheDocument();
			return;
		}
		await user.click(
			await row( scenario === 'multiple' ? /^Actions for Market$/ : /^Actions for Bakery$/ )
		);
		await user.click( await screen.findByRole( 'menuitem', { name: 'New channel' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'New channel' } ) );
		const name = dialog.getByRole( 'textbox', { name: 'Channel name' } );
		expect( name ).toHaveFocus();
		expect(
			dialog.queryByRole( 'combobox', { name: 'Where bots answer' } )
		).not.toBeInTheDocument();
		expect( dialog.queryByRole( 'combobox', { name: 'Linked site' } ) ).not.toBeInTheDocument();
		if ( scenario === 'multiple' ) {
			await user.click( dialog.getByRole( 'button', { name: 'More options' } ) );
			const linkedSite = dialog.getByRole( 'combobox', { name: 'Linked site' } );
			expect( linkedSite ).toHaveTextContent( 'Market' );
			await user.click( linkedSite );
			await user.click( await screen.findByRole( 'option', { name: 'Bakery' } ) );
			await user.click( dialog.getByRole( 'combobox', { name: 'Who can see this channel' } ) );
			await user.click(
				await screen.findByRole( 'option', { name: 'Anyone who can read the site' } )
			);
		}
		expect( dialog.queryByRole( 'combobox', { name: 'Organization' } ) ).not.toBeInTheDocument();
		await user.type( name, '  Planning  ' );
		polling = true;
		await pass( 30_000 );
		const submit = dialog.getByRole( 'button', { name: 'Create channel' } );
		await user.dblClick( submit );
		expect( calls( 'createChannel' ) ).toEqual( [
			[
				'wpcom',
				'createChannel',
				scenario === 'multiple'
					? { site: '456', name: 'Planning', visibility: 'site', site_url: 'https://example.test' }
					: { site: '123', name: 'Planning', site_url: 'https://example.test' },
			],
		] );
		await act( async () =>
			created.resolve( { id: '42', name: 'Planning', mainConversationId: null } )
		);
		expect( await screen.findByRole( 'combobox', { name: 'Message this channel' } ) ).toBeVisible();
		await act( async () => stale.resolve( [] ) );
		expect( await row( /^Planning$/ ) ).toHaveAttribute( 'aria-current', 'page' );
	}
);

it.each( [ 'editable', 'read-only', 'replies only' ] )(
	'opens channel bots without a main chat (%s)',
	async ( mode ) => {
		const { connector, user, history } = setup( { path: '/sites/wpcom%3A123' } );
		const canUpdate = mode !== 'read-only';
		const editBot = mode === 'editable';
		const kitchen = {
			id: '42',
			name: 'Kitchen',
			mainConversationId: null,
			threads: [],
			botReplies: null,
			effectiveBotReplies: 'existing-only',
			access: { canUpdate, canDelete: false },
		} as const;
		const bot = {
			type: 'bot',
			id: 'baker',
			name: 'Baker',
			policy: { respond: 'mention' },
			overrides: {},
		};
		let failReplies = editBot;
		connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
			if ( action === 'listChannels' ) return channelList( [ kitchen ] );
			if ( action === 'members' )
				return { canUpdate: editBot, members: [ bot, { type: 'person', id: '5', name: 'Dana' } ] };
			if ( action === 'readBot' ) throw new Error( 'No access' );
			if ( action === 'updateMember' ) {
				bot.policy = bot.overrides = JSON.parse( input!.policy );
				return { success: true };
			}
			if ( action === 'updateChannel' ) {
				if ( failReplies ) throw new Error( 'Could not save' );
				return { ...kitchen, botReplies: 'none' };
			}
			return null;
		} );
		const trigger = await screen.findByRole( 'button', { name: 'Channel actions for Kitchen' } );
		await user.click( trigger );
		await user.click( screen.getByRole( 'menuitem', { name: 'Bots in this channel' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Bots in this channel' } ) );
		await user.click( await dialog.findByRole( 'button', { name: /^Baker/ } ) );
		expect( dialog.queryByText( 'Dana' ) ).not.toBeInTheDocument();
		expect( dialog.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
		const replies = dialog.getByRole( 'combobox', { name: 'Where bots answer' } );
		expect( replies ).toHaveTextContent( 'Site default (Only in threads people start)' );
		if ( editBot ) {
			await user.click( dialog.getByRole( 'combobox', { name: 'When Baker answers' } ) );
			await user.click( screen.getByRole( 'option', { name: 'Every message' } ) );
		} else {
			expect( dialog.getByText( 'When mentioned' ) ).toBeVisible();
			expect(
				dialog.queryByRole( 'combobox', { name: 'When Baker answers' } )
			).not.toBeInTheDocument();
		}
		if ( canUpdate ) {
			await user.click( replies );
			expect( screen.getAllByRole( 'option' ).map( ( option ) => option.textContent ) ).toEqual( [
				'Site default (Only in threads people start)',
				'In a new thread',
				'In the channel',
				'Only in threads people start',
			] );
			await user.click( screen.getByRole( 'option', { name: 'In the channel' } ) );
			await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
			if ( editBot ) {
				expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent(
					'Couldn’t save where bots answerCould not save'
				);
				expect( replies ).toHaveTextContent( 'In the channel' );
				failReplies = false;
				await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
				const updates = connector.runSitesAction.mock.calls.filter(
					( [ , action ] ) => action === 'updateMember'
				);
				expect( updates ).toHaveLength( 1 );
				expect( updates[ 0 ][ 2 ] ).toEqual( {
					site: '123',
					channel: '42',
					bot: 'baker',
					policy: expect.any( String ),
				} );
				expect( bot.policy.respond ).toBe( 'always' );
			}
			expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'updateChannel', {
				site: '123',
				channel: '42',
				threads: 'none',
			} );
		} else {
			expect( replies ).toBeDisabled();
			expect(
				dialog.queryByRole( 'button', { name: /^Edit bot|^Save$/ } )
			).not.toBeInTheDocument();
			await user.keyboard( '{Escape}' );
		}
		await waitFor( () =>
			expect(
				screen.queryByRole( 'dialog', { name: 'Bots in this channel' } )
			).not.toBeInTheDocument()
		);
		expect( trigger ).toHaveFocus();
		expect( history.location.pathname ).toBe( '/sites/wpcom%3A123' );
		expect( connector.runSitesAction.mock.calls.map( ( [ , action ] ) => action ) ).not.toContain(
			'openChannel'
		);
		expect( connector.createSession ).not.toHaveBeenCalled();
	}
);

it.each( [ 'sidebar denied', 'sidebar allowed', 'header allowed' ] )(
	'checks channel settings access on demand (%s)',
	async ( scenario ) => {
		const header = scenario.startsWith( 'header' );
		const allowed = ! scenario.endsWith( 'denied' );
		const { connector, user } = setup( { path: header ? mainPath : '/' } );
		const kitchen = {
			id: '42',
			name: 'Kitchen',
			mainConversationId: 'main',
			threads: [],
			visibility: 'members',
			botReplies: 'none',
			effectiveBotReplies: 'none',
		};
		const stale = deferred< object[] >();
		let polling = false;
		let refused = true;
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			switch ( action ) {
				case 'listChannels':
					return channelList(
						polling
							? await stale.promise
							: [
									kitchen,
									{
										...kitchen,
										id: '43',
										name: 'Bakery team',
										mainConversationId: null,
										botReplies: null,
										effectiveBotReplies: 'existing-only',
									},
							  ]
					);
				case 'members':
					return { members: [], canUpdate: allowed };
				case 'readChannelConversation':
					return { id: 'main', isMain: true, channelId: '42', messages };
				case 'updateChannel':
					if ( refused ) throw new Error( 'Your WordPress account can’t do this on the site.' );
					return {
						...kitchen,
						name: 'Pantry',
						botReplies: null,
						effectiveBotReplies: 'existing-only',
					};
				default:
					return null;
			}
		} );
		const button = await screen.findByRole( 'button', {
			name: header ? 'Channel actions' : 'Channel actions for Kitchen',
		} );
		if ( ! header )
			expect(
				connector.runSitesAction.mock.calls.some( ( [ , action ] ) => action === 'members' )
			).toBe( false );
		button.focus();
		await user.keyboard( '{Enter}' );
		if ( ! allowed ) {
			expect(
				await screen.findByRole( 'menuitem', { name: 'Bots in this channel' } )
			).toBeVisible();
			expect(
				screen.queryByRole( 'menuitem', { name: 'Channel settings' } )
			).not.toBeInTheDocument();
			return;
		}
		await user.click( await screen.findByRole( 'menuitem', { name: 'Channel settings' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Channel settings' } ) );
		if ( header ) {
			expect( dialog.queryByRole( 'combobox', { name: 'Linked site' } ) ).not.toBeInTheDocument();
			await user.keyboard( '{Escape}' );
			await waitFor( () => expect( button ).toHaveFocus() );
			await user.click( button );
			await user.click( await screen.findByRole( 'menuitem', { name: 'Bots in this channel' } ) );
			const bots = within( await screen.findByRole( 'dialog', { name: 'Bots in this channel' } ) );
			expect( await bots.findByText( 'There are no bots in this channel.' ) ).toBeVisible();
			return;
		}
		expect(
			dialog.queryByRole( 'combobox', { name: 'Where bots answer' } )
		).not.toBeInTheDocument();
		const name = dialog.getByRole( 'textbox', { name: 'Channel name' } );
		await user.clear( name );
		await user.type( name, 'Pantry' );
		const save = dialog.getByRole( 'button', { name: 'Save' } );
		await user.click( save );
		expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent(
			'Your WordPress account can’t do this on the site.'
		);
		expect( name ).toHaveValue( 'Pantry' );
		refused = false;
		polling = true;
		await pass( 30_000 );
		await user.click( save );
		expect( await row( /^Pantry$/ ) ).toBeVisible();
		await act( async () => stale.resolve( [ kitchen ] ) );
		expect( screen.getByRole( 'button', { name: 'Pantry' } ) ).toBeVisible();
		expect( connector.runSitesAction ).toHaveBeenLastCalledWith( 'wpcom', 'updateChannel', {
			site: '123',
			channel: '42',
			name: 'Pantry',
		} );
	}
);

it.each( [ 'unlink', 'rename' ] )(
	'saves only the changed field when asked to %s',
	async ( action ) => {
		const { connector, user } = setup( { path: mainPath } );
		const siteUrl = action === 'unlink' ? 'https://EXAMPLE.test/' : 'https://other.test';
		const kitchen = { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [], siteUrl };
		connector.runSitesAction.mockImplementation( async ( _provider, name ) => {
			switch ( name ) {
				case 'listChannels':
					return channelList( [ kitchen ] );
				case 'members':
					return { members: [], canUpdate: true };
				case 'readChannelConversation':
					return { id: 'main', channelId: '42', isMain: true, messages };
				case 'updateChannel':
					return action === 'unlink'
						? { ...kitchen, siteUrl: null }
						: { ...kitchen, name: 'Pantry' };
				default:
					return null;
			}
		} );
		const header = within( await screen.findByRole( 'banner' ) );
		const actions = await header.findByRole( 'button', { name: 'Channel actions' } );
		if ( action === 'unlink' ) {
			expect( header.getByRole( 'button', { name: 'Site menu for Bakery' } ) ).toBeVisible();
			expect( header.queryByRole( 'button', { name: 'Bakery' } ) ).not.toBeInTheDocument();
		}
		await user.click( actions );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Channel settings' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Channel settings' } );
		const linked = within( dialog ).getByRole( 'combobox', { name: 'Linked site' } );
		if ( action === 'unlink' ) {
			expect( linked ).toHaveTextContent( 'Bakery' );
			await user.click( linked );
			await user.click( await screen.findByRole( 'option', { name: 'No site' } ) );
		} else {
			expect( linked ).toHaveTextContent( siteUrl );
			const name = within( dialog ).getByRole( 'textbox', { name: 'Channel name' } );
			await user.clear( name );
			await user.type( name, 'Pantry' );
		}
		await user.click( within( dialog ).getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'updateChannel', {
			site: '123',
			channel: '42',
			...( action === 'unlink' ? { site_url: 'null' } : { name: 'Pantry' } ),
		} );
	}
);

it.each( [ 'main', 'thread' ] )( 'opens the linked site from the %s header', async ( id ) => {
	const market = id === 'main';
	const { connector, user, history } = setup( {
		market,
		path: `/sites/wpcom:123/conversations/${ id }`,
	} );
	const thread = { id: 'thread', title: 'Planning thread' };
	const siteUrl = market ? 'https://MARKET.test/' : 'https://other.test';
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' ) {
			return channelList( [
				{
					id: '42',
					name: 'Kitchen',
					mainConversationId: 'main',
					threads: [ thread ],
					siteUrl,
				},
			] );
		}
		if ( action === 'readChannelConversation' )
			return { id, channelId: '42', isMain: market, messages };
		return null;
	} );
	const header = within( await screen.findByRole( 'banner' ) );
	await user.click( await header.findByRole( 'button', { name: market ? 'Market' : siteUrl } ) );
	if ( market ) {
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:456' )
		);
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} else {
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( siteUrl );
	}
} );

it.each( [ false, true ] )(
	'opens a message thread without duplication (already present: %s)',
	async ( existing ) => {
		const { connector, user } = setup( { path: mainPath } );
		connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
		const thread = {
			id: 'thread',
			title: 'Planning thread',
			updatedAt: new Date().toISOString(),
			messageCount: 1,
		};
		const main = {
			id: 'main',
			channelId: '42',
			isMain: true,
			messages: [ { ...messages[ 0 ], ...( existing && { thread } ) } ],
		};
		const channels = [ { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] } ];
		const stale = deferred< object[] >();
		const staleMain = deferred< object >();
		const created = deferred< object >();
		let polling = false;
		let staleParentRead = false;
		let replied = false;
		connector.sendSiteConversationMessage.mockImplementation( async () => {
			replied = true;
			return undefined as never;
		} );
		connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
			switch ( action ) {
				case 'listChannels':
					return channelList(
						replied
							? [ { ...channels[ 0 ], threads: [ thread ] } ]
							: polling
							? await stale.promise
							: channels
					);
				case 'readChannelConversation':
					if ( input?.conversation !== 'main' )
						return { ...thread, channelId: '42', messages: [ messages[ 0 ] ] };
					if ( replied )
						return {
							...main,
							messages: [ { ...messages[ 0 ], thread: { ...thread, messageCount: 2 } } ],
						};
					if ( ! polling ) return main;
					if ( staleParentRead ) return new Promise( () => {} );
					staleParentRead = true;
					return staleMain.promise;
				case 'startChannelThread':
					return created.promise;
				default:
					return null;
			}
		} );
		const composer = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
		if ( ! existing ) {
			polling = true;
			await pass( 30_000 );
		}
		const action = async () => {
			await user.click(
				screen.getByRole( 'button', {
					name: existing ? 'Open thread' : 'Reply in thread',
				} )
			);
		};
		await action();
		if ( ! existing ) {
			await action();
			await user.type( composer, 'Planning reply{Enter}' );
			await act( async () => created.resolve( thread ) );
			await user.click( await screen.findByRole( 'link', { name: /^Planning thread/ } ) );
		}
		expect( await screen.findByRole( 'combobox', { name: 'Message this thread' } ) ).toBeVisible();
		expect( screen.getByText( messages[ 0 ].text ) ).toBeVisible();
		await act( async () => {
			stale.resolve( channels );
			staleMain.resolve( main );
		} );

		expect(
			connector.runSitesAction.mock.calls.filter(
				( [ , action ] ) => action === 'startChannelThread'
			)
		).toEqual(
			existing
				? []
				: [
						[ 'wpcom', 'startChannelThread', { site: '123', conversation: 'main', message: 'm1' } ],
				  ]
		);
		expect( screen.queryByRole( 'button', { name: 'Reply in thread' } ) ).not.toBeInTheDocument();
		if ( ! existing ) {
			await user.click( await row( /^Kitchen$/ ) );
			expect( await row( /^Planning thread/ ) ).toBeVisible();
			expect( await screen.findByRole( 'link', { name: /^Planning thread/ } ) ).toBeVisible();
		}
	}
);

function setupReplies( {
	race = false,
	fail = false,
	first,
	answer,
}: {
	race?: boolean;
	fail?: boolean;
	first?: Promise< never >;
	answer?: Promise< never >;
} = {} ) {
	const app = setup( { path: mainPath, hasAgents: false, hasChannels: true } );
	const source = { ...messages[ 0 ], author: 'Sam', authorId: '7' };
	const other = {
		id: 'other',
		role: 'user' as const,
		text: 'Dinner?',
		author: 'Ana',
		authorId: '8',
	};
	const now = Date.now();
	const activityAt = ( offset: number ) => new Date( now + offset ).toISOString();
	const thread = {
		id: 'lunch',
		title: 'Lunch plans',
		messageCount: 1,
		updatedAt: activityAt( 0 ),
		originMessageId: source.id,
	};
	let started = false;
	let openedThread = false;
	let attempts = 0;
	let posted: SiteConversation[ 'messages' ][ number ] | undefined;
	let botAnswer: SiteConversation[ 'messages' ][ number ] | undefined;
	const reply = ( text: string ) =>
		( posted = { id: 'reply', role: 'user', text, author: 'Dana', authorId: '5' } );
	app.connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		const summary = {
			...thread,
			id: race ? 'already-started' : thread.id,
			messageCount: posted ? 2 : 1,
			updatedAt: activityAt( botAnswer ? 2_000 : posted ? 1_000 : 0 ),
		};
		switch ( action ) {
			case 'listChannels':
				return channelList( [
					{
						id: '42',
						name: 'Kitchen',
						mainConversationId: 'main',
						threads: [
							{ id: 'dinner', title: 'Dinner plans', updatedAt: FIRST },
							...( posted ? [ summary ] : [] ),
						],
					},
				] );
			case 'listChannelThreads':
				return { threads: [ { ...summary, joined: false } ], nextOffset: null };
			case 'readChannelConversation':
				if ( app.history.location.pathname.endsWith( summary.id ) ) openedThread = true;
				if ( input?.conversation === 'dinner' )
					return { id: 'dinner', channelId: '42', messages: [] };
				return input?.conversation === summary.id
					? {
							id: summary.id,
							channelId: '42',
							updatedAt: summary.updatedAt,
							origin: { conversationId: 'main', message: source, replyCount: posted ? 1 : 0 },
							messages: [ source, posted, botAnswer ].filter( ( row ) => !! row ),
					  }
					: {
							id: 'main',
							channelId: '42',
							isMain: true,
							viewer: 'user:5',
							earlier: openedThread && ! input?.before ? 1 : undefined,
							messages:
								openedThread && ! input?.before
									? [ messages[ 1 ] ]
									: [
											{ ...source, thread: started ? summary : undefined },
											...( first ? [ other ] : [] ),
									  ],
					  };
			case 'members':
				return { canUpdate: false, members: [ { type: 'person', id: '5', name: 'Dana' } ] };
			case 'startChannelThread':
				if ( input?.message === other.id ) return { id: 'dinner' };
				started = true;
				return summary;
			case 'postChannelMessage':
				if ( ++attempts === 1 && fail ) throw new Error( 'Offline' );
				if ( attempts === 1 && first ) return first;
				if ( input?.conversation === summary.id ) reply( input.text );
				return answer ?? true;
			default:
				return null;
		}
	} );
	const calls = ( action: string ) =>
		app.connector.runSitesAction.mock.calls.filter( ( [ , name ] ) => name === action );
	return {
		...app,
		calls,
		reply,
		answerAsBot: () =>
			( botAnswer = { id: 'answer', role: 'assistant', text: 'Soup.', agent: 'franklin' } ),
		posts: () =>
			calls( 'postChannelMessage' ).map( ( [ , , input ] ) => [
				input?.conversation,
				input?.text,
			] ),
	};
}

async function replyInThread( user: ReturnType< typeof setup >[ 'user' ], name = 'Sam' ) {
	const buttons = await screen.findAllByRole( 'button', { name: 'Reply in thread' } );
	await user.click( buttons.at( name === 'Sam' ? 0 : -1 )! );
	const composer = screen.getByRole( 'combobox', { name: `Reply to ${ name } in a thread` } );
	await waitFor( () => expect( composer ).toHaveFocus() );
	return composer;
}

type Replies = ReturnType< typeof setupReplies >;
const goTo = ( { history }: Replies, path: string ) => act( () => history.push( path ) );

it.each< [ string, ( app: Replies, fail: () => Promise< void > ) => Promise< Replies | void > ] >( [
	[
		'opening another chat and coming back',
		async ( app ) => {
			await goTo( app, '/sites/wpcom:123/conversations/dinner' );
			await screen.findByRole( 'combobox', { name: 'Message this thread' } );
			await goTo( app, mainPath );
		},
	],
	[
		'a reload',
		async ( app ) => {
			await pass( 500 );
			app.unmount();
			return setupReplies();
		},
	],
	[
		'leaving while it is sent, when that fails',
		async ( app, fail ) => {
			await app.user.keyboard( '{Enter}' );
			await waitFor( () => expect( app.posts() ).toHaveLength( 1 ) );
			await goTo( app, '/sites/wpcom:123/conversations/dinner' );
			await fail();
			await goTo( app, mainPath );
		},
	],
	[
		'pressing Escape while it is sent, when that fails',
		async ( app, fail ) => {
			await app.user.keyboard( '{Enter}' );
			await waitFor( () => expect( app.posts() ).toHaveLength( 1 ) );
			await app.user.keyboard( '{Escape}' );
			await fail();
		},
	],
] )( 'keeps a reply and its thread together after %s', async ( _case, interrupt ) => {
	const first = deferred< never >();
	let app = setupReplies( { first: first.promise } );
	await replyInThread( app.user );
	await app.user.keyboard( 'For the thread' );
	const other = await interrupt( app, async () => {
		await act( async () => first.reject( new Error( 'Offline' ) ) );
		await screen.findByText( 'Couldn’t send the message' );
	} );
	app = other ?? app;
	const composer = await screen.findByRole( 'combobox', { name: 'Reply to Sam in a thread' } );
	expect( composer ).toHaveTextContent( 'For the thread' );
	expect( screen.getByText( 'Replying to Sam in a thread' ) ).toBeVisible();
	const before = app.posts().length;
	await app.user.click( composer );
	await app.user.keyboard( '{Enter}' );
	await waitFor( () => expect( app.posts().length ).toBeGreaterThan( before ) );
	expect( app.posts().at( -1 ) ).toEqual( [ 'lunch', 'For the thread' ] );
} );

it( 'sends a second reply, written while the first is sent, to its own target', async () => {
	const first = deferred< never >();
	const { user, posts, reply } = setupReplies( { first: first.promise } );
	await replyInThread( user );
	await user.keyboard( 'One{Enter}' );
	expect( screen.queryByText( 'Replying to Sam in a thread' ) ).not.toBeInTheDocument();
	expect( screen.getByRole( 'combobox', { name: 'Message this channel' } ) ).toHaveTextContent(
		/^$/
	);
	await replyInThread( user, 'Ana' );
	await user.keyboard( 'Two' );
	await waitFor( () => expect( posts() ).toHaveLength( 1 ) );
	reply( 'One' );
	await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ }, { timeout: 5_000 } );
	expect( screen.getByRole( 'combobox', { name: 'Reply to Ana in a thread' } ) ).toHaveTextContent(
		'Two'
	);
	await user.keyboard( '{Enter}' );
	await waitFor( () => expect( posts().at( -1 ) ).toEqual( [ 'dinner', 'Two' ] ) );
} );

it.each( [
	{ to: 'main', late: false },
	{ to: 'lunch', late: false },
	{ to: 'lunch', late: true },
] )(
	'offers to send a failed message to $to again while the composer has another target (arrived late: $late)',
	async ( { to, late } ) => {
		const first = deferred< never >();
		const { user, posts, reply } = setupReplies( { first: first.promise } );
		const composer = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
		if ( to === 'lunch' ) await replyInThread( user );
		await user.type( composer, 'Hello{Enter}' );
		await waitFor( () => expect( posts() ).toEqual( [ [ to, 'Hello' ] ] ) );
		await replyInThread( user, 'Ana' );
		await act( async () => first.reject( new Error( 'Offline' ) ) );
		const retry = await screen.findByRole( 'button', { name: 'Try again' } );
		expect( composer ).toHaveTextContent( /^$/ );
		if ( late ) reply( 'Hello' );
		await user.click( retry );
		await waitFor( () => expect( retry ).not.toBeInTheDocument() );
		await pass( 1_000 );
		expect( posts() ).toEqual( Array( late ? 1 : 2 ).fill( [ to, 'Hello' ] ) );
		expect( screen.getByText( 'Replying to Ana in a thread' ) ).toBeVisible();
	}
);

it( 'closes the list of people with the first Escape and cancels the reply with the next', async () => {
	const { user } = setupReplies();
	const composer = await replyInThread( user );
	await user.keyboard( '@Dan' );
	const option = await screen.findByRole( 'option', { name: /Dana/ } );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( option ).not.toBeInTheDocument() );
	expect( screen.getByText( 'Replying to Sam in a thread' ) ).toBeVisible();
	await user.keyboard( '{Escape}' );
	expect( screen.queryByText( 'Replying to Sam in a thread' ) ).not.toBeInTheDocument();
	expect( composer ).toHaveTextContent( '@Dan' );
} );

it( 'keeps a thread read after your own reply and marks it unread when a bot answers', async () => {
	const { user, answerAsBot } = setupReplies();
	await replyInThread( user );
	await user.keyboard( 'Which soup?{Enter}' );
	await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } );
	await pass( 30_100 );
	expect( await row( /^Lunch plans$/ ) ).toBeVisible();
	answerAsBot();
	await pass( 30_100 );
	expect( await row( /^Lunch plans Unread$/ ) ).toBeVisible();
} );

it.each( [
	{ viewer: 'user:5', peer: false },
	{ viewer: 'user:7', peer: true },
	{ viewer: undefined, peer: true },
] )( 'renders the thread origin for viewer $viewer', async ( { viewer, peer } ) => {
	const { connector, run } = setupThreads( { path: threadPath, joined: true } );
	const source = {
		...messages[ 0 ],
		author: 'Dana',
		authorId: '5',
		files: [
			{ url: 'https://example.com/menu.pdf', filename: 'menu.pdf', mediaType: 'application/pdf' },
		],
	};
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		const result = await run( provider, action, input );
		if ( action !== 'readChannelConversation' || input?.conversation !== 'lunch' ) return result;
		return {
			...result,
			viewer,
			origin: { conversationId: 'main', message: source, replyCount: 0 },
			messages: [ source ],
		};
	} );
	const origin = await screen.findByRole( 'group', { name: 'Dana' } );
	expect( within( origin ).getByText( source.text ) ).toBeVisible();
	if ( peer ) {
		expect( origin ).toHaveAttribute( 'data-peer' );
		expect( screen.getByText( 'Dana' ) ).toBeVisible();
	} else {
		expect( origin ).not.toHaveAttribute( 'data-peer' );
		expect( within( origin ).getByRole( 'link', { name: 'menu.pdf' } ) ).toBeVisible();
		expect( screen.queryByText( 'Dana' ) ).not.toBeInTheDocument();
	}
} );

it.each( [
	{ earlier: 2, focused: 'Sure.' },
	{ earlier: 1, focused: 'I checked too.' },
] )(
	'shows a bot’s original message as in the channel and focuses the first reply loaded ($earlier earlier)',
	async ( { earlier, focused } ) => {
		const { connector, run, user } = setupThreads( { path: threadPath } );
		const source = {
			id: 'm1',
			role: 'assistant' as const,
			text: 'The menu is **live**.',
			agent: 'franklin',
			author: 'Franklin',
		};
		const older = [ source, { id: 'm2', role: 'user' as const, text: 'Sure.', author: 'Ana' } ];
		connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
			const result = await run( provider, action, input );
			if ( action !== 'readChannelConversation' ) return result;
			return {
				...result,
				origin: { conversationId: 'main', message: source, replyCount: 2 },
				messages: input?.before ? older.slice( 0, earlier ) : [ messages[ 2 ] ],
				earlier: input?.before ? undefined : earlier,
			};
		} );
		const origin = within( ( await screen.findAllByRole( 'group', { name: 'Franklin' } ) )[ 0 ] );
		expect( origin.getByText( 'live' ).tagName ).toBe( 'STRONG' );
		expect( origin.getByRole( 'button', { name: 'Copy message' } ) ).toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Load earlier messages' } ) );
		await waitFor( () =>
			expect( screen.getByText( focused ).closest( '[data-message-id]' ) ).toHaveFocus()
		);
	}
);

it.each( [
	{ working: false, opens: 'the answer it gave there' },
	{ working: true, opens: 'the end while it is still working there' },
] )( 'links a message a bot sent from elsewhere to $opens', async ( { working } ) => {
	const { connector, user, history } = setup( { path: threadPath } );
	connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
	const sent = ( id: string, sentFrom: string ) => ( {
		id,
		role: 'assistant' as const,
		text: `Message ${ id }`,
		agent: 'franklin',
		author: 'Franklin',
		sentFrom: { conversationId: sentFrom, runId: 'run1' },
	} );
	const source = sent( 'm1', 'office-main' );
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action === 'listChannels' ) {
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
				{
					id: '43',
					name: 'Office',
					mainConversationId: 'office-main',
					threads: [ { id: 'desks', title: 'New desks' } ],
				},
			] );
		}
		if ( action !== 'readChannelConversation' ) return null;
		if ( input?.conversation === 'office-main' )
			return {
				id: 'office-main',
				channelId: '43',
				isMain: true,
				activeAgents: working ? [ 'franklin' ] : [],
				earlier: input.before ? undefined : 1,
				messages: input.before
					? [
							{ id: 'o1', role: 'user', text: 'Is the menu ready?' },
							{ id: 'o2', role: 'assistant', text: 'I asked in Kitchen.', runId: 'run1' },
					  ]
					: [ { id: 'o3', role: 'user', text: 'Thanks!' } ],
			};
		return {
			id: 'lunch',
			channelId: '42',
			origin: { conversationId: 'main', message: source, replyCount: 4 },
			messages: [
				source,
				sent( 'm2', 'desks' ),
				sent( 'm3', 'old' ),
				sent( 'm4', 'main' ),
				sent( 'm5', 'lunch' ),
			],
		};
	} );
	const office = await screen.findByRole( 'link', { name: 'Sent from #Office' } );
	// The thread's own channel, and the thread itself, aren't elsewhere.
	expect(
		screen.getAllByRole( 'link', { name: /^Sent from / } ).map( ( link ) => link.textContent )
	).toEqual( [ 'Sent from #Office', 'Sent from “New desks”', 'Sent from another conversation' ] );
	await user.click( office );
	expect( await screen.findByText( 'Thanks!' ) ).toBeVisible();
	expect( history.location.pathname ).toMatch( /conversations\/office-main$/ );
	if ( working ) {
		expect( screen.getByRole( 'button', { name: 'Load earlier messages' } ) ).toBeVisible();
		expect( screen.queryByText( 'I asked in Kitchen.' ) ).not.toBeInTheDocument();
		return;
	}
	const answer = await screen.findByText( 'I asked in Kitchen.' );
	await waitFor( () => expect( answer.closest( '[data-message-id]' ) ).toHaveFocus() );
} );

it( 'shows where a bot sent messages from here, and goes to them', async () => {
	const { connector, user } = setup( { path: threadPath } );
	connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
	const to = ( id: string, conversationId: string, runId: string ) => ( {
		id,
		conversationId,
		messageId: `to-${ id }`,
		runId,
		agent: 'franklin',
	} );
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action === 'listChannels' ) {
			return channelList( [
				{ id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] },
				{
					id: '43',
					name: 'Office',
					mainConversationId: 'office-main',
					threads: [ { id: 'desks', title: 'New desks' } ],
				},
			] );
		}
		if ( action !== 'readChannelConversation' ) return null;
		if ( input?.conversation === 'office-main' )
			return {
				id: 'office-main',
				channelId: '43',
				isMain: true,
				messages: [
					{ id: 'to-s1', role: 'assistant', agent: 'franklin', text: 'Is the menu ready?' },
				],
			};
		return {
			id: 'lunch',
			channelId: '42',
			messages: [
				{ id: 'm1', role: 'user', text: 'Ask the office', sentTo: [ to( 's3', 'desks', 'r2' ) ] },
				{
					id: 'm2',
					role: 'assistant',
					agent: 'franklin',
					text: 'Done.',
					runId: 'r1',
					sentTo: [ to( 's1', 'office-main', 'r1' ), to( 's2', 'lunch', 'r1' ) ],
				},
			],
		};
	} );
	const link = await screen.findByRole( 'link', { name: 'Sent a message to #Office' } );
	expect(
		screen
			.getAllByRole( 'link', { name: /sent a message to/i } )
			.map( ( { textContent } ) => textContent )
	).toEqual( [
		expect.stringMatching( /^Franklin.* sent a message to #Office$/ ),
		'Sent a message to #Office',
	] );
	await user.click( link );
	const message = await screen.findByText( 'Is the menu ready?' );
	await waitFor( () => expect( message.closest( '[data-message-id]' ) ).toHaveFocus() );
} );

it( 'starts the thread on send, posts there with mentions, and stays in the channel', async () => {
	const { user, history, calls } = setupReplies();
	const composer = await screen.findByRole( 'combobox', { name: 'Message this channel' } );
	await user.type( composer, 'Thanks ' );
	await replyInThread( user );
	expect( screen.getByText( 'Replying to Sam in a thread' ) ).toBeVisible();
	expect( composer ).toHaveAttribute( 'aria-placeholder', 'Reply to Sam in a thread' );
	expect( screen.getAllByText( 'Is the menu live?' ) ).toHaveLength( 2 );
	expect( calls( 'startChannelThread' ) ).toHaveLength( 0 );
	await user.keyboard( '@Dan' );
	await user.click( await screen.findByRole( 'option', { name: /Dana/ } ) );
	await user.keyboard( '{Enter}' );
	const thread = await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } );
	expect( screen.queryByText( 'Replying to Sam in a thread' ) ).not.toBeInTheDocument();
	expect( composer ).toHaveTextContent( /^$/ );
	expect( decodeURIComponent( history.location.pathname ) ).toBe( mainPath );
	expect( calls( 'startChannelThread' ) ).toEqual( [
		[ 'wpcom', 'startChannelThread', { site: '123', conversation: 'main', message: 'm1' } ],
	] );
	expect( calls( 'postChannelMessage' ) ).toEqual( [
		[
			'wpcom',
			'postChannelMessage',
			{
				site: '123',
				conversation: 'lunch',
				text: 'Thanks @Dana',
				mentions: '[{"type":"user","id":"5"}]',
			},
		],
	] );
	await user.click( thread );
	expect( await screen.findByText( '1 reply' ) ).toBeVisible();
	expect( screen.getAllByText( 'Is the menu live?' ) ).toHaveLength( 1 );
	expect( screen.getByText( 'Sam' ) ).toBeVisible();
	expect( screen.getByText( 'Thanks @Dana' ) ).toBeVisible();
} );

it.each( [ 'Escape', 'Cancel reply' ] )(
	'cancels a thread reply with %s without creating it or losing the draft',
	async ( action ) => {
		const { user, calls } = setupReplies();
		const composer = await replyInThread( user );
		await user.keyboard( 'Still writing' );
		if ( action === 'Escape' ) await user.keyboard( '{Escape}' );
		else await user.click( screen.getByRole( 'button', { name: action } ) );
		expect( screen.queryByText( 'Replying to Sam in a thread' ) ).not.toBeInTheDocument();
		expect( composer ).toHaveTextContent( 'Still writing' );
		expect( calls( 'startChannelThread' ) ).toHaveLength( 0 );
		expect( calls( 'postChannelMessage' ) ).toHaveLength( 0 );
	}
);

it( 'keeps the thread reply and text on failure and sends to the same thread on retry', async () => {
	const { user, calls, history } = setupReplies( { fail: true } );
	const composer = await replyInThread( user );
	await user.keyboard( 'For the thread{Enter}' );
	expect( await screen.findByText( 'Couldn’t send the message' ) ).toBeVisible();
	await waitFor( () => expect( composer ).toHaveTextContent( 'For the thread' ) );
	expect( screen.getByText( 'Replying to Sam in a thread' ) ).toBeVisible();
	await user.click( composer );
	await user.keyboard( '{Enter}' );
	await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } );
	expect( calls( 'startChannelThread' ) ).toHaveLength( 1 );
	expect( calls( 'postChannelMessage' ) ).toHaveLength( 2 );
	expect( calls( 'postChannelMessage' )[ 1 ] ).toEqual( calls( 'postChannelMessage' )[ 0 ] );
	expect( decodeURIComponent( history.location.pathname ) ).toBe( mainPath );
} );

it( 'sends the reply to the thread the site returns when someone else started it first', async () => {
	const { user, calls } = setupReplies( { race: true } );
	await replyInThread( user );
	await user.keyboard( 'Joining in{Enter}' );
	await waitFor( () =>
		expect( calls( 'postChannelMessage' )[ 0 ]?.[ 2 ] ).toMatchObject( {
			conversation: 'already-started',
			text: 'Joining in',
		} )
	);
} );

it( 'frees the composer once the thread has the reply, while the bot still answers', async () => {
	const answer = deferred< never >();
	const { user, calls } = setupReplies( { answer: answer.promise } );
	const composer = await replyInThread( user );
	await user.keyboard( 'Which soup?{Enter}' );
	await screen.findByRole( 'link', { name: /Lunch plans.*1 reply/ } );
	expect( screen.queryByText( 'Replying to Sam in a thread' ) ).not.toBeInTheDocument();
	expect( composer ).toHaveTextContent( /^$/ );
	await act( async () => answer.reject( new Error( 'Out of credits' ) ) );
	expect( await screen.findByText( 'No answer from the site' ) ).toBeVisible();
	expect( composer ).toHaveTextContent( /^$/ );
	expect( calls( 'postChannelMessage' ) ).toHaveLength( 1 );
} );

it( 'shows faces and recent replies when available and keeps a row without them', async () => {
	vi.setSystemTime( new Date( LATER ) );
	await openKitchen( {
		viewer: 'user:17',
		messages: [
			{
				...messages[ 0 ],
				authorId: '17',
				thread: {
					id: 'lunch',
					title: 'Lunch plans',
					messageCount: 4,
					lastMessage: {
						role: 'user',
						author: 'Dana',
						preview: 'The second one…',
						createdAt: FIRST,
					},
					participants: [ 'Dana', 'Sam', 'Ana', 'Chris' ].map( ( name ) => ( {
						id: name,
						type: 'person',
						name,
					} ) ),
				},
			},
			{ ...messages[ 1 ], thread: { id: 'dinner', title: 'Dinner plans', messageCount: 1 } },
		],
	} );
	const lunch = within( await screen.findByRole( 'link', { name: /Lunch plans.*3 replies/ } ) );
	expect( lunch.getAllByRole( 'img' ) ).toHaveLength( 3 );
	expect( lunch.getByRole( 'img', { name: 'Dana' } ) ).toBeVisible();
	expect( lunch.getByText( 'Dana: The second one…' ) ).toBeVisible();
	const time = lunch.getByText( /4.*ago/ );
	expect( time ).toHaveAttribute( 'title', new Date( FIRST ).toLocaleString() );
	const dinner = within( screen.getByRole( 'link', { name: /Dinner plans.*No replies yet/ } ) );
	expect( dinner.queryByRole( 'img' ) ).not.toBeInTheDocument();
	expect( dinner.queryByText( /ago|:/ ) ).not.toBeInTheDocument();
} );

const threadPath = '/sites/wpcom:123/conversations/lunch';
const lunch = () => ( { id: 'lunch', title: 'Lunch plans', updatedAt: new Date().toISOString() } );

function setupThreads( {
	path,
	joined = false,
	hasAgents = true,
}: { path?: string; joined?: boolean; hasAgents?: boolean } = {} ) {
	const app = setup( { path, hasAgents, hasChannels: ! hasAgents } );
	const thread = lunch();
	const channels = ( isJoined: boolean ) => [
		{
			id: '42',
			name: 'Kitchen',
			mainConversationId: 'main',
			threads: isJoined ? [ thread ] : [],
		},
	];
	const run = async ( _provider: string, action: string, input?: Record< string, string > ) => {
		switch ( action ) {
			case 'listChannels':
				return channelList( channels( joined ) );
			case 'listChannelThreads':
				return input?.offset === '0'
					? {
							threads: [
								{
									...thread,
									messageCount: 2,
									joined,
									lastMessage: { role: 'user', author: 'Dana', preview: 'Lunch is ready.' },
									participants: [ { type: 'person', id: '5', name: 'Dana' } ],
								},
								{ id: 'breakfast', title: 'Breakfast', joined: true, updatedAt: FIRST },
							],
							nextOffset: 30,
					  }
					: { threads: [ { id: 'dinner', title: 'Dinner', joined: false } ], nextOffset: null };
			case 'readChannelConversation':
				return input?.conversation === 'main'
					? { id: 'main', channelId: '42', isMain: true, messages: [] }
					: { ...thread, channelId: '42', messages };
			default:
				return null;
		}
	};
	app.connector.runSitesAction.mockImplementation( run );
	app.connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
	return { ...app, run, channels };
}

it( 'shares one header and keeps the preview mounted between channels', async () => {
	const { connector, user, run, channels } = setupThreads( { joined: true } );
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		if ( action === 'listChannels' )
			return channelList( [
				...channels( true ),
				{ id: '43', name: 'Garden', mainConversationId: 'garden', threads: [] },
			] );
		if ( action === 'readChannelConversation' && input?.conversation === 'garden' )
			return { id: 'garden', channelId: '43', isMain: true, messages: [] };
		return run( provider, action, input );
	} );
	await user.click( await row( /^Kitchen$/ ) );
	const header = within( await screen.findByRole( 'banner' ) );
	expect( await header.findByRole( 'button', { name: 'Members' } ) ).toBeVisible();
	expect( header.getByText( 'Kitchen' ) ).toBeVisible();
	expect( screen.getByRole( 'tablist', { name: 'Preview tabs' } ) ).toBeVisible();
	const preview = await screen.findByTitle( 'Bakery' );
	expect( preview.tagName ).toBe( 'IFRAME' );
	await user.click( await row( /^Garden$/ ) );
	expect( await header.findByText( 'Garden' ) ).toBeVisible();
	expect( screen.getByTitle( 'Bakery' ) ).toBe( preview );
	act( () => connector.emit( 'onSetWorkspaceLayout', 'panel' ) );
	expect( header.queryByRole( 'button', { name: 'Members' } ) ).not.toBeInTheDocument();
	await user.click( await screen.findByRole( 'button', { name: 'Show chat' } ) );
	expect( await header.findByRole( 'button', { name: 'Members' } ) ).toBeVisible();
	act( () => connector.emit( 'onTogglePanel' ) );
	await screen.findByRole( 'button', { name: 'Show panel' } );
	fireEvent.keyDown( document, { code: 'KeyK', key: 'k', ctrlKey: true } );
	fireEvent.change( await screen.findByLabelText( 'Search commands' ), {
		target: { value: 'Toggle panel' },
	} );
	await user.click( await screen.findByRole( 'option', { name: 'Toggle panel' } ) );
	await screen.findByRole( 'button', { name: 'Hide panel' } );
	expect( screen.getByTitle( 'Bakery' ) ).toBe( preview );
} );

it( 'keeps the shared header and error message when the site is missing', async () => {
	const { connector } = setup( { path: '/sites/wpcom:404/conversations/main' } );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'This conversation could not load from the site.'
	);
	expect( screen.getByRole( 'banner' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Show panel' } ) ).not.toBeInTheDocument();
	expect( connector.getSiteConversation ).not.toHaveBeenCalled();
} );

it( 'keeps messages unread while the preview covers the channel', async () => {
	vi.spyOn( document, 'hasFocus' ).mockReturnValue( true );
	const { connector, run, user } = setupThreads( { path: mainPath } );
	await screen.findByRole( 'combobox', { name: 'Message this channel' } );
	await user.click( await screen.findByRole( 'button', { name: 'Expand panel' } ) );
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		const result = await run( provider, action, input );
		if ( action === 'listChannels' && result && 'channels' in result && result.channels ) {
			return {
				...result,
				channels: result.channels.map( ( channel: { mainConversationId?: string } ) =>
					channel.mainConversationId === 'main' ? { ...channel, mainActivityAt: LATER } : channel
				),
			};
		}
		return action === 'readChannelConversation' ? { ...result, updatedAt: LATER } : result;
	} );
	const seen = () => localStorage.getItem( 'studio-ui-site-conversation-seen:wpcom:123/main' );
	const before = seen();
	await pass( 65_000 );
	expect( seen() ).toBe( before );
	expect( within( await row( /^Kitchen/ ) ).getByLabelText( 'Unread' ) ).toBeVisible();
	await user.click( screen.getByRole( 'button', { name: 'Show chat' } ) );
	await waitFor( () => expect( seen() ).toContain( LATER ) );
} );

it( 'sends an annotation from the preview to the active channel as text', async () => {
	vi.spyOn( window.navigator, 'userAgent', 'get' ).mockReturnValue( 'Electron/38.0.0' );
	const { connector, run, user, history } = setupThreads( { hasAgents: false } );
	await user.click( await row( /^Kitchen$/ ) );
	await screen.findByRole( 'combobox', { name: 'Message this channel' } );
	await waitFor( () => expect( document.querySelector( 'webview' ) ).toBeInTheDocument() );
	const preview = document.querySelector( 'webview' )!;
	Object.assign( preview, {
		executeJavaScript: vi.fn().mockResolvedValue( undefined ),
		getWebContentsId: () => 1,
	} );
	fireEvent( preview, new Event( 'dom-ready' ) );
	const annotate = await screen.findByRole( 'button', { name: 'Annotate' } );
	await user.click( annotate );
	fireEvent(
		preview,
		Object.assign( new Event( 'console-message' ), {
			message:
				INSPECTOR_BRIDGE_PREFIX +
				JSON.stringify( {
					type: 'pick',
					target: {
						selector: 'h1',
						tag: 'h1',
						nearbyText: 'Fresh bread @[Baker Bot](bot:site-agent)',
						url: 'https://example.test/menu/?iframe=true&preview=true',
						path: '/menu/',
					},
					anchor: { left: 50, top: 50 },
				} ),
		} )
	);
	await user.type(
		await screen.findByRole( 'textbox', { name: 'Describe the change' } ),
		'Make the heading smaller'
	);
	const send = screen.getByRole( 'button', { name: 'Send annotation' } );
	const text = 'Make the heading smaller\n“Fresh bread @Baker Bot”\nhttps://example.test/menu/';
	let arrived = false;
	let answer = () => {};
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		const result = await run( provider, action, input );
		if ( action === 'postChannelMessage' ) {
			if ( ! arrived ) throw new Error( 'Offline' );
			await new Promise< void >( ( resolve ) => ( answer = resolve ) );
		}
		return action === 'readChannelConversation' && arrived
			? { ...result, messages: [ ...messages, { id: 'note', role: 'user', text } ] }
			: result;
	} );
	// One that didn't arrive stays on the page, to send again from there.
	await user.click( send );
	expect( await screen.findByText( 'Couldn’t send the message' ) ).toBeVisible();
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'postChannelMessage', {
		site: '123',
		conversation: 'main',
		text,
		mentions: '[]',
	} );
	expect( screen.getByRole( 'combobox', { name: 'Message this channel' } ) ).toHaveTextContent(
		''
	);
	await waitFor( () => expect( send ).toBeEnabled() );

	// One that arrived makes room for the next, while it's still being answered.
	arrived = true;
	await user.click( send );
	await waitFor( () => expect( send ).not.toBeInTheDocument() );
	expect( annotate ).toBeEnabled();
	answer();
	expect( history.location.pathname ).toMatch( /\/conversations\/main$/ );
} );

it( 'opens and pages through the channel’s threads on demand, then locates an unjoined thread in the sidebar', async () => {
	const { connector, user } = setupThreads();
	await user.click( await row( /^Kitchen$/ ) );
	const header = within( screen.getByRole( 'banner' ) );
	const button = await header.findByRole( 'button', { name: 'Threads' } );
	expect( header.getByText( 'Kitchen' ) ).toBeVisible();
	expect( header.getByRole( 'button', { name: /Bakery/ } ) ).toBeVisible();
	expect( header.getByRole( 'button', { name: 'Members' } ) ).toBeVisible();
	expect(
		connector.runSitesAction.mock.calls.some( ( [ , action ] ) => action === 'listChannelThreads' )
	).toBe( false );
	button.focus();
	await user.keyboard( '{Enter}' );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Threads' } ) );
	const list = within( await dialog.findByRole( 'group', { name: 'Channel threads' } ) );
	const [ first, second ] = list.getAllByRole( 'button' );
	expect( first ).toHaveAccessibleName( 'Lunch plans' );
	expect( first ).toHaveAccessibleDescription( /^2 replies Dana: Lunch is ready\. just now$/ );
	expect( within( first ).getByRole( 'img', { name: 'Dana' } ) ).toBeVisible();
	expect( second ).toHaveAccessibleName( 'Breakfast' );
	expect( second ).toHaveAccessibleDescription( /Joined/ );
	expect( second ).not.toHaveAccessibleDescription( /messages/ );
	await user.click( dialog.getByRole( 'button', { name: 'Load more' } ) );
	expect( await list.findByRole( 'button', { name: 'Dinner' } ) ).toBeVisible();
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'listChannelThreads', {
		site: '123',
		channel: '42',
		offset: '30',
	} );
	first.focus();
	await user.keyboard( '{Enter}' );
	expect( await row( /^Lunch plans$/ ) ).toHaveAttribute( 'aria-current', 'page' );
	const threadHeader = within( screen.getByRole( 'banner' ) );
	expect( threadHeader.getByText( 'Lunch plans' ) ).toBeVisible();
	expect( await threadHeader.findByRole( 'button', { name: 'Join' } ) ).toBeVisible();
	await user.click( threadHeader.getByRole( 'link', { name: 'Kitchen' } ) );
	expect( await screen.findByRole( 'button', { name: 'Threads' } ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Lunch plans' } ) ).not.toBeInTheDocument();
} );

it.each( [
	{ action: 'Join', joined: false, fails: false },
	{ action: 'Join', joined: false, fails: true },
	{ action: 'Leave from header', joined: true, fails: false },
	{ action: 'Leave from sidebar', joined: true, fails: true },
] )(
	'$action updates the sidebar despite an in-flight poll (site refuses: $fails)',
	async ( { action, joined, fails } ) => {
		const { user, connector, run, channels, history } = setupThreads( {
			path: threadPath,
			joined,
		} );
		const header = within( await screen.findByRole( 'banner' ) );
		const hasSidebarActions = () =>
			screen.queryByRole( 'button', { name: 'Thread actions for Lunch plans' } );
		let finishPoll!: ( result: ReturnType< typeof channels > ) => void;
		let finishWrite!: ( result: { joined: boolean } ) => void;
		let rejectWrite!: ( error: Error ) => void;
		await row( /^Lunch plans$/ );
		connector.runSitesAction.mockImplementation( ( provider, name, input ) => {
			if ( name === 'listChannels' )
				return new Promise< ReturnType< typeof channels > >( ( resolve ) => {
					finishPoll = resolve;
				} ).then( channelList );
			if ( name === 'setThreadJoined' )
				return new Promise( ( resolve, reject ) => {
					finishWrite = resolve;
					rejectWrite = reject;
				} );
			return run( provider, name, input );
		} );
		await pass( 30_100 );
		expect( finishPoll ).toBeTypeOf( 'function' );
		if ( joined ) {
			const trigger =
				action === 'Leave from sidebar'
					? hasSidebarActions()!
					: header.getByRole( 'button', { name: 'Thread actions' } );
			trigger.focus();
			await user.keyboard( '{Enter}' );
			const leave = await screen.findByRole( 'menuitem', { name: 'Leave thread' } );
			expect( leave ).toHaveFocus();
			await user.keyboard( '{Enter}' );
		} else {
			await user.click( header.getByRole( 'button', { name: 'Join' } ) );
		}
		await waitFor( () =>
			expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'setThreadJoined', {
				site: '123',
				conversation: 'lunch',
				joined: String( ! joined ),
			} )
		);
		const expectMembership = ( isJoined: boolean ) =>
			waitFor( () => expect( !! hasSidebarActions() ).toBe( isJoined ) );
		await expectMembership( ! joined );
		await act( async () => finishPoll( channels( joined ) ) );
		await expectMembership( ! joined );
		if ( fails ) {
			await act( async () => rejectWrite( new Error( 'The site refused this change.' ) ) );
			expect( await screen.findByText( 'The site refused this change.' ) ).toBeVisible();
		} else {
			await act( async () => finishWrite( { joined: ! joined } ) );
		}
		await expectMembership( fails ? joined : ! joined );
		expect( decodeURIComponent( history.location.pathname ) ).toBe( threadPath );
		expect( await row( /^Lunch plans$/ ) ).toHaveAttribute( 'aria-current', 'page' );
		expect( screen.getByText( 'Is the menu live?' ) ).toBeVisible();
	}
);

it( 'starts a thread without pulling back someone who went elsewhere meanwhile', async () => {
	const { connector, run, user, history } = setupThreads( {
		path: '/sites/wpcom:123/conversations/main',
	} );
	const started = deferred< { id: string } >();
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		if ( action === 'startChannelThread' ) return started.promise;
		if ( action === 'readChannelConversation' && input?.conversation === 'main' )
			return { id: 'main', channelId: '42', isMain: true, messages: [ messages[ 0 ] ] };
		return run( provider, action, input );
	} );
	await user.click( await screen.findByRole( 'button', { name: 'Reply in thread' } ) );
	await user.type(
		screen.getByRole( 'combobox', { name: /^Reply to .* in a thread$/ } ),
		'Reply{Enter}'
	);
	await waitFor( () =>
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'startChannelThread', {
			site: '123',
			conversation: 'main',
			message: 'm1',
		} )
	);
	await act( () => history.push( threadPath ) );
	await screen.findByText( 'Is the menu live?' );
	const { pathname } = history.location;
	await act( async () => started.resolve( { id: 'new' } ) );
	expect( history.location.pathname ).toBe( pathname );
} );

it( 'gives a failed message back when someone else wrote the same thing', async () => {
	const { connector, run, user } = setupThreads( { path: threadPath } );
	const same = { id: 'm9', role: 'user' as const, text: 'Yes', authorId: '7', author: 'Ana' };
	let failed = false;
	connector.sendSiteConversationMessage.mockImplementation( async () => {
		failed = true;
		throw new Error( 'Offline' );
	} );
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		const result = await run( provider, action, input );
		return action === 'readChannelConversation'
			? { ...result, viewer: 'user:5', messages: failed ? [ ...messages, same ] : messages }
			: result;
	} );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this thread' } );
	await user.type( composer, 'Yes{Enter}' );
	expect( await screen.findByText( 'Couldn’t send the message' ) ).toBeVisible();
	await waitFor( () => expect( composer ).toHaveTextContent( 'Yes' ) );
} );

it( 'loads earlier messages, and keeps them when new ones arrive', async () => {
	const { connector, run, user } = setupThreads( { path: threadPath } );
	const all = [ 'One', 'Two', 'Three', 'Four', 'Five' ].map( ( text, index ) => ( {
		id: `m${ index }`,
		role: 'user' as const,
		text,
		authorId: '5',
	} ) );
	let count = 4;
	let offline = true;
	let finish: () => void = () => undefined;
	connector.sendSiteConversationMessage.mockImplementation(
		() => new Promise( ( resolve ) => ( finish = () => resolve( undefined as never ) ) )
	);
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		const result = await run( provider, action, input );
		if ( action !== 'readChannelConversation' ) return result;
		if ( input?.before && offline ) throw new Error( 'Offline' );
		const end = Number( input?.before ?? count );
		const start = Math.max( 0, end - 2 );
		return {
			...result,
			viewer: 'user:5',
			messages: all.slice( start, end ),
			earlier: start || undefined,
		};
	} );
	const shown = () =>
		all.filter( ( { text } ) => screen.queryByText( text ) ).map( ( { text } ) => text );
	const load = await screen.findByRole( 'button', { name: 'Load earlier messages' } );
	expect( shown() ).toEqual( [ 'Three', 'Four' ] );

	await user.click( load );
	expect( await screen.findByText( 'Couldn’t load earlier messages' ) ).toBeVisible();
	offline = false;

	// An earlier message with the same words isn't the one on its way.
	await user.type( screen.getByRole( 'combobox', { name: 'Message this thread' } ), 'One{Enter}' );
	expect( await screen.findByText( 'One' ) ).toBeVisible();
	await user.click( load );
	await waitFor( () => expect( load ).not.toBeInTheDocument() );
	expect( screen.getAllByText( 'One' ) ).toHaveLength( 2 );
	expect( screen.getByText( 'Earlier messages loaded' ) ).toBeInTheDocument();
	expect( document.activeElement ).toHaveTextContent( 'One' );

	count = 5;
	finish();
	await waitFor( () => expect( screen.getAllByText( 'One' ) ).toHaveLength( 1 ) );
	await waitFor( () => expect( shown() ).toEqual( [ 'One', 'Two', 'Three', 'Four', 'Five' ] ) );
} );

it( 'offers to retry a conversation the site can’t return', async () => {
	const { connector, user } = setup( { path: '/' } );
	const read = connector.getSiteConversation.getMockImplementation()!;
	connector.getSiteConversation.mockRejectedValue( new Error( 'Offline' ) );
	await openEarlierChats( user );
	await user.click( await row( /^Spring menu/ ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'could not load' );
	connector.getSiteConversation.mockImplementation( read );
	await user.click( screen.getByRole( 'button', { name: 'Retry' } ) );
	expect( await screen.findByText( 'Is the menu live?' ) ).toBeVisible();
	const header = within( screen.getByRole( 'banner' ) );
	expect( header.queryByRole( 'button', { name: 'Threads' } ) ).not.toBeInTheDocument();
	expect( header.queryByRole( 'button', { name: 'Join' } ) ).not.toBeInTheDocument();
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

it( 'does not ask for channels or conversations when a site has neither channels nor a bot', async () => {
	const { connector } = setup( {
		hasAgents: false,
		path: '/sites/wpcom:123/conversations/u1-abc',
	} );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'could not load' );
	await pass( 30_000 );
	expect( connector.runSitesAction ).not.toHaveBeenCalled();
} );

it.each( [ 'Check this', '' ] )(
	'uploads files before sending a chat message (%j)',
	async ( text ) => {
		const { connector, user, receive } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
		const file = {
			url: 'https://example.test/uploads/menu.csv',
			filename: 'menu.csv',
			mediaType: 'text/csv',
		};
		const upload = deferred< typeof file >();
		connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
			action === 'uploadConversationFile' ? upload.promise : null
		);
		// The bot is still answering when the chat has the message.
		const answer = deferred< void >();
		connector.sendSiteConversationMessage.mockImplementation( async () => {
			receive( text );
			const read = connector.getSiteConversation.getMockImplementation()!;
			connector.getSiteConversation.mockImplementation( async ( ...args ) => {
				const chat = await read( ...args );
				return {
					...chat,
					messages: chat.messages.map( ( row ) =>
						row.id === 'm4' ? { ...row, files: [ file ] } : row
					),
				};
			} );
			await answer.promise;
		} );
		const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
		if ( text ) await user.type( composer, text );
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'a,b' ], 'menu.csv', { type: 'text/csv' } ) ] },
		} );
		await screen.findByText( /anyone with the link/i );
		await user.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'uploadConversationFile', {
				site: '123',
				agentId: 'site-agent',
				filename: 'menu.csv',
				data: 'YSxi',
			} )
		);
		expect( connector.sendSiteConversationMessage ).not.toHaveBeenCalled();
		upload.resolve( file );
		await waitFor( () =>
			expect( connector.sendSiteConversationMessage ).toHaveBeenCalledWith(
				'wpcom',
				123,
				'site-agent',
				'u1-abc',
				{ text, mentions: [], files: [ file ] }
			)
		);
		await waitFor( () =>
			expect( screen.getByRole( 'link', { name: 'menu.csv' } ) ).toHaveAttribute( 'href', file.url )
		);
		await waitFor(
			() => expect( screen.queryByText( /anyone with the link/i ) ).not.toBeInTheDocument(),
			{
				timeout: 8000,
			}
		);
		await user.type( composer, 'Next' );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).toBeEnabled()
		);
		answer.resolve();
	}
);

it( 'keeps the draft when uploading fails and retries only the failed file', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const uploaded: string[] = [];
	let refuse = true;
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action !== 'uploadConversationFile' ) return null;
		const filename = input!.filename;
		uploaded.push( filename );
		if ( filename === 'b.pdf' && refuse )
			throw new Error( 'This site doesn’t allow this file type.' );
		return { url: `https://example.test/${ filename }`, filename, mediaType: 'application/pdf' };
	} );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, 'Read both' );
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ 'a' ], 'a.pdf' ), new File( [ 'b' ], 'b.pdf' ) ] },
	} );
	await screen.findByText( 'b.pdf' );
	await user.type( composer, '{Enter}' );
	await screen.findByText( 'This site doesn’t allow this file type.' );
	expect( composerText( composer ) ).toBe( 'Read both' );
	expect( screen.getByText( 'a.pdf' ) ).toBeVisible();
	expect( screen.getByText( 'b.pdf' ) ).toBeVisible();
	expect( connector.sendSiteConversationMessage ).not.toHaveBeenCalled();
	refuse = false;
	await user.type( composer, '{Enter}' );
	await waitFor( () => expect( connector.sendSiteConversationMessage ).toHaveBeenCalledOnce() );
	expect( uploaded ).toEqual( [ 'a.pdf', 'b.pdf', 'b.pdf' ] );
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

it.each( [
	{ chat: 'channel', mention: 'person', reportsActivity: true, immediate: false },
	{ chat: 'thread', mention: 'nobody', reportsActivity: true, immediate: false },
	{ chat: 'channel', mention: 'bot', reportsActivity: true, immediate: true, checkArrival: true },
	{
		chat: 'channel',
		mention: 'bot',
		reportsActivity: true,
		immediate: false,
		perMessage: true,
		checkArrival: true,
	},
	{ chat: 'channel', mention: 'blocked bot', reportsActivity: true, immediate: false },
	{
		chat: 'channel',
		mention: 'nobody',
		reportsActivity: false,
		immediate: true,
		checkArrival: true,
	},
	{ chat: 'conversation', mention: 'nobody', reportsActivity: true, immediate: true },
	{ chat: 'channel', mention: 'nobody', reportsActivity: true, immediate: true, direct: true },
] )(
	'shows Working immediately: $immediate (in a $chat, mentioning $mention, reports activity: $reportsActivity, per-message: $perMessage)',
	async ( { chat, mention, reportsActivity, immediate, direct, perMessage, checkArrival } ) => {
		const conversation = chat === 'conversation';
		const thread = chat === 'thread';
		const id = conversation ? 'u1-abc' : thread ? 'lunch' : 'main';
		const { connector, user } = setup( { path: `/sites/wpcom:123/conversations/${ id }` } );
		let activeAgents: string[] = [];
		let threadAgents: string[] = [];
		let arrived = false;
		const posted = deferred< void >();
		const name = mention === 'person' ? 'Dana' : mention.endsWith( 'bot' ) ? 'Franklin' : '';
		const text = name ? `Hello @${ name }` : 'Hello everyone';
		const status = () => ( reportsActivity ? { activeAgents } : {} );
		if ( conversation ) {
			connector.getSiteConversation.mockResolvedValue( { id, messages: [], ...status() } );
		} else {
			connector.getSiteConversation.mockRejectedValue( new Error( 'Not found' ) );
		}
		connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
			if ( action === 'listChannels' )
				return channelList(
					conversation
						? []
						: [
								{
									id: '42',
									name: 'Kitchen',
									direct,
									...( perMessage && { effectiveBotReplies: 'per-message' } ),
									mainConversationId: 'main',
									threads: [ lunch() ],
								},
						  ]
				);
			if ( action === 'readChannelConversation' )
				return {
					id,
					channelId: '42',
					isMain: ! thread,
					messages: arrived
						? [
								{
									id: 'sent',
									role: 'user',
									text,
									author: 'Sam',
									...( perMessage && {
										thread: {
											...lunch(),
											messageCount: 2,
											activeAgents: threadAgents,
											lastMessage: { role: 'user', author: 'Sam', preview: 'Let’s plan lunch' },
										},
									} ),
								},
						  ]
						: [],
					...status(),
				};
			if ( action === 'postChannelMessage' ) return posted.promise;
			if ( action === 'members' )
				return {
					canUpdate: false,
					members: [
						{ type: 'person', id: '5', name: 'Dana' },
						{
							type: 'bot',
							id: 'franklin',
							name: 'Franklin',
							policy: {},
							canChat: mention !== 'blocked bot',
						},
						{ type: 'bot', id: 'ada', name: 'Ada' },
					],
				};
			return null;
		} );
		connector.sendSiteConversationMessage.mockReturnValue( posted.promise );
		saveComposerDraft( `site-conversation:wpcom:123/${ id }`, {
			text: name ? `Hello @[${ name }](${ name === 'Dana' ? 'user:5' : 'bot:franklin' })` : text,
			attachments: [],
		} );
		const composer = await screen.findByRole( 'combobox', { name: `Message this ${ chat }` } );
		await user.click( composer );
		await user.keyboard( '{Enter}' );
		expect( await screen.findByText( text ) ).toBeVisible();
		if ( mention === 'blocked bot' ) await screen.findByText( 'Franklin can’t answer you' );
		const botStatus = { name: 'Bot status' };
		if ( immediate ) {
			expect( screen.getByText( 'Working' ) ).toBeVisible();
		} else {
			expect( screen.queryByRole( 'group', botStatus ) ).not.toBeInTheDocument();
		}
		if ( checkArrival ) {
			arrived = true;
			threadAgents = [ 'franklin' ];
			await pass( 2_000 );
			expect( await screen.findByText( 'Sam' ) ).toBeVisible();
			if ( reportsActivity ) {
				expect( screen.queryByRole( 'group', botStatus ) ).not.toBeInTheDocument();
			} else {
				expect( screen.getByText( 'Working' ) ).toBeVisible();
			}
			if ( perMessage ) {
				const link = await screen.findByRole( 'link', {
					name: /Lunch plans.*Franklin is working/,
				} );
				expect( within( link ).getByText( 'Franklin is working' ) ).toBeVisible();
				threadAgents = [ 'franklin', 'ada' ];
				await pass( 5_000 );
				expect( link ).toHaveAccessibleName( /Lunch plans.*Franklin and Ada are working/ );
				threadAgents = [];
				await pass( 5_000 );
				expect( link ).toHaveAccessibleName( /Lunch plans.*1 reply.*Sam: Let’s plan lunch/ );
				expect( link ).not.toHaveAccessibleName( /working/ );
				expect( screen.queryByRole( 'group', botStatus ) ).not.toBeInTheDocument();
			}
		}
		if ( reportsActivity && ( ! immediate || checkArrival ) ) {
			activeAgents = [ 'franklin' ];
			await pass( 2_000 );
			const statusLine = await screen.findByRole( 'group', botStatus );
			expect( within( statusLine ).getByText( 'Franklin is working' ) ).toBeVisible();
			if ( checkArrival ) {
				activeAgents = [];
				await pass( 2_000 );
				expect( screen.queryByRole( 'group', botStatus ) ).not.toBeInTheDocument();
			}
		}
		await act( async () => posted.resolve() );
		if ( ! reportsActivity ) expect( screen.queryByText( 'Working' ) ).not.toBeInTheDocument();
	}
);

it( 'shows everyone in a conversation which bots are working and which come after', async () => {
	const { connector } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const read = connector.getSiteConversation.getMockImplementation()!;
	const report = ( activeAgents: string[], nextAgents: string[] ) =>
		connector.getSiteConversation.mockImplementation( async ( ...args ) => ( {
			...( await read( ...args ) ),
			activeAgents,
			nextAgents,
		} ) );
	report( [ 'franklin' ], [ 'ledger', 'scout' ] );
	expect(
		await screen.findByText( 'Franklin is working · ledger and scout are next' )
	).toBeVisible();
	report( [ 'ledger', 'scout' ], [] );
	await pass( 5_000 );
	expect( await screen.findByText( 'ledger and scout are working' ) ).toBeVisible();
	report( [], [] );
	await pass( 5_000 );
	await waitFor( () => expect( screen.queryByText( /working/ ) ).not.toBeInTheDocument() );
} );

it( 'sends mentions normally and shows one temporary notice naming the bots that can’t answer', async () => {
	saveComposerDraft( 'site-conversation:wpcom:123/u1-abc', {
		text: 'Hi @[Franklin](bot:franklin) @[Baker Bot](bot:site-agent)',
		attachments: [],
	} );
	const { connector, receive, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const bots = [
		{ id: 'franklin', name: 'Franklin' },
		{ id: 'site-agent', name: 'Baker Bot' },
	];
	connector.listConversationAgents.mockResolvedValue( bots );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'members'
			? {
					canUpdate: false,
					members: bots.map( ( bot ) => ( {
						...bot,
						type: 'bot',
						canChat: false,
						policy: {},
						overrides: {},
					} ) ),
			  }
			: []
	);
	connector.sendSiteConversationMessage.mockImplementation( async () =>
		receive( 'Hi @Franklin @Baker Bot' )
	);
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.click( composer );
	await user.keyboard( '{Enter}' );

	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledWith(
		'wpcom',
		123,
		'site-agent',
		'u1-abc',
		{
			text: 'Hi @Franklin @Baker Bot',
			mentions: [
				{ type: 'agent', id: 'franklin' },
				{ type: 'agent', id: 'site-agent' },
			],
		}
	);
	const notice = 'Franklin, Baker Bot can’t answer you';
	expect( await screen.findByText( notice ) ).toBeVisible();
	expect( screen.getAllByText( 'Ask a site admin for access.' ) ).toHaveLength( 1 );
	await pass( 7_000 );
	await waitFor( () => expect( screen.queryByText( notice ) ).not.toBeInTheDocument() );
} );

it( 'says when a mentioned bot was deleted while the chat was open', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const baker = { id: 'site-agent', name: 'Baker Bot' };
	connector.listConversationAgents.mockResolvedValue( [ baker, { id: 'scout', name: 'Scout' } ] );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this conversation' } );
	await user.type( composer, '@sco' );
	await user.click( await screen.findByRole( 'option', { name: /Scout/ } ) );
	connector.listConversationAgents.mockResolvedValue( [ baker ] );
	await user.keyboard( 'yo{Enter}' );
	expect( await screen.findByText( 'Scout can’t answer' ) ).toBeVisible();
	await user.type( composer, '@sco' );
	expect( screen.queryByRole( 'option', { name: /Scout/ } ) ).not.toBeInTheDocument();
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

it( 'stops filling the page with earlier messages after a few tries', async () => {
	const { connector } = setup( { path: mainPath, hasAgents: false, hasChannels: true } );
	let reads = 0;
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action !== 'readChannelConversation' ) return null;
		const end = Number( input?.before ?? 5000 );
		if ( input?.before ) reads++;
		return {
			id: 'main',
			channelId: '42',
			earlier: end - 100,
			messages: botSteps( end - 100, 100 ),
		};
	} );
	await screen.findByRole( 'button', { name: /^\d+ steps$/ } );
	await pass( 3_000 );
	expect( reads ).toBe( 3 );
	expect( screen.getByRole( 'button', { name: 'Load earlier messages' } ) ).toBeVisible();
} );

it.each( [
	{ scenario: 'a shell run already in progress', initial: 'running', tool: 'bash', reloads: 1 },
	{ scenario: 'a read-only run', initial: 'running', tool: 'Read', reloads: 0 },
	{ scenario: 'a run finished before opening', initial: 'finished', tool: 'bash', reloads: 0 },
	{ scenario: 'a run between polls', initial: 'idle', tool: 'bash', reloads: 1 },
	{
		scenario: 'a legacy run already in progress',
		initial: 'running',
		tool: 'bash',
		reloads: 1,
		legacy: true,
	},
	{
		scenario: 'a shell run while the panel is closed',
		initial: 'running',
		tool: 'bash',
		reloads: 1,
		closed: true,
	},
] )(
	'reloads the site preview $reloads time(s) for $scenario',
	async ( { initial, tool, reloads, legacy, closed } ) => {
		vi.spyOn( navigator, 'userAgent', 'get' ).mockReturnValue( 'Electron/38.0.0' );
		const { connector } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
		const [ step ] = botSteps( 0, 1 );
		const run = { ...step, agent: 'site-agent', step: { kind: 'call' as const, name: tool } };
		const reply = { ...messages[ 1 ], runId: run.runId };
		// When run IDs are available, another bot can stay busy after this one finishes.
		const other = { agent: 'franklin', run_id: 'other', label: 'Checking' };
		const working = { agent: run.agent, run_id: run.runId!, label: 'Working' };
		const status = ( running: boolean ) => ( {
			activeAgents: [ ...( running ? [ run.agent ] : [] ), other.agent ],
			...( ! legacy && { activity: running ? [ other, working ] : [ other ] } ),
		} );
		connector.getSiteConversation.mockResolvedValue( {
			id: 'u1-abc',
			...status( initial === 'running' ),
			messages: [
				messages[ 0 ],
				...( initial === 'idle' ? [] : [ run ] ),
				...( initial === 'finished' ? [ reply ] : [] ),
			],
		} );
		await screen.findByText( messages[ 0 ].text );
		await waitFor( () => expect( document.querySelector( 'webview' ) ).toBeInTheDocument() );
		const webview = document.querySelector( 'webview' )!;
		const reload = vi.fn();
		Object.assign( webview, {
			getWebContentsId: () => 1,
			executeJavaScript: vi.fn( async () => '' ),
			loadURL: vi.fn( async () => {} ),
			reload,
		} );
		fireEvent( webview, new Event( 'dom-ready' ) );
		if ( closed ) fireEvent.click( screen.getByRole( 'button', { name: 'Hide panel' } ) );
		await pass( 5_100 );
		expect( reload ).not.toHaveBeenCalled();

		connector.getSiteConversation.mockResolvedValue( {
			id: 'u1-abc',
			...status( false ),
			messages: [
				messages[ 0 ],
				run,
				reply,
				...( initial === 'finished' ? [ messages[ 2 ] ] : [] ),
			],
		} );
		await pass( 5_100 );
		expect(
			screen.getByText( initial === 'finished' ? messages[ 2 ].text : reply.text )
		).toBeVisible();
		expect( reload ).toHaveBeenCalledTimes( reloads );
		await pass( 5_100 );
		expect( reload ).toHaveBeenCalledTimes( reloads );
		// Reloading a closed panel keeps it closed.
		if ( closed ) expect( screen.getByRole( 'button', { name: 'Show panel' } ) ).toBeVisible();
	}
);

it( 'keeps an open summary open when the bot replies', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const working: SiteConversation = {
		id: 'u1-abc',
		activity: [ { run_id: 'long', agent: 'site-agent', label: 'Checking' } ],
		messages: [ messages[ 0 ], ...botSteps( 0, 2 ) ],
	};
	connector.getSiteConversation.mockResolvedValue( working );
	await user.click( await screen.findByRole( 'button', { name: '2 steps' } ) );
	expect( screen.getAllByText( 'Read a file' ) ).toHaveLength( 2 );
	connector.getSiteConversation.mockResolvedValue( {
		...working,
		activity: [],
		messages: [
			...working.messages,
			{ id: 'done', runId: 'long', role: 'assistant', text: 'All done.' },
		],
	} );
	await pass( 5_100 );
	expect( await screen.findByText( 'All done.' ) ).toBeVisible();
	expect( screen.getAllByText( 'Read a file' ) ).toHaveLength( 2 );
} );

it( 'changes bot step visibility for earlier replies without hiding failures or approvals', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const step = (
		id: string,
		runId: string,
		step: NonNullable< SiteConversation[ 'messages' ][ number ][ 'step' ] >
	) => ( {
		id,
		runId,
		role: 'assistant' as const,
		text: '',
		step,
		createdAt: FIRST,
	} );
	const conversation: SiteConversation = {
		id: 'u1-abc',
		activity: [ { run_id: 'active', agent: 'site-agent', label: 'Checking' } ],
		messages: [
			step( 'c1', 'first', {
				kind: 'call',
				callId: '1',
				label: '<b>Check menu</b>',
				input: { command: 'private command' },
			} ),
			step( 'r1', 'first', {
				kind: 'result',
				callId: '1',
				success: true,
				output: 'private output',
			} ),
			step( 'c2', 'first', {
				kind: 'call',
				callId: '2',
				label: 'Check draft',
				input: 'never show',
			} ),
			step( 'r2', 'first', { kind: 'result', callId: '2', withheld: true, success: false } ),
			{
				id: 'reply',
				runId: 'first',
				role: 'assistant',
				text: 'The menu is live.',
				createdAt: LATER,
			},
			step( 'c3', 'active', { kind: 'call', callId: '1', label: 'Read specials' } ),
			step( 'c4', 'old', { kind: 'call', callId: '1', label: 'Find specials' } ),
		],
	};
	connector.getSiteConversation.mockResolvedValue( conversation );
	connector.runSitesAction.mockImplementation( async ( _provider, action ) =>
		action === 'approvals'
			? [
					{
						id: 'approval',
						summary: 'Publish the menu?',
						canApprove: true,
						canDecline: true,
						changes: [],
					},
			  ]
			: null
	);
	const summary = await screen.findByRole( 'button', { name: 'Worked for 4m 42s · 2 steps' } );
	expect(
		summary.compareDocumentPosition( screen.getByText( 'The menu is live.' ) ) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect( screen.queryByText( '<b>Check menu</b>' ) ).not.toBeInTheDocument();
	summary.focus();
	await user.keyboard( '{Enter}' );
	expect( summary ).toHaveAttribute( 'aria-expanded', 'true' );
	const detail = screen.getByRole( 'button', { name: '<b>Check menu</b>' } );
	expect( screen.queryByText( 'private output' ) ).not.toBeInTheDocument();
	await user.click( detail );
	expect( screen.getByText( 'private output' ) ).toBeVisible();
	expect(
		screen.getByText( 'Only the person who asked and site admins can see the details.' )
	).toBeVisible();
	expect( screen.queryByText( 'never show' ) ).not.toBeInTheDocument();
	const choose = async ( name: string ) => {
		await user.click( screen.getByRole( 'button', { name: 'Show bot steps' } ) );
		await user.click( await screen.findByRole( 'menuitemradio', { name } ) );
	};
	await choose( 'Never' );
	await waitFor( () => expect( summary ).not.toBeInTheDocument() );
	expect( screen.queryByText( '<b>Check menu</b>' ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Failed' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Approve' } ) ).toBeVisible();
	await choose( 'Always' );
	expect( await screen.findByRole( 'button', { name: '<b>Check menu</b>' } ) ).toBeVisible();
	expect( screen.getByText( 'Running' ) ).toBeVisible();
	expect( screen.getByText( 'No result' ) ).toBeVisible();
	connector.getSiteConversation.mockResolvedValue( { ...conversation, activity: [] } );
	await pass( 5_100 );
	await waitFor( () => expect( screen.queryByText( 'Running' ) ).not.toBeInTheDocument() );
	expect( screen.getAllByText( 'No result' ) ).toHaveLength( 2 );
} );

const botSteps = ( from: number, count: number ): SiteConversation[ 'messages' ] =>
	Array.from( { length: count }, ( _, index ) => ( {
		id: `step-${ from + index }`,
		runId: 'long',
		role: 'assistant',
		text: '',
		step: { kind: 'call', callId: `${ from + index }`, label: 'Read a file' },
	} ) );

it( 'loads what came before when bot steps fill the page', async () => {
	const { connector } = setup( { path: mainPath, hasAgents: false, hasChannels: true } );
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action !== 'readChannelConversation' ) return null;
		return input?.before
			? { id: 'main', channelId: '42', messages: [ messages[ 0 ], ...botSteps( 0, 5 ) ] }
			: { id: 'main', channelId: '42', earlier: 6, messages: botSteps( 5, 100 ) };
	} );
	expect( await screen.findByText( messages[ 0 ].text ) ).toBeVisible();
	expect( await screen.findByRole( 'button', { name: '105 steps' } ) ).toBeVisible();
} );

const siteQuestion = {
	text: 'Which <b>site</b>?',
	choices: [ { label: 'Staging', description: 'Test here' }, { label: 'Production' } ],
	multiple: false,
	allow_text: true,
	max_files: 0,
	state: 'open' as const,
};

it( 'answers a site question once and refreshes the answer and reply in the chat', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	const message = {
		id: 'q',
		role: 'assistant' as const,
		text: '',
		agent: 'site-agent',
		question: siteQuestion,
	};
	const conversation = { id: 'u1-abc', messages: [ message ], activeAgents: [ 'site-agent' ] };
	const read = ( _provider: unknown, _id: unknown, agentId: string ) => {
		if ( agentId !== 'site-agent' ) throw new Error( 'Forbidden' );
		return Promise.resolve( conversation );
	};
	connector.getSiteConversation.mockImplementation( read );
	const sending = deferred< void >();
	connector.sendSiteConversationMessage.mockReturnValue( sending.promise );
	const group = await screen.findByRole( 'group', { name: siteQuestion.text } );
	expect( screen.queryByText( /is working/ ) ).not.toBeInTheDocument();
	const choice = within( group ).getByRole( 'radio', {
		name: 'Staging',
		description: 'Test here',
	} );
	choice.focus();
	await user.keyboard( ' ' );
	expect( choice ).toBeDisabled();
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledExactlyOnceWith(
		'wpcom',
		123,
		'site-agent',
		conversation.id,
		{ text: 'Staging', mentions: [], answer: { messageId: 'q' } }
	);
	connector.getSiteConversation.mockResolvedValue( {
		...conversation,
		activeAgents: [],
		messages: [
			{ ...message, question: { ...siteQuestion, state: 'answered' } },
			{ id: 'a', role: 'user', text: 'Staging', answerTo: 'q' },
			{ id: 'r', role: 'assistant', text: 'Staging is ready.' },
		],
	} );
	sending.resolve();
	await waitFor( () => expect( within( group ).queryByRole( 'radio' ) ).not.toBeInTheDocument() );
	expect( within( group ).getByText( 'Staging' ) ).toBeVisible();
	expect( await screen.findByText( 'Staging is ready.' ) ).toBeVisible();
} );

it( 'keeps selected choices on failure and sends a typed answer from the composer', async () => {
	const { connector, user } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	connector.getSiteConversation.mockResolvedValue( {
		id: 'u1-abc',
		messages: [
			{ id: 'q', role: 'assistant', text: '', question: { ...siteQuestion, multiple: true } },
		],
	} );
	const group = await screen.findByRole( 'group', { name: siteQuestion.text } );
	const staging = within( group ).getByRole( 'checkbox', { name: 'Staging' } );
	const production = within( group ).getByRole( 'checkbox', { name: 'Production' } );
	await user.click( staging );
	await user.click( production );
	expect( connector.sendSiteConversationMessage ).not.toHaveBeenCalled();
	connector.sendSiteConversationMessage.mockRejectedValue( new Error( 'Offline' ) );
	expect( staging ).toBeChecked();
	expect( production ).toBeChecked();
	await user.click( within( group ).getByRole( 'button', { name: 'Send' } ) );
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledOnce();
	expect( await screen.findByText( 'Couldn’t send the message' ) ).toBeVisible();
	expect( staging ).toBeChecked();
	expect( production ).toBeChecked();
	expect( connector.sendSiteConversationMessage.mock.lastCall?.[ 4 ] ).toMatchObject( {
		text: 'Staging\nProduction',
		answer: { messageId: 'q' },
	} );
	await user.click( within( group ).getByRole( 'button', { name: 'Write an answer' } ) );
	const composer = screen.getByRole( 'combobox', { name: 'Message this conversation' } );
	await user.keyboard( 'Neither{Enter}' );
	await waitFor( () => expect( composer ).toHaveTextContent( 'Neither' ) );
	expect( connector.sendSiteConversationMessage.mock.lastCall?.[ 4 ] ).toMatchObject( {
		text: 'Neither',
		answer: { messageId: 'q' },
	} );
} );

it( 'shows closed and read-only questions without offering answers', async () => {
	const { connector } = setup( { path: '/sites/wpcom:123/conversations/u1-abc' } );
	connector.getSiteConversation.mockResolvedValue( {
		id: 'u1-abc',
		viewer: null,
		messages: [
			{ id: 'open', role: 'assistant', text: '', question: siteQuestion },
			{
				id: 'closed',
				role: 'assistant',
				text: '',
				question: { ...siteQuestion, text: 'Old question', state: 'cancelled' },
			},
		],
	} );
	const open = await screen.findByRole( 'group', { name: siteQuestion.text } );
	expect( within( open ).getByText( 'Staging' ) ).toBeVisible();
	const closed = screen.getByRole( 'group', { name: 'Old question' } );
	for ( const group of [ open, closed ] ) {
		expect( within( group ).queryByRole( 'radio' ) ).not.toBeInTheDocument();
		expect( within( group ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	}
	expect( within( closed ).getByText( 'Closed' ) ).toBeVisible();
} );

it( 'uses the asking bot and uploaded files in a thread, then refreshes a closed question', async () => {
	const { connector, run, user } = setupThreads( { path: threadPath, joined: true } );
	const file = {
		url: 'https://example.test/menu.csv',
		filename: 'menu.csv',
		mediaType: 'text/csv',
	};
	let closed = false;
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		if ( action === 'uploadConversationFile' ) return file;
		const result = await run( provider, action, input );
		if ( action !== 'readChannelConversation' || input?.conversation !== 'lunch' ) return result;
		return {
			...result,
			viewer: 'user:5',
			messages: [
				{
					id: 'q',
					role: 'assistant',
					agent: 'franklin',
					text: '',
					question: {
						...siteQuestion,
						taskId: 'asking-run',
						choices: [],
						allow_text: false,
						max_files: 1,
						state: closed ? 'cancelled' : 'open',
					},
				},
			],
		};
	} );
	connector.sendSiteConversationMessage.mockImplementation( async () => {
		closed = true;
		throw new Error( 'This question is no longer open.' );
	} );
	const group = await screen.findByRole( 'group', { name: siteQuestion.text } );
	await user.click( within( group ).getByRole( 'button', { name: 'Add files' } ) );
	fireEvent.change( within( group ).getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ 'a,b' ], file.filename, { type: file.mediaType } ) ] },
	} );
	await waitFor( () =>
		expect( within( group ).getByRole( 'button', { name: 'Send' } ) ).toBeEnabled()
	);
	await user.click( within( group ).getByRole( 'button', { name: 'Send' } ) );
	expect( await screen.findByText( 'This question is no longer open.' ) ).toBeVisible();
	expect( await within( group ).findByText( 'Closed' ) ).toBeVisible();
	expect( connector.sendSiteConversationMessage ).toHaveBeenCalledExactlyOnceWith(
		'wpcom',
		123,
		'franklin',
		'lunch',
		{ text: '', mentions: [], files: [ file ], answer: { messageId: 'q', taskId: 'asking-run' } }
	);
} );

it( 'answers an open question from the message box unless the message is for someone else', async () => {
	const { connector, run, user } = setupThreads( { path: threadPath, joined: true } );
	connector.runSitesAction.mockImplementation( async ( provider, action, input ) => {
		if ( action === 'members' ) {
			return { canUpdate: false, members: [ { type: 'person', id: '6', name: 'Ana' } ] };
		}
		const result = await run( provider, action, input );
		if ( action !== 'readChannelConversation' || input?.conversation !== 'lunch' ) return result;
		return {
			...result,
			viewer: 'user:5',
			messages: [
				{ id: 'q', role: 'assistant', agent: 'franklin', text: '', question: siteQuestion },
			],
		};
	} );
	const composer = await screen.findByRole( 'combobox', { name: 'Message this thread' } );
	expect( await screen.findByText( /^Answer / ) ).toBeVisible();
	await user.type( composer, 'Lunch? @An' );
	await user.click( await screen.findByRole( 'option', { name: /Ana/ } ) );
	await user.keyboard( '{Enter}' );
	await waitFor( () =>
		expect( connector.sendSiteConversationMessage.mock.lastCall?.[ 4 ] ).toEqual( {
			text: 'Lunch? @Ana',
			mentions: [ { type: 'user', id: '6' } ],
		} )
	);
	await user.type( composer, 'Neither{Enter}' );
	await waitFor( () =>
		expect( connector.sendSiteConversationMessage.mock.lastCall?.[ 4 ] ).toMatchObject( {
			text: 'Neither',
			answer: { messageId: 'q' },
		} )
	);
} );

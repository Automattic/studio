import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { runConversationAction } from '@studio/providers/wpcom/browser';
import { beforeEach, expect, it, vi } from 'vitest';
import { createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SiteMembers } from '@studio/providers';

beforeEach( () => localStorage.clear() );

const server = {
	id: 'deploy@acme.test:/srv/www',
	name: 'Acme',
	url: 'https://acme.test',
	contentDir: '/srv/www/wp-content',
	agents: [ { id: 'helper', name: 'Helper' } ],
};

async function openMembers(
	canUpdate: boolean,
	settings?: Pick<
		Extract< SiteMembers[ 'members' ][ number ], { type: 'bot' } >,
		'policy' | 'overrides' | 'canChat' | 'policySource'
	>,
	context?: { channelId: string; isMain: boolean }
) {
	const connector = createFakeConnector(
		{ preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
			listSiteConversations: async () => [],
			getSiteConversation: async () => ( { id: 'c1', messages: [], ...context } ),
		}
	);
	const site: SiteMembers = {
		canUpdate,
		members: [
			{ type: 'person', id: '5', name: 'Dana', avatar: 'https://acme.test/dana.png' },
			{
				type: 'bot',
				id: 'helper',
				name: 'Helper',
				policy: { respond: 'mention', who: [ 'owner' ], other: 'context' },
				overrides: { other: 'context', who: [ 'owner' ] },
				...settings,
			},
			{ type: 'bot', id: 'baker', name: 'Baker', policy: { respond: 'always' }, overrides: {} },
		],
	};
	const failures: Error[] = [];
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' ) return null;
		if ( action === 'readChannelConversation' ) return { id: 'c1', messages: [], ...context };
		if ( action === 'members' ) return structuredClone( site );
		if ( action === 'approvals' ) return [];
		const failure = failures.shift();
		if ( failure ) throw failure;
		return { success: true };
	} );
	const { user } = renderApp( {
		connector,
		path: `/sites/ssh:${ encodeURIComponent( server.id ) }/conversations/c1`,
	} );
	await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	await dialog.findByText( 'Dana' );
	return { user, connector, dialog, failures };
}

async function openOrganizationMembers( page: ( offset: number, limit: number ) => object ) {
	const fetch = globalThis.fetch;
	const bridge = vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( url, options ) => {
		const request = new URL( String( url ), window.location.href );
		if (
			request.searchParams.get( 'path' ) !== '/wp-abilities/v1/abilities/agents/list-members/run/'
		) {
			return fetch( url, options );
		}
		const { input } = JSON.parse( request.searchParams.get( 'query' )! );
		expect( input.scope ).toEqual( { type: 'site' } );
		return Response.json( { body: page( input.offset, input.limit ) } );
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, sites: [ makeSite( { id: 'one' } ) ], preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				( provider === 'wpcom' ? [ { ...server, id: 41, syncSupport: 'syncable' } ] : [] ) as never,
			runSitesAction: async ( _provider, action, input = {} ) => {
				if ( action === 'getOrganization' ) return { name: 'Acme', sites: [] };
				if ( action === 'organizationMembers' ) {
					return runConversationAction(
						{ token: 'fake', blogId: Number( input.site ) },
						action,
						input
					);
				}
				return [];
			},
		}
	);
	const { user } = renderApp( { connector, path: '/sites/one' } );
	try {
		await user.click(
			await screen.findByRole( 'button', {
				name: `Organization: ${ TEST_USER.displayName }`,
				expanded: false,
			} )
		);
		await user.click( await screen.findByRole( 'menuitem', { name: 'Acme' } ) );
		await user.click(
			screen.getByRole( 'button', { name: 'Organization: Acme', expanded: false } )
		);
		await user.click( await screen.findByRole( 'menuitem', { name: 'Members' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
		await waitFor( () => expect( dialog.queryByRole( 'status' ) ).not.toBeInTheDocument() );
		return { dialog, user };
	} finally {
		bridge.mockRestore();
	}
}

it( 'lists members from every page of the live organization and filters the plain rows', async () => {
	const people = Array.from( { length: 100 }, ( _, id ) => ( {
		member: `user:${ id }`,
		name: `Person ${ id }`,
	} ) );
	const roster = [
		...people,
		{ member: 'agent:helper', name: 'Helper', avatar_url: 'https://acme.test/helper.png' },
	];
	const { dialog, user } = await openOrganizationMembers( ( offset, limit ) => ( {
		data: {
			members: roster.slice( offset, offset + limit ),
			has_more: offset + limit < roster.length,
		},
	} ) );
	expect( dialog.getAllByRole( 'listitem' ) ).toHaveLength( 101 );
	expect( dialog.getByText( 'Helper' ).querySelector( 'img' ) ).toHaveAttribute(
		'src',
		'https://acme.test/helper.png'
	);
	expect( dialog.queryByRole( 'button', { name: /^Helper|^Save$/ } ) ).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'tab', { name: 'People' } ) );
	expect( dialog.getAllByRole( 'listitem' ) ).toHaveLength( 100 );
	await user.click( dialog.getByRole( 'tab', { name: 'Bots' } ) );
	expect( dialog.getByRole( 'listitem' ) ).toHaveTextContent( 'HelperBot' );
	await user.click( dialog.getByRole( 'tab', { name: 'All' } ) );
	expect( dialog.getAllByRole( 'listitem' ) ).toHaveLength( 101 );
} );

it.each( [
	[
		{ code: 'rest_invalid_param' },
		'Update the site’s Agents API to see the organization’s members.',
	],
	[
		{ error: 'ability_invalid_permissions' },
		'Only members of the site’s team can see this list.',
	],
] )( 'explains why the site refused the organization roster (%j)', async ( response, message ) => {
	const { dialog } = await openOrganizationMembers( () => response );
	expect( dialog.getByRole( 'alert' ) ).toHaveTextContent( message );
} );

it( 'changes when a bot answers, keeps its other settings, and leaves other bots alone', async () => {
	const { user, connector, dialog, failures } = await openMembers( true );
	expect( dialog.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'combobox' ) ).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	await user.click( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) );
	await user.click( await screen.findByRole( 'option', { name: 'When it fits a rule' } ) );
	expect( dialog.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
	await user.type( dialog.getByLabelText( /^What should Helper answer/ ), 'Venue questions' );

	failures.push( new Error( 'The site didn’t complete the request.' ) );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent( 'Couldn’t save changes' );
	expect( dialog.getByLabelText( /^What should Helper answer/ ) ).toHaveValue( 'Venue questions' );

	connector.runSitesAction.mockClear();
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await expect.poll( () => screen.queryByRole( 'dialog' ) ).toBeNull();
	const updates = connector.runSitesAction.mock.calls.filter(
		( [ , action ] ) => action === 'updateMember'
	);
	expect( updates ).toHaveLength( 1 );
	const input = updates[ 0 ][ 2 ]!;
	expect( input ).toMatchObject( { site: server.id, conversation: 'c1', bot: 'helper' } );
	expect( JSON.parse( input.policy ) ).toEqual( {
		other: 'context',
		who: [ 'owner' ],
		respond: 'always',
		criteria: 'Venue questions',
		start: 'message',
		continue: 'judge',
	} );
} );

it( 'lists everyone together, labels bots, and filters them without losing changes', async () => {
	const { user, dialog } = await openMembers( true );
	const names = () =>
		dialog
			.getAllByRole( 'listitem' )
			.map( ( item ) => /Baker|Dana|Helper/.exec( item.textContent )![ 0 ] );
	expect( names() ).toEqual( [ 'Baker', 'Dana', 'Helper' ] );
	expect( dialog.getAllByText( 'Bot' ) ).toHaveLength( 2 );
	await user.click( dialog.getByRole( 'button', { name: /^Baker/ } ) );
	await choose( user, dialog, 'When Baker answers', 'When it fits a rule' );
	await user.type( dialog.getByRole( 'textbox', { name: 'What should Baker answer?' } ), 'Bread' );
	await user.click( dialog.getByRole( 'tab', { name: 'People' } ) );
	expect( names() ).toEqual( [ 'Dana' ] );
	expect( dialog.getByRole( 'button', { name: 'Save' } ) ).toBeEnabled();
	await user.click( dialog.getByRole( 'tab', { name: 'Bots' } ) );
	expect( names() ).toEqual( [ 'Baker', 'Helper' ] );
	expect( dialog.getByLabelText( /^What should Baker answer/ ) ).toHaveValue( 'Bread' );
} );

it( 'only shows the settings to someone who can’t change them', async () => {
	const { user, dialog } = await openMembers( false );
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	expect( dialog.getByText( 'When mentioned' ) ).toBeVisible();
	await user.click( dialog.getByRole( 'button', { name: 'Advanced' } ) );
	expect( dialog.getByText( 'Chat owner' ) ).toBeVisible();
	expect( dialog.getByText( 'Read them for context' ) ).toBeVisible();
	expect( dialog.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'combobox' ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
} );

it( 'shows a quiet access line only under a bot the reader can’t chat with', async () => {
	const { dialog } = await openMembers( false, { policy: {}, overrides: {}, canChat: false } );
	const line = dialog.getByText( "You can't talk to this bot yet. Ask a site admin for access." );
	expect( line ).toBeVisible();
	expect( line.closest( 'li' ) ).toHaveTextContent( 'Helper' );
} );

it( 'shows a person’s initial when their avatar can’t load', async () => {
	const { dialog } = await openMembers( true );
	const person = dialog.getByText( 'Dana' );
	fireEvent.error( person.querySelector( 'img[src="https://acme.test/dana.png"]' )! );
	expect( person.querySelector( '[data-initial="D"]' ) ).toBeInTheDocument();
} );

it( 'asks before discarding what someone wrote', async () => {
	const { user, dialog } = await openMembers( true );
	await user.click( dialog.getByRole( 'button', { name: /^Baker/ } ) );
	await choose( user, dialog, 'When Baker answers', 'When it fits a rule' );
	await user.type( dialog.getByRole( 'textbox', { name: 'What should Baker answer?' } ), 'Bread' );
	await user.keyboard( '{Escape}' );
	const confirm = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( confirm.getByRole( 'button', { name: 'Cancel' } ) );
	await waitFor( () => expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument() );
	expect( dialog.getByLabelText( /^What should Baker answer/ ) ).toHaveValue( 'Bread' );

	await user.click( dialog.getByRole( 'button', { name: 'Cancel' } ) );
	await user.click( await screen.findByRole( 'button', { name: 'Discard' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
} );

it( 'reports a failed save after the dialog is closed', async () => {
	const { user, connector, dialog } = await openMembers( true );
	await user.click( dialog.getByRole( 'button', { name: /^Baker/ } ) );
	await choose( user, dialog, 'When Baker answers', 'When it fits a rule' );
	await user.type( dialog.getByRole( 'textbox', { name: 'What should Baker answer?' } ), 'Bread' );
	let failSave!: ( error: Error ) => void;
	connector.runSitesAction.mockReturnValueOnce(
		new Promise( ( _resolve, reject ) => ( failSave = reject ) )
	);
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	failSave( new Error( 'The site didn’t complete the request.' ) );
	expect( await screen.findByText( 'Couldn’t save changes' ) ).toBeVisible();
} );

async function choose(
	user: Awaited< ReturnType< typeof openMembers > >[ 'user' ],
	dialog: ReturnType< typeof within >,
	name: string,
	option: string
) {
	await user.click( dialog.getByRole( 'combobox', { name } ) );
	await user.click( await screen.findByRole( 'option', { name: option } ) );
}

it.each( [
	[ {}, 'When mentioned' ],
	[ { respond: 'always' }, 'Every message' ],
	[ { respond: 'always', criteria: 'Events' }, 'When it fits a rule' ],
	[ { respond: 'never' }, 'Never' ],
	[ { respond: 'always', start: 'command' }, 'Custom' ],
	[ { respond: 'always', continue: 'future' }, 'Custom' ],
	[ { respond: 'always', continue: 'judge' }, 'Custom' ],
] )( 'shows an effective setup without changing it: %j', async ( policy, label ) => {
	const { user, dialog } = await openMembers( true, { policy, overrides: {} } );
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	expect( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) ).toHaveTextContent(
		label
	);
	const hasRule = label === 'When it fits a rule';
	expect( dialog.queryByRole( 'textbox' ) !== null ).toBe( hasRule );
	expect( dialog.getByRole( 'button', { name: 'Advanced', expanded: false } ) ).toBeVisible();
	expect(
		dialog.queryByRole( 'combobox', { name: 'First message in the chat' } )
	).not.toBeInTheDocument();
	expect( dialog.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
	if ( ! hasRule ) return;
	// Trying another setup doesn't lose the saved rule.
	for ( const name of [ 'When mentioned', label ] ) {
		await user.click( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) );
		await user.click( await screen.findByRole( 'option', { name } ) );
	}
	expect( dialog.getByRole( 'textbox' ) ).toHaveValue( 'Events' );
} );

it( 'offers to answer replies too where every message still needs a mention', async () => {
	const { user, dialog, connector } = await openMembers(
		true,
		{
			policy: { respond: 'mention', start: 'mention', continue: 'eligible' },
			overrides: {},
			policySource: { respond: 'builtin', start: 'builtin', continue: 'builtin' },
		},
		{ channelId: '42', isMain: true }
	);
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	const answers = dialog.getByRole( 'combobox', { name: 'When Helper answers' } );
	expect( answers ).toHaveTextContent( 'Same as everywhere' );
	expect( dialog.getByText( 'Everywhere: When mentioned' ) ).toBeVisible();
	await choose( user, dialog, 'When Helper answers', 'When mentioned' );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => {
		const [ , , input ] = connector.runSitesAction.mock.calls.find(
			( [ , action ] ) => action === 'updateMember'
		)!;
		expect( JSON.parse( String( ( input as { policy: string } ).policy ) ) ).toMatchObject( {
			respond: 'mention',
			continue: 'addressed',
		} );
	} );
} );

it( 'replaces a Custom channel policy and can restore inheritance', async () => {
	const { user, dialog, connector } = await openMembers(
		true,
		{
			policy: { respond: 'always', start: 'command' },
			overrides: { respond: 'always', start: 'command' },
			policySource: { respond: 'channel', start: 'channel' },
		},
		{ channelId: '42', isMain: true }
	);
	const openBot = () => user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	await openBot();
	expect( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) ).toHaveTextContent(
		'Custom'
	);
	await choose( user, dialog, 'When Helper answers', 'When mentioned' );
	expect( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) ).toHaveTextContent(
		'When mentioned'
	);
	await choose( user, dialog, 'When Helper answers', 'Same as everywhere' );
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect(
			connector.runSitesAction.mock.calls.find(
				( [ , action ] ) => action === 'updateMember'
			)?.[ 2 ]
		).toMatchObject( { bot: 'helper', channel: '42', policy: 'null' } )
	);
} );

it( 'edits the audience with the keyboard and keeps other settings and people outside the chat', async () => {
	const policy = { respond: 'future', who: [ 'user:99' ], other: 'future', future: { on: true } };
	const { user, dialog, connector } = await openMembers( true, {
		policy: { ...policy, agents: 'message' },
		overrides: policy,
	} );
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Advanced' } ) );
	expect(
		dialog.getByRole( 'combobox', { name: 'Messages it doesn’t answer' } )
	).toHaveTextContent( 'Custom' );
	const picker = dialog.getByRole( 'button', { name: /^Who it answers/ } );
	picker.focus();
	await user.keyboard( '{Enter}' );
	for ( const name of [ 'Chat owner', 'Editors', 'Dana', 'Baker' ] ) {
		const checkbox = dialog.getByRole( 'checkbox', { name } );
		checkbox.focus();
		await user.keyboard( ' ' );
		expect( checkbox ).toBeChecked();
	}
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const updated = connector.runSitesAction.mock.calls.find(
		( [ , action ] ) => action === 'updateMember'
	)![ 2 ]!;
	expect( JSON.parse( updated.policy ) ).toEqual( {
		...policy,
		who: [ 'user:99', 'owner', 'role:editor', 'user:5', 'agent:baker' ],
	} );
} );

it( 'changes how the bot handles first, later, and unanswered messages independently', async () => {
	const { user, dialog, connector } = await openMembers( true );
	await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Advanced' } ) );
	for ( const [ label, initial, next ] of [
		[ 'First message in the chat', 'Answer a mention or command', 'Answer commands only' ],
		[ 'Later messages in the chat', 'Answer any of them', 'Answer whoever started the chat' ],
		[ 'When it would skip a later message', 'Answer a mention or command', 'Skip it' ],
		[ 'Messages it doesn’t answer', 'Read them for context', 'Ignore them' ],
	] ) {
		expect( dialog.getByRole( 'combobox', { name: label } ) ).toHaveTextContent( initial );
		await choose( user, dialog, label, next );
	}
	expect( dialog.getByRole( 'combobox', { name: 'When Helper answers' } ) ).toHaveTextContent(
		'Custom'
	);
	await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const updated = connector.runSitesAction.mock.calls.find(
		( [ , action ] ) => action === 'updateMember'
	)![ 2 ]!;
	expect( JSON.parse( updated.policy ) ).toEqual( {
		who: [ 'owner' ],
		start: 'command',
		continue: 'starter',
		join: 'never',
		other: 'ignore',
	} );
} );

it.each( [ true, false ] )(
	'uses the right place to read and clear overrides (main chat: %s)',
	async ( isMain ) => {
		const { user, dialog, connector } = await openMembers( true, undefined, {
			channelId: '42',
			isMain,
		} );
		await user.click( dialog.getByRole( 'button', { name: /^Helper/ } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Use default' } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		const calls = connector.runSitesAction.mock.calls;
		expect(
			calls.filter( ( [ , action ] ) => action === 'members' ).map( ( [ , , input ] ) => input )
		).toContainEqual( {
			site: server.id,
			conversation: 'c1',
			...( isMain && { channel: '42' } ),
		} );
		expect( calls.find( ( [ , action ] ) => action === 'updateMember' )?.[ 2 ] ).toEqual( {
			site: server.id,
			conversation: 'c1',
			...( isMain && { channel: '42' } ),
			bot: 'helper',
			policy: 'null',
		} );
	}
);

async function openManagedMembers(
	isMain: boolean,
	refused: string[] = [],
	canChat?: boolean,
	viewer?: string
) {
	const grants = vi.fn( async ( agent: string, _userId: string ) => {
		if ( refused.includes( agent ) )
			throw new Error( 'Your WordPress account can’t do this on the site.' );
		return { success: true };
	} );
	const lists: Record< string, SiteMembers[ 'members' ] > = {
		channel: [
			{ type: 'person', id: '5', name: 'Dana', inherited: false },
			{
				type: 'bot',
				id: 'baker',
				name: 'Baker',
				policy: {},
				overrides: {},
				inherited: false,
				canChat,
			},
		],
		thread: [
			{ type: 'person', id: '6', name: 'Robin', inherited: false },
			{ type: 'bot', id: 'helper', name: 'Helper', policy: {}, overrides: {}, inherited: false },
		],
	};
	const roster: SiteMembers[ 'members' ] = [
		...lists.channel,
		...lists.thread,
		{ type: 'person', id: '7', name: 'Sam' },
		{ type: 'bot', id: 'critic', name: 'Critic', policy: {}, overrides: {} },
	];
	const conversation = {
		id: 'c1',
		messages: [],
		channelId: '42',
		isMain,
		agentId: 'helper',
		viewer,
	};
	const connector = createFakeConnector(
		{ preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
			listSiteConversations: async () => [],
			getSiteConversation: async () => conversation,
		}
	);
	connector.runSitesAction.mockImplementation( async ( _provider, action, input = {} ) => {
		if ( action === 'listChannels' ) return null;
		if ( action === 'readChannelConversation' ) return conversation;
		if ( action === 'approvals' ) return [];
		if ( action === 'organizationMembers' ) return { members: roster, canUpdate: false };
		const scope = input.channel ? 'channel' : 'thread';
		if ( action === 'members' ) {
			if ( ! lists.thread.some( ( { id } ) => id === '6' ) && refused.includes( 'read' ) ) {
				throw new Error( 'The site refused.' );
			}
			const inherited = scope === 'thread' ? lists.channel : [];
			const local = lists[ scope ];
			return {
				canUpdate: true,
				members: [
					...local,
					...inherited
						.filter( ( { id } ) => ! local.some( ( member ) => member.id === id ) )
						.map( ( member ) => ( { ...member, inherited: true } ) ),
				],
			};
		}
		if ( action === 'grantAgentAccess' ) return grants( input.agent, input.user_id );
		if ( refused.includes( input.member ) ) throw new Error( 'The site refused.' );
		const id = input.member.split( ':' )[ 1 ];
		lists[ scope ] = lists[ scope ].filter( ( member ) => member.id !== id );
		if ( action === 'addMember' ) {
			const added = roster.find( ( member ) => member.id === id )!;
			lists[ scope ].push( { ...added, inherited: false } );
		}
		return { success: true };
	} );
	const { user } = renderApp( {
		connector,
		path: `/sites/ssh:${ encodeURIComponent( server.id ) }/conversations/c1`,
	} );
	await user.click( await screen.findByRole( 'button', { name: 'Members' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
	await dialog.findByText( 'Dana' );
	const changes = () =>
		connector.runSitesAction.mock.calls
			.filter( ( [ , action ] ) => /^(add|remove|update)Member$/.test( action ) )
			.map( ( [ , action, input ] ) => [ action, input!.channel, input!.member ] );
	return { user, dialog, changes, refused, grants };
}

it.each( [ true, false ] )(
	'adds people and bots who aren’t there yet, and retries only those refused (main chat: %s)',
	async ( isMain ) => {
		const { user, dialog, changes, refused } = await openManagedMembers( isMain, [
			'agent:critic',
		] );
		const channel = isMain ? '42' : undefined;
		await user.click( dialog.getByRole( 'button', { name: 'Add members' } ) );
		await dialog.findByRole( 'checkbox', { name: /Sam/ } );
		expect( dialog.queryByRole( 'checkbox', { name: /Dana|Baker/ } ) ).not.toBeInTheDocument();
		expect( dialog.queryAllByRole( 'checkbox', { name: /Robin|Helper/ } ) ).toHaveLength(
			isMain ? 2 : 0
		);
		expect( dialog.getByRole( 'button', { name: 'Add' } ) ).toBeDisabled();
		await user.click( dialog.getByRole( 'checkbox', { name: /Critic/ } ) );
		await user.type( dialog.getByRole( 'searchbox' ), 'sam' );
		expect( dialog.getAllByRole( 'checkbox' ) ).toHaveLength( 1 );
		await user.click( dialog.getByRole( 'checkbox', { name: /Sam/ } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Add' } ) );
		expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent( 'Couldn’t add Critic' );
		refused.length = 0;
		await user.click( dialog.getByRole( 'button', { name: 'Add' } ) );
		expect( await dialog.findByRole( 'button', { name: 'Add members' } ) ).toBeVisible();
		expect( dialog.getByText( 'Sam' ) ).toBeVisible();
		expect( changes() ).toEqual( [
			[ 'addMember', channel, 'agent:critic' ],
			[ 'addMember', channel, 'user:7' ],
			[ 'addMember', channel, 'agent:critic' ],
		] );
	}
);

it.each( [ false, true ] )(
	'adds a person and tries each bot grant (refused: %s)',
	async ( refuseGrant ) => {
		const { user, dialog, changes, grants } = await openManagedMembers(
			false,
			refuseGrant ? [ 'baker' ] : [],
			true
		);
		await user.click( dialog.getByRole( 'button', { name: 'Add members' } ) );
		const access = { name: 'Let them talk to the bots here' };
		await user.click( await dialog.findByRole( 'checkbox', { name: /Critic/ } ) );
		expect( dialog.queryByRole( 'checkbox', access ) ).not.toBeInTheDocument();
		await user.click( dialog.getByRole( 'checkbox', { name: /Critic/ } ) );
		await user.click( dialog.getByRole( 'checkbox', { name: 'Sam' } ) );
		const checkbox = dialog.getByRole( 'checkbox', access );
		expect( checkbox ).not.toBeChecked();
		expect( checkbox ).toHaveAccessibleDescription( 'Access on this site: Helper, Baker' );
		await user.click( checkbox );
		await user.click( dialog.getByRole( 'button', { name: 'Add' } ) );
		if ( refuseGrant ) {
			expect( await dialog.findByText( 'Sam still can’t talk to: Baker.' ) ).toBeVisible();
			await user.click( dialog.getByRole( 'button', { name: 'Done' } ) );
		}
		expect( await dialog.findByText( 'Sam' ) ).toBeVisible();
		expect( changes() ).toEqual( [ [ 'addMember', undefined, 'user:7' ] ] );
		expect( grants.mock.calls ).toEqual( [
			[ 'helper', '7' ],
			[ 'baker', '7' ],
		] );
	}
);

it( 'does not offer bot access on an older site without can_chat', async () => {
	const { user, dialog, grants } = await openManagedMembers( true );
	expect( dialog.queryByText( /You can.t talk to this bot yet/ ) ).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'button', { name: 'Add members' } ) );
	await user.click( await dialog.findByRole( 'checkbox', { name: 'Sam' } ) );
	expect(
		dialog.queryByRole( 'checkbox', { name: 'Let them talk to the bots here' } )
	).not.toBeInTheDocument();
	await user.click( dialog.getByRole( 'button', { name: 'Add' } ) );
	expect( await dialog.findByText( 'Sam' ) ).toBeVisible();
	expect( grants ).not.toHaveBeenCalled();
} );

it( 'removes someone added to a thread, but not its channel’s members or the bot it started with', async () => {
	const { user, dialog, changes } = await openManagedMembers( false );
	await user.click( await dialog.findByRole( 'button', { name: 'Robin' } ) );
	expect( dialog.queryByRole( 'button', { name: 'Dana' } ) ).not.toBeInTheDocument();
	for ( const name of [ /^Baker/, /^Helper/ ] ) {
		await user.click( dialog.getByRole( 'button', { name } ) );
		expect(
			dialog.queryByRole( 'button', { name: 'Remove from thread' } )
		).not.toBeInTheDocument();
	}
	await user.click( dialog.getByRole( 'button', { name: 'Robin' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Remove from thread' } ) );
	const confirm = within( await screen.findByRole( 'alertdialog', { name: 'Remove Robin?' } ) );
	await user.click( confirm.getByRole( 'button', { name: 'Remove' } ) );
	await waitFor( () => expect( dialog.queryByText( 'Robin' ) ).not.toBeInTheDocument() );
	expect( changes() ).toEqual( [ [ 'removeMember', undefined, 'user:6' ] ] );
} );

it.each( [ true, false ] )(
	'leaves a thread that can’t be read after a removal only when it was their own (%s)',
	async ( own ) => {
		const { user, dialog } = await openManagedMembers(
			false,
			[ 'read' ],
			false,
			own ? 'user:6' : 'user:5'
		);
		await user.click( await dialog.findByRole( 'button', { name: 'Robin' } ) );
		await user.click( dialog.getByRole( 'button', { name: 'Remove from thread' } ) );
		const confirm = within( await screen.findByRole( 'alertdialog', { name: 'Remove Robin?' } ) );
		await user.click( confirm.getByRole( 'button', { name: 'Remove' } ) );
		await waitFor( () => expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument() );
		const composer = { name: 'Message this thread' };
		if ( ! own ) {
			expect( screen.getByRole( 'dialog', { name: 'Members' } ) ).toBeVisible();
			expect( screen.getByRole( 'combobox', { ...composer, hidden: true } ) ).toBeInTheDocument();
			return;
		}
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await waitFor( () =>
			expect( screen.queryByRole( 'combobox', composer ) ).not.toBeInTheDocument()
		);
	}
);

it( 'says who couldn’t be added after the dialog was closed', async () => {
	const { user, dialog, grants } = await openManagedMembers( true, [ 'agent:critic' ], true );
	let refuse = () => {};
	grants.mockReturnValueOnce(
		new Promise( ( _resolve, reject ) => ( refuse = () => reject( new Error( 'No.' ) ) ) )
	);
	await user.click( dialog.getByRole( 'button', { name: 'Add members' } ) );
	await user.click( await dialog.findByRole( 'checkbox', { name: /Critic/ } ) );
	await user.click( dialog.getByRole( 'checkbox', { name: 'Sam' } ) );
	await user.click( dialog.getByRole( 'checkbox', { name: 'Let them talk to the bots here' } ) );
	await user.click( dialog.getByRole( 'button', { name: 'Add' } ) );
	await waitFor( () => expect( grants ).toHaveBeenCalled() );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	refuse();
	expect( await screen.findByText( 'Couldn’t add Critic' ) ).toBeVisible();
	expect( await screen.findByText( /^Sam still can’t talk to: / ) ).toBeVisible();
} );

it( 'doesn’t offer to add anyone to a private chat', async () => {
	const { dialog } = await openMembers( true );
	expect( dialog.queryByRole( 'button', { name: 'Add members' } ) ).not.toBeInTheDocument();
} );

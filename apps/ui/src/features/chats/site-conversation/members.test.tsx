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

async function openMembers( canUpdate: boolean ) {
	const connector = createFakeConnector(
		{ preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
			listSiteConversations: async () => [],
			getSiteConversation: async () => ( { id: 'c1', messages: [] } ),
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
				policy: { respond: 'mention', who: 'everyone', other: 'context' },
				overrides: { other: 'context' },
			},
			{ type: 'bot', id: 'baker', name: 'Baker', policy: { respond: 'always' }, overrides: {} },
		],
	};
	const failures: Error[] = [];
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' ) return null;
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
	await user.click( await screen.findByRole( 'option', { name: 'Answers everything' } ) );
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
		respond: 'always',
		criteria: 'Venue questions',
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
	await user.type( dialog.getByLabelText( /^What should Baker answer/ ), 'Bread' );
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
	expect( dialog.getByText( 'Answers when mentioned' ) ).toBeVisible();
	expect( dialog.queryByRole( 'combobox' ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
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
	await user.type( dialog.getByLabelText( /^What should Baker answer/ ), 'Bread' );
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
	await user.type( dialog.getByLabelText( /^What should Baker answer/ ), 'Bread' );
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

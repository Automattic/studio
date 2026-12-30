import { act, fireEvent, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { deferred } from '@/test/deferred';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

function setup( path = '/workspace/knowledge' ) {
	const details = {
		content: 'Notes',
		changed: 'original',
		modified: '2026-11-20 12:00:00',
		changedBy: 'Copy editor',
	};
	const connector = createFakeConnector( {
		preferences: { multiplayer: true },
		knowledgePages: [
			{ ...details, id: 1, parent: 0, title: 'Clients' },
			{ ...details, id: 2, parent: 1, title: 'Acme' },
			{ ...details, id: 3, parent: 2, title: 'Pricing', content: '**Annual plans**' },
			{ ...details, id: 4, parent: 0, title: 'Style' },
		],
	} );
	return renderApp( { connector, path } );
}

it( 'opens Knowledge from the sidebar, searches through nested pages, and follows workspace history', async () => {
	const { user, history } = setup( '/workspace/sites' );
	await screen.findByRole( 'heading', { name: 'Sites' } );
	const entry = await screen.findByRole( 'button', { name: 'Knowledge' } );
	entry.focus();
	expect( entry ).toHaveFocus();
	await user.keyboard( '{Enter}' );
	const knowledge = within( await screen.findByRole( 'region', { name: 'Knowledge' } ) );
	expect(
		screen
			.getAllByRole( 'button', { name: 'Knowledge', hidden: true } )
			.some( ( button ) => button.getAttribute( 'aria-current' ) === 'page' )
	).toBe( true );
	const expand = await knowledge.findByRole( 'button', { name: 'Expand Clients' } );
	expect( knowledge.queryByRole( 'button', { name: 'Acme' } ) ).not.toBeInTheDocument();
	expand.focus();
	await user.keyboard( '{Enter}' );
	expect( knowledge.getByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	const search = knowledge.getByRole( 'searchbox', { name: 'Search pages' } );
	await user.type( search, 'pricing' );
	expect( knowledge.getByRole( 'button', { name: 'Clients' } ) ).toBeVisible();
	expect( knowledge.getByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	expect( knowledge.queryByRole( 'button', { name: 'Style' } ) ).not.toBeInTheDocument();
	await user.click( knowledge.getByRole( 'button', { name: 'Pricing' } ) );
	expect( await knowledge.findByRole( 'heading', { name: 'Pricing' } ) ).toBeVisible();
	expect( knowledge.getByText( 'Clients › Acme' ) ).toBeVisible();
	expect( knowledge.getByText( 'Annual plans' ).tagName ).toBe( 'STRONG' );
	expect( history.location.href ).toBe( '/workspace/knowledge?page=3' );
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( knowledge.queryByRole( 'heading', { name: 'Pricing' } ) ).not.toBeInTheDocument();
	await user.click( screen.getByRole( 'button', { name: 'Forward' } ) );
	expect( await knowledge.findByRole( 'heading', { name: 'Pricing' } ) ).toBeVisible();
} );

it( 'keeps unsaved edits when page navigation is canceled, and saves a new title and text', async () => {
	const { user, connector } = setup( '/workspace/knowledge?page=3' );
	await user.click( await screen.findByRole( 'button', { name: 'Edit' } ) );
	const text = screen.getByRole( 'textbox', { name: 'Text (Markdown)' } );
	await user.clear( text );
	await user.type( text, 'Draft notes' );
	await user.click( screen.getByRole( 'button', { name: 'Style' } ) );
	let discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Cancel' } ) );
	expect( text ).toHaveValue( 'Draft notes' );
	const title = screen.getByRole( 'textbox', { name: 'Title' } );
	await user.clear( title );
	await user.type( title, 'Rates' );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Rates' } ) ).toBeVisible();
	expect( screen.getByText( /Last changed .* by you/ ) ).toBeVisible();
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 3 )?.content ).toBe(
		'Draft notes'
	);
	await user.click( screen.getByRole( 'button', { name: 'Edit' } ) );
	await user.type( screen.getByRole( 'textbox', { name: 'Title' } ), ' new' );
	await user.click( screen.getByRole( 'button', { name: 'Style' } ) );
	discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Discard changes' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Style' } ) ).toBeVisible();
} );

it( 'confirms deleting a branch and can keep its pages by moving them up', async () => {
	const { user, connector, history } = setup();
	await user.click( await screen.findByRole( 'button', { name: 'Actions for Clients' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
	const dialog = within( await screen.findByRole( 'alertdialog', { name: 'Delete Clients?' } ) );
	expect( dialog.getByText( /There are 2 pages inside/ ) ).toBeVisible();
	expect( dialog.getByRole( 'button', { name: 'Delete all' } ) ).toBeEnabled();
	await user.click( dialog.getByRole( 'button', { name: 'Keep pages inside' } ) );
	expect( await screen.findByRole( 'button', { name: 'Acme' } ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Clients' } ) ).not.toBeInTheDocument();
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 2 )?.parent ).toBe( 0 );
	expect( connector.state.knowledgePages.find( ( page ) => page.id === 3 )?.parent ).toBe( 2 );
	act( () => history.push( '/workspace/knowledge?page=2' ) );
	expect( await screen.findByRole( 'heading', { name: 'Acme' } ) ).toBeVisible();
	expect( screen.getByText( 'Top level' ) ).toBeVisible();
} );

const liveSites = [
	{ id: 41, name: 'North site', url: 'https://north.example', syncSupport: 'syncable' as const },
	{ id: 42, name: 'East site', url: 'https://east.example', syncSupport: 'syncable' as const },
].map( ( site ) => ( {
	...site,
	localSiteId: '',
	isStaging: false,
	isPressable: false,
	lastPullTimestamp: null,
	lastPushTimestamp: null,
	agents: [ { id: 'helper', name: 'Helper' } ],
} ) );

const remotePage = {
	id: 3,
	parent: 0,
	title: 'Rates',
	content: '**Annual plans**',
	modified: '2026-07-20T16:00:00Z',
	changedBy: 'Copy editor',
};

function liveConnector(
	runSitesAction?: NonNullable< Parameters< typeof createFakeConnector >[ 1 ] >[ 'runSitesAction' ]
) {
	return createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'wpcom' ? liveSites : [] ),
			runSitesAction,
		}
	);
}

it( 'opens a live site from its menu and keeps pages and branches separate across site history', async () => {
	const east = deferred< ( typeof remotePage )[] >();
	const connector = liveConnector( async ( _provider, action, input ) => {
		if ( action === 'knowledgePages' ) {
			return input?.site === '41'
				? [
						{ id: 1, parent: 0, title: 'Clients' },
						{ ...remotePage, parent: 1 },
				  ]
				: east.promise;
		}
		if ( action === 'knowledgePage' )
			return input?.site === '41'
				? remotePage
				: { ...remotePage, title: 'East rates', content: 'East only', changedBy: null };
		return null;
	} );
	const { user, history, unmount } = renderApp( { connector, path: '/workspace/sites' } );
	await user.click( await screen.findByRole( 'button', { name: 'Actions for North site' } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'Knowledge' } ) );
	const knowledge = within( await screen.findByRole( 'region', { name: 'Knowledge' } ) );
	expect(
		await knowledge.findByRole( 'heading', { name: 'Knowledge: North site' } )
	).toBeVisible();
	await user.click( await knowledge.findByRole( 'button', { name: 'Expand Clients' } ) );
	await user.click( knowledge.getByRole( 'button', { name: 'Rates' } ) );
	expect( await knowledge.findByText( 'Annual plans' ) ).toBeVisible();
	const changed = `Last changed ${ new Date( remotePage.modified ).toLocaleString() }`;
	expect( knowledge.getByText( `${ changed } by Copy editor` ) ).toBeVisible();
	expect(
		knowledge.queryByRole( 'button', { name: /^(Add page|Edit|Actions for)/ } )
	).not.toBeInTheDocument();
	await user.click( screen.getByRole( 'button', { name: 'Show sidebar' } ) );
	fireEvent.contextMenu(
		await within( screen.getByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', {
			name: 'East site',
		} )
	);
	await user.click( await screen.findByRole( 'menuitem', { name: 'Knowledge' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Knowledge: East site' } ) ).toBeVisible();
	expect( screen.getByText( 'Loading pages…' ) ).toBeVisible();
	expect( screen.queryByText( 'Annual plans' ) ).not.toBeInTheDocument();
	expect( new URLSearchParams( history.location.search ).get( 'page' ) ).toBeNull();
	await act( async () =>
		east.resolve( [
			{ ...remotePage, id: 1, title: 'East clients' },
			{ ...remotePage, parent: 1, title: 'East rates' },
		] )
	);
	await user.click( await screen.findByRole( 'button', { name: 'Expand East clients' } ) );
	await user.click( screen.getByRole( 'button', { name: 'East rates' } ) );
	expect( await screen.findByText( 'East only' ) ).toBeVisible();
	expect( screen.getByText( changed ) ).toBeVisible();
	expect( connector.requestKnowledge ).not.toHaveBeenCalled();
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( await screen.findByText( 'Annual plans' ) ).toBeVisible();
	await user.click( screen.getByRole( 'button', { name: 'Forward' } ) );
	await user.click( screen.getByRole( 'button', { name: 'Forward' } ) );
	expect( await screen.findByText( 'East only' ) ).toBeVisible();
	unmount();
	renderApp( { connector } );
	expect( await screen.findByRole( 'heading', { name: 'Knowledge: East site' } ) ).toBeVisible();
	expect( await screen.findByText( 'East only' ) ).toBeVisible();
} );

it( 'opens the selected organization’s home from the sidebar without probing for pages first', async () => {
	const connector = liveConnector( async ( _provider, action, input ) => {
		if ( action === 'getOrganization' && input?.site === '41' )
			return { name: 'North team', sites: [ 'https://east.example' ] };
		if ( action === 'knowledgePages' && input?.site === '41' ) return [ remotePage ];
		return null;
	} );
	const { user } = renderApp( { connector, path: '/workspace/sites' } );
	await screen.findByRole( 'heading', { name: 'Sites' } );
	const sidebar = screen.queryByRole( 'button', { name: 'Show sidebar' } );
	if ( sidebar ) await user.click( sidebar );
	await user.click( await screen.findByRole( 'button', { name: /^Organization:/ } ) );
	await user.click( await screen.findByRole( 'menuitem', { name: 'North team' } ) );
	expect(
		connector.runSitesAction.mock.calls.some( ( [ , action ] ) => action === 'knowledgePages' )
	).toBe( false );
	await user.click( screen.getByRole( 'button', { name: 'Knowledge' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Knowledge: North site' } ) ).toBeVisible();
	expect( await screen.findByRole( 'button', { name: 'Rates' } ) ).toBeVisible();
	expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'knowledgePages', {
		site: '41',
	} );
	expect( connector.requestKnowledge ).not.toHaveBeenCalled();
} );

it( 'keeps a local edit open when a site change with the same page ID is canceled', async () => {
	const { user, history } = setup( '/workspace/knowledge?page=3' );
	await user.click( await screen.findByRole( 'button', { name: 'Edit' } ) );
	const title = screen.getByRole( 'textbox', { name: 'Title' } );
	await user.type( title, ' draft' );
	act( () => history.push( '/workspace/knowledge?site=wpcom%3A41&page=3' ) );
	const discard = within( await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } ) );
	await user.click( discard.getByRole( 'button', { name: 'Cancel' } ) );
	expect( title ).toHaveValue( 'Pricing draft' );
	expect( history.location.href ).toBe( '/workspace/knowledge?page=3' );
} );

it.each( [
	[ 'missing', "This site doesn't have Knowledge." ],
	[ 'refused', "You don't have access to this site's Knowledge." ],
	[ 'empty', 'No pages yet.' ],
	[ 'unreachable', 'Couldn’t connect' ],
] )( 'shows the live Knowledge state when %s', async ( reason, message ) => {
	const connector = liveConnector( async ( _provider, action ) => {
		if ( action !== 'knowledgePages' ) return null;
		if ( reason === 'unreachable' ) throw new Error( 'Failed to fetch' );
		return reason === 'empty' ? [] : { unavailable: reason };
	} );
	const { user } = renderApp( { connector, path: '/workspace/knowledge?site=wpcom%3A41&page=3' } );
	const knowledge = within( await screen.findByRole( 'region', { name: 'Knowledge' } ) );
	expect( await knowledge.findByText( message ) ).toBeVisible();
	if ( reason === 'unreachable' ) {
		connector.runSitesAction.mockResolvedValue( [] );
		await user.click( knowledge.getByRole( 'button', { name: 'Retry' } ) );
		expect( await knowledge.findByText( 'No pages yet.' ) ).toBeVisible();
	} else expect( knowledge.queryByRole( 'button', { name: 'Retry' } ) ).not.toBeInTheDocument();
} );

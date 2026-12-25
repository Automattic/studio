import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { RemoteSite } from '@studio/providers';

const SITE = makeSite( { id: 'site-1', name: 'Bakery' } );
const PATH = '/sites/site-1?settings=site-connections';

const server = {
	id: 'deploy@acme.test:/srv/www',
	name: 'Acme',
	url: 'https://acme.test',
	contentDir: '/srv/www/wp-content',
	php: '/opt/php83',
	localSiteId: SITE.id,
	lastPushTimestamp: '2026-06-05T12:00:00.000Z',
	lastPullTimestamp: null,
};
const staging = {
	...server,
	id: 'deploy@acme.test:/srv/staging',
	url: 'https://staging.acme.test',
};

function setup( initial: RemoteSite[] ) {
	let connected = initial;
	const connector = createFakeConnector( { sites: [ SITE ] } );
	connector.getRemoteSites.mockImplementation( async ( provider ) =>
		provider === 'ssh' ? ( connected as never ) : []
	);
	connector.runSitesAction.mockResolvedValue( [] );
	renderApp( { connector, path: PATH } );
	return {
		connector,
		user: userEvent.setup(),
		connect: ( sites: RemoteSite[] ) => ( connected = sites ),
	};
}

const row = async ( address: string ) =>
	( await screen.findByRole( 'button', { name: `${ address } actions` } ) ).closest< HTMLElement >(
		'[data-settings-row]'
	)!;

async function openMenu( user: ReturnType< typeof userEvent.setup >, address: string ) {
	await user.click(
		within( await row( address ) ).getByRole( 'button', { name: `${ address } actions` } )
	);
	return within( await screen.findByRole( 'menu' ) );
}

it( 'lists every connected site with its transfers, and disconnects only the chosen one', async () => {
	const { connector, user, connect } = setup( [ server, staging ] );
	connector.disconnectRemoteSite.mockImplementation( async () => void connect( [ server ] ) );
	expect( await row( 'acme.test' ) ).toHaveTextContent( /Published Jun 5, 2026.*Not pulled yet/ );

	const menu = await openMenu( user, 'staging.acme.test' );
	await user.click( menu.getByRole( 'menuitem', { name: 'Disconnect site…' } ) );
	await user.click( await screen.findByRole( 'button', { name: 'Disconnect' } ) );

	expect( connector.disconnectRemoteSite ).toHaveBeenCalledExactlyOnceWith(
		'ssh',
		SITE.id,
		staging.id
	);
	await waitFor( () =>
		expect(
			screen.queryByRole( 'button', { name: 'staging.acme.test actions' } )
		).not.toBeInTheDocument()
	);
	expect( await row( 'acme.test' ) ).toBeVisible();
} );

it( 'edits a connection from its current values', async () => {
	const { connector, user } = setup( [ server ] );
	const moved = { ...server, id: 'deploy@acme.test:/srv/new' };
	connector.resolveRemoteSite.mockResolvedValue( moved );

	const menu = await openMenu( user, 'acme.test' );
	await user.click( menu.getByRole( 'menuitem', { name: 'Edit connection' } ) );
	const folder = await screen.findByRole( 'textbox', { name: 'WordPress folder' } );
	expect( folder ).toHaveValue( '/srv/www' );
	await user.clear( folder );
	await user.type( folder, '/srv/new' );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );

	await waitFor( () =>
		expect( connector.editRemoteSite ).toHaveBeenCalledWith( 'ssh', SITE.id, server.id, moved )
	);
	expect( connector.resolveRemoteSite ).toHaveBeenCalledWith(
		'ssh',
		expect.objectContaining( { host: 'deploy@acme.test', path: '/srv/new', php: '/opt/php83' } )
	);
	expect( connector.connectRemoteSite ).not.toHaveBeenCalled();
	expect( await row( 'acme.test' ) ).toBeVisible();
} );

it( 'goes back one screen at a time from the header when adding a connection', async () => {
	const { user } = setup( [ server ] );
	await row( 'acme.test' );
	await user.click( screen.getByRole( 'button', { name: 'Add connection' } ) );
	await user.click( await screen.findByRole( 'button', { name: 'Use SSH…' } ) );
	expect( await screen.findByRole( 'textbox', { name: 'WordPress folder' } ) ).toBeVisible();
	expect( screen.getByText( 'Add SSH connection' ) ).toBeVisible();

	const back = screen.getByRole( 'button', { name: 'Back' } );
	expect( back ).toHaveFocus();
	await user.click( back );
	expect( await screen.findByRole( 'button', { name: 'Use SSH…' } ) ).toBeVisible();
	await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( await row( 'acme.test' ) ).toBeVisible();
	expect( screen.queryByRole( 'button', { name: 'Back' } ) ).not.toBeInTheDocument();
} );

it( 'says what is wrong when a connection test fails, then that it works', async () => {
	const { connector, user } = setup( [ server ] );
	connector.testRemoteSite.mockRejectedValueOnce( new Error( 'The server refused your key.' ) );

	await user.click(
		( await openMenu( user, 'acme.test' ) ).getByRole( 'menuitem', { name: 'Test connection' } )
	);
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'The server refused your key.' );

	await user.click(
		( await openMenu( user, 'acme.test' ) ).getByRole( 'menuitem', { name: 'Test connection' } )
	);
	expect( await screen.findByText( 'The connection works.' ) ).toBeVisible();
	expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
} );

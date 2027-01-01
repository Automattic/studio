import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { blueprintLibraryResponse } from '@/test/blueprint-library';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { FakeConnector } from '@/test/fake-connector';
import type { AccountSite } from '@studio/common/lib/remote-sites';
import type { TracksEventName } from '@studio/common/lib/record-tracks-event';

const portfolio = {
	slug: 'photography-portfolio',
	title: 'Portfolio',
	excerpt: 'A portfolio',
	image: 'https://example.test/wedding-rsvp.jpg',
	playground_url: 'https://playground.test/portfolio',
	blueprint: {
		meta: { categories: [ 'Gallery', 'Portfolio', 'Studio' ] },
		steps: [],
		preferredVersions: { php: '8.3', wp: 'latest' },
	},
};

afterEach( () => vi.unstubAllGlobals() );

function setup( {
	path = '/?addSite=create',
	sites = [],
}: {
	path?: string;
	sites?: ReturnType< typeof makeSite >[];
} = {} ) {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) => blueprintLibraryResponse( url, [ portfolio ] ) )
	);
	const created = makeSite( { id: 'created', name: 'New site', path: '/sites/new' } );
	const connector = createFakeConnector(
		{ sites },
		{
			createSite: async () => {
				connector.state.sites = [ ...connector.state.sites, created ];
				return created;
			},
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? [
							{
								id: 42,
								name: 'Remote site',
								url: 'https://remote.example',
								visibility: 'public',
								syncSupport: 'syncable',
								isPressable: false,
								inSidebar: false,
							} as AccountSite,
					  ]
					: [],
			getFilePath: async () => '/tmp/upload/backup.wpress',
		}
	);
	return { ...renderApp( { connector, path } ), connector };
}

function tracked( connector: FakeConnector, event: TracksEventName ) {
	return connector.trackEvent.mock.calls.filter( ( [ name ] ) => name === event );
}

describe( 'Add site Tracks events', () => {
	it( 'records the dialog opening once and the Blank path view', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		await waitFor( () =>
			expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED ) ).toHaveLength( 1 )
		);
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED )[ 0 ][ 1 ] ).toEqual( {
			entry_point: 'other',
		} );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ) ).toEqual(
			expect.arrayContaining( [ [ TRACKS_EVENTS.ADD_SITE_PATH_VIEWED, { flow_type: 'new' } ] ] )
		);
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED ) ).toHaveLength( 0 );
	} );

	it( 'records Import and Existing site tab views when those tabs become visible', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		await screen.findByRole( 'heading', { name: /Import a blueprint/ } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
		await screen.findByRole( 'heading', { name: 'Existing site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		await waitFor( () =>
			expect(
				tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ).map( ( [ , props ] ) => props )
			).toEqual( expect.arrayContaining( [ { flow_type: 'import' }, { flow_type: 'sync' } ] ) )
		);
		expect(
			tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ).filter(
				( [ , props ] ) => props?.flow_type === 'import'
			)
		).toHaveLength( 2 );
	} );

	it( 'reuses the existing Blueprint view event instead of a second Blueprint path view', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		await screen.findByRole( 'button', { name: 'Add site' } );
		expect( tracked( connector, TRACKS_EVENTS.BLUEPRINT_VIEWED ) ).toHaveLength( 1 );
		expect(
			tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ).some(
				( [ , props ] ) => props?.flow_type === 'blueprint'
			)
		).toBe( false );
	} );

	it( 'records the AI prompt path view and pick without sending the prompt', async () => {
		const { connector } = setup( { path: '/?addSite=blank' } );
		const instructions = await screen.findByRole( 'textbox', { name: 'Instructions' } );
		await waitFor( () =>
			expect(
				tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ).some(
					( [ , props ] ) => props?.flow_type === 'ai'
				)
			).toBe( true )
		);
		fireEvent.change( instructions, { target: { value: 'Build a bakery site' } } );
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'Bakery' } } );
		const submit = within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByTestId(
			'create-site-submit'
		);
		await waitFor( () => expect( submit ).toBeEnabled() );
		fireEvent.click( submit );
		await waitFor( () =>
			expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toEqual( [
				[ TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'ai' } ],
			] )
		);
		expect( JSON.stringify( connector.trackEvent.mock.calls ) ).not.toContain( 'bakery' );
		expect( JSON.stringify( connector.trackEvent.mock.calls ) ).not.toContain( 'Bakery' );
	} );

	it( 'keeps one visit across section changes and records browser Back', async () => {
		const { connector, history } = setup( { path: '/sites', sites: [ makeSite() ] } );
		await waitFor( () => expect( history.location.pathname ).not.toBe( '/sites' ) );
		act( () => history.push( '/sites?addSite=create' ) );
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		act( () => history.replace( '/sites?addSite=import' ) );
		await screen.findByRole( 'heading', { name: /Import a blueprint/ } );
		act( () => history.back() );
		await waitFor( () =>
			expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED ) ).toEqual( [
				[ TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED, { flow_type: 'import', entry_point: 'other' } ],
			] )
		);
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED ) ).toHaveLength( 1 );
	} );

	it( 'records an uploaded Blueprint as an Import pick', async () => {
		const { connector } = setup( { path: '/?addSite=import' } );
		await screen.findByRole( 'button', { name: /^Choose file/ } );
		const file = new File( [ '{}' ], 'private.json', { type: 'application/json' } );
		Object.defineProperty( file, 'text', { value: async () => JSON.stringify( { steps: [] } ) } );
		fireEvent.change( document.querySelector( 'input[type="file"]' )!, {
			target: { files: [ file ] },
		} );
		await waitFor( () =>
			expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toEqual( [
				[ TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'import' } ],
			] )
		);
		expect( tracked( connector, TRACKS_EVENTS.BLUEPRINT_VIEWED ) ).toHaveLength( 0 );
	} );

	it( 'records a live choice only after choosing a destination', async () => {
		const { connector } = setup( { path: '/?addSite=connect' } );
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
		const live = await screen.findByRole( 'button', { name: /Work on live site/ } );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toHaveLength( 0 );
		fireEvent.click( live );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toEqual( [
			[ TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'sync' } ],
		] );
	} );

	it( 'records an Import pick without the file name or path', async () => {
		const { connector } = setup( { path: '/?addSite=import' } );
		await screen.findByRole( 'button', { name: /^Choose file/ } );
		const input = document.querySelector< HTMLInputElement >( 'input[type="file"]' )!;
		fireEvent.change( input, {
			target: { files: [ new File( [ 'backup' ], 'secret-store.wpress' ) ] },
		} );
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toBeVisible() );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toEqual( [
			[ TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'import' } ],
		] );
		expect( JSON.stringify( connector.trackEvent.mock.calls ) ).not.toContain( 'secret-store' );
	} );

	it( 'records an Existing site pick without the remote site name or URL', async () => {
		const { connector } = setup( { path: '/?addSite=connect' } );
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally', busy: false } ) );
		await screen.findByRole( 'heading', { name: 'Set up local site' } );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ) ).toEqual( [
			[ TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'sync' } ],
		] );
		expect( JSON.stringify( connector.trackEvent.mock.calls ) ).not.toContain( 'remote.example' );
		expect( JSON.stringify( connector.trackEvent.mock.calls ) ).not.toContain( 'Remote site' );
	} );

	it( 'records close without creating, including the path showing at close', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		await screen.findByRole( 'heading', { name: /Import a blueprint/ } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED ) ).toEqual( [
			[ TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED, { flow_type: 'import', entry_point: 'other' } ],
		] );
	} );

	it( 'does not record close after a successful create', async () => {
		const { connector, history } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Add site' } ) );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalled() );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		expect( history.location.pathname ).toMatch( /^\/sites\/created\/new$|^\/sessions\// );
		expect( tracked( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED ) ).toHaveLength( 0 );
		expect( tracked( connector, TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT ) ).toHaveLength( 1 );
	} );

	it( 'reuses the existing Blank pick event', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		await screen.findByLabelText( 'Site name' );
		expect(
			tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED ).filter(
				( [ , props ] ) => props?.flow_type === 'new'
			)
		).toHaveLength( 1 );
		expect( tracked( connector, TRACKS_EVENTS.BLANK_SITE_SELECTED ) ).toHaveLength( 1 );
		expect(
			tracked( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED ).some(
				( [ , props ] ) => props?.flow_type === 'new'
			)
		).toBe( false );
	} );
} );

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts, resetAppMessagesForTests } from '@/data/app-messages';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Connector, SiteDetails } from '@/data/core';

const SHORTCUTS = /Ctrl\+Alt\+[PRS]|⌥⌘[PRS]|Ctrl\+Shift\+A|⇧⌘A/g;

const site = ( overrides: Partial< SiteDetails > = {} ) =>
	makeSite( { id: 'one', name: 'My site', path: '/sites/my-site', ...overrides } );

function setup( sites: SiteDetails[] = [ site() ], overrides: Partial< Connector > = {} ) {
	const connector = createFakeConnector(
		{
			sites,
			sessions: sites.map( ( item ) => ( {
				summary: makeSession( {
					id: `${ item.id }-chat`,
					title: `${ item.name } chat`,
					ownerSiteId: item.id,
					ownerSitePath: item.path,
				} ),
				entries: [],
			} ) ),
		},
		overrides
	);
	return renderApp( { connector, path: `/sites/${ sites[ 0 ].id }` } );
}

const menuItems = async () =>
	within( await screen.findByRole( 'menu' ) )
		.getAllByRole( 'menuitem' )
		.map( ( item ) => item.textContent?.replace( SHORTCUTS, '' ) );

beforeEach( () => {
	localStorage.clear();
	resetAppMessagesForTests();
} );

afterEach( () => vi.restoreAllMocks() );

describe( 'sidebar site menu', () => {
	it( 'keeps chat and publishing actions in the site title menu', async () => {
		setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		const titleItems = await menuItems();
		expect( titleItems ).toContain( 'Publish' );
		fireEvent.keyDown( screen.getByRole( 'menu' ), { key: 'Escape' } );
		await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
		fireEvent.contextMenu( screen.getByRole( 'button', { name: 'My site' } ) );
		const sidebarItems = await menuItems();
		expect( sidebarItems[ sidebarItems.indexOf( 'Settings' ) + 1 ] ).toBe( 'Section' );
		expect( sidebarItems.filter( ( item ) => item !== 'Section' ) ).toEqual(
			titleItems.filter(
				( item ) => ! [ 'New chat', 'Show chat', 'Hide chat', 'Publish' ].includes( item ?? '' )
			)
		);
	} );

	it( 'uses the same submenus and delete confirmation for a sidebar site', async () => {
		const { connector } = setup( [
			site(),
			site( { id: 'other', name: 'Other site', path: '/sites/other' } ),
		] );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		const row = screen.getByRole( 'button', { name: 'Other site' } );
		fireEvent.contextMenu( row );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Finder' } ) );
		await waitFor( () => expect( connector.openSiteFolder ).toHaveBeenCalledWith( 'other' ) );
		await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
		fireEvent.contextMenu( row );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
		const dialog = await screen.findByRole( 'alertdialog', {
			name: 'Remove Other site?',
		} );
		expect( connector.deleteSite ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Remove site' } ) );
		await waitFor( () => expect( connector.deleteSite ).toHaveBeenCalledWith( 'other', false ) );
	} );
} );

describe( 'site title actions', () => {
	it( 'disables external phpMyAdmin and explains the database client alternative', async () => {
		const { connector } = setup( [ site( { phpMyAdminSupported: false } ) ] );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		const item = await screen.findByRole( 'menuitem', { name: 'phpMyAdmin' } );
		expect( item ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( item ).toHaveAccessibleDescription( /separate database client for external MySQL/ );
		fireEvent.click( item );
		expect( connector.startSite ).not.toHaveBeenCalled();
		expect( connector.openSiteUrl ).not.toHaveBeenCalled();
	} );

	it( 'disables the in-app database menu and its shortcut for an external database', async () => {
		const { connector } = setup( [ site( { phpMyAdminSupported: false, running: true } ) ] );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		const item = await screen.findByRole( 'menuitem', { name: /^Database/ } );
		expect( item ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( item ).toHaveAccessibleDescription( /separate database client for external MySQL/ );
		fireEvent.keyDown( item, { key: 'd' } );
		fireEvent.click( item );
		expect( screen.queryByRole( 'tab', { name: 'Database' } ) ).not.toBeInTheDocument();
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'Browser', '/', { autoLogin: false } ],
		[ 'Admin', '/wp-admin/', undefined ],
		[ 'phpMyAdmin', '/phpmyadmin/index.php?route=/database/structure&db=wordpress', undefined ],
	] )( 'starts a stopped site before opening %s', async ( label, path, options ) => {
		let finishStart!: () => void;
		const { connector } = setup( [ site() ], {
			startSite: () =>
				new Promise( ( resolve ) => {
					finishStart = resolve;
				} ),
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		if ( label !== 'Admin' ) {
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		}
		fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
		expect( connector.openSiteUrl ).not.toHaveBeenCalled();
		await act( async () => finishStart() );
		await waitFor( () =>
			expect( connector.openSiteUrl ).toHaveBeenCalledWith(
				'one',
				path,
				...( options ? [ options ] : [] )
			)
		);
	} );

	it.each( [ 'Browser', 'Admin', 'phpMyAdmin' ] )(
		'does not open %s when starting fails',
		async ( label ) => {
			const { connector } = setup();
			connector.startSite.mockRejectedValueOnce( new Error( 'Failed to start site' ) );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
			if ( label !== 'Admin' ) {
				fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
			}
			fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
			await screen.findByText( 'Failed to start site' );
			expect( screen.getAllByText( /^Failed to start site\.?$/ ) ).toHaveLength( 1 );
			expect( connector.openSiteUrl ).not.toHaveBeenCalled();
		}
	);

	it.each( [
		[ null, 'Safari' ],
		[ 'chrome', 'Google Chrome' ],
	] as const )(
		'shows the system browser unless a Studio browser is selected (%s)',
		async ( browser, label ) => {
			const initial = createFakeConnector();
			const installed = await initial.getInstalledApps();
			const preferences = await initial.getUserPreferences();
			const { connector } = setup( [ site( { running: true } ) ], {
				getInstalledApps: async () => ( {
					...installed,
					defaultBrowser: { name: 'Safari', browser: 'safari' },
				} ),
				getUserPreferences: async () => ( { ...preferences, browser } ),
			} );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
			await waitFor( () =>
				expect( connector.openSiteUrl ).toHaveBeenCalledWith( 'one', '/', { autoLogin: false } )
			);
		}
	);

	it( 'opens the configured editor', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Visual Studio Code' } ) );
		await waitFor( () =>
			expect( connector.openSiteInEditor ).toHaveBeenCalledWith( 'one', undefined )
		);
	} );

	describe( 'for a headless site', () => {
		const headless = () =>
			site( {
				running: true,
				frontend: {
					path: '/sites/my-site/frontend',
					kind: 'command',
					framework: 'astro',
					port: 4321,
				},
			} );
		const openIn = async ( label: string ) => {
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
		};

		it( 'opens the frontend app in the browser, and WordPress from its own entry', async () => {
			const { connector } = setup( [ headless() ] );
			await openIn( 'Browser' );
			await waitFor( () =>
				expect( connector.openSiteUrl ).toHaveBeenLastCalledWith( 'one', '/', {
					autoLogin: false,
					target: 'frontend',
				} )
			);
			await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
			await openIn( 'WordPress front end' );
			await waitFor( () =>
				expect( connector.openSiteUrl ).toHaveBeenLastCalledWith( 'one', '/', {
					autoLogin: false,
				} )
			);
		} );

		it( 'opens the frontend project in the editor and terminal', async () => {
			const { connector } = setup( [ headless() ] );
			await openIn( 'Visual Studio Code' );
			await waitFor( () =>
				expect( connector.openSiteInEditor ).toHaveBeenCalledWith( 'one', { target: 'frontend' } )
			);
			await waitFor( () => expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument() );
			await openIn( 'Terminal' );
			await waitFor( () =>
				expect( connector.openSiteInTerminal ).toHaveBeenCalledWith( 'one', { target: 'frontend' } )
			);
		} );

		it( 'offers no WordPress browser entry for a classic site', async () => {
			setup();
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
			await screen.findByRole( 'menuitem', { name: 'Browser' } );
			expect(
				screen.queryByRole( 'menuitem', { name: 'WordPress front end' } )
			).not.toBeInTheDocument();
		} );

		it( 'labels the site as headless in the sidebar', async () => {
			setup( [ headless(), site( { id: 'two', name: 'Classic', path: '/sites/classic' } ) ] );
			const row = await screen.findByRole( 'button', { name: 'My site' } );
			expect( within( row.parentElement! ).getByText( 'Headless' ) ).toBeVisible();
			const classic = screen.getByRole( 'button', { name: 'Classic' } );
			expect( within( classic.parentElement! ).queryByText( 'Headless' ) ).not.toBeInTheDocument();
		} );
	} );

	it( 'confirms a backup import before touching the site and permits cancellation', async () => {
		const { connector, container } = setup( [ site( { id: 'backup', path: '/sites/backup' } ) ], {
			getFilePath: async () => '/tmp/backup.zip',
		} );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		const input = container.querySelector( 'input[type="file"][hidden]' )!;
		const file = new File( [ 'backup' ], 'backup.zip' );
		fireEvent.change( input, { target: { files: [ file ] } } );
		let dialog = await screen.findByRole( 'alertdialog', { name: 'Overwrite My site?' } );
		expect( connector.getFilePath ).not.toHaveBeenCalled();
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) );
		expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
		fireEvent.change( input, { target: { files: [ file ] } } );
		dialog = await screen.findByRole( 'alertdialog', { name: 'Overwrite My site?' } );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Overwrite' } ) );
		await waitFor( () =>
			expect( connector.importSiteFromBackup ).toHaveBeenCalledWith(
				'backup',
				'/tmp/backup.zip',
				expect.anything()
			)
		);
		expect( await screen.findByText( 'Import finished', {}, { timeout: 5000 } ) ).toBeVisible();
	} );

	it.each( [
		[ 'export.XML', 'Import content into My site?', 'Import', /adds its posts/ ],
		[ 'backup.SQL', 'Import a database into My site?', 'Import database', /site’s database/ ],
	] as const )(
		'describes the scope of %s before importing',
		async ( filename, title, action, description ) => {
			const { connector, container } = setup();
			await screen.findByRole( 'button', { name: 'Site menu' } );
			const input = container.querySelector< HTMLInputElement >( 'input[type=file]' )!;
			fireEvent.change( input, { target: { files: [ new File( [ 'export' ], filename ) ] } } );
			const dialog = await screen.findByRole( 'alertdialog', { name: title } );
			expect( dialog ).toHaveAccessibleDescription( description );
			expect( within( dialog ).getByRole( 'button', { name: action } ) ).toBeVisible();
			expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
		}
	);

	it( 'stops the selected running site from its title menu', async () => {
		const { connector } = setup( [ site( { running: true } ) ] );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		expect( screen.queryByRole( 'menuitem', { name: /^Start(?:\s|$)/ } ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'one' ) );
	} );

	it( 'stays open with the reason when deleting fails, and resets Trash on reopening', async () => {
		const { connector } = setup();
		connector.deleteSite.mockRejectedValueOnce( new Error( 'Site is running' ) );
		const openDelete = async () => {
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
			return screen.findByRole( 'alertdialog' );
		};
		let dialog = await openDelete();
		fireEvent.click( within( dialog ).getByRole( 'checkbox' ) );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Remove site' } ) );
		expect( await within( dialog ).findByText( 'Site is running' ) ).toBeVisible();
		expect( connector.deleteSite ).toHaveBeenCalledWith( 'one', true );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) );
		await waitFor( () => expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument() );
		dialog = await openDelete();
		expect( within( dialog ).getByRole( 'checkbox' ) ).not.toBeChecked();
	} );

	it( 'disables Delete while one of the site’s chats is running', async () => {
		setup( [ site() ], {
			getActiveAgentRuns: async () => [
				{ sessionId: 'one-chat', phase: 'running', runId: 'run', startedAt: Date.now() },
			],
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'menuitem', { name: 'Delete' } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			)
		);
	} );

	it( 'tells the user when a destination cannot open', async () => {
		vi.spyOn( console, 'error' ).mockImplementation( () => undefined );
		const { connector } = setup();
		connector.openSiteInTerminal.mockRejectedValueOnce( new Error( 'Terminal unavailable' ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Terminal' } ) );
		expect( await screen.findByText( 'Couldn’t open Terminal' ) ).toBeVisible();
		expect( screen.getByText( 'Terminal unavailable.' ) ).toBeVisible();
	} );

	it( 'leaves out the editor when none is preferred or installed', async () => {
		const connector = createFakeConnector(
			{ sites: [ site() ], preferences: { editor: undefined } },
			{
				getInstalledApps: async () =>
					( { terminal: true } ) as Awaited< ReturnType< Connector[ 'getInstalledApps' ] > >,
			}
		);
		renderApp( { connector, path: '/sites/one' } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Terminal' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'menuitem', { name: 'Visual Studio Code' } )
		).not.toBeInTheDocument();
	} );

	it( 'replaces the duplication progress notification with its failure', async () => {
		let rejectCopy!: ( error: Error ) => void;
		setup( [ site() ], {
			copySite: () =>
				new Promise( ( _resolve, reject ) => {
					rejectCopy = reject;
				} ),
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Duplicate$/ } ) );
		await waitFor( () => expect( rejectCopy ).toBeDefined() );
		expect( getVisibleToasts() ).toHaveLength( 1 );
		const progress = getVisibleToasts()[ 0 ];
		expect( progress ).toMatchObject( {
			title: 'Duplicating site…',
			processing: true,
		} );
		expect( screen.getByRole( 'button', { name: 'Site menu' } ) ).toBeEnabled();
		act( () => rejectCopy( new Error( 'Copy failed' ) ) );
		await screen.findByText( 'Failed to copy site' );
		expect( getVisibleToasts() ).toHaveLength( 1 );
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
			id: progress.id,
			intent: 'error',
			description: 'Copy failed',
		} );
	} );

	it( 'reports duplication after its menu unmounts and opens the copy on request', async () => {
		let finishCopy!: ( copy: SiteDetails ) => void;
		const { connector, history } = setup( [ site() ], {
			copySite: () =>
				new Promise( ( resolve ) => {
					finishCopy = resolve;
				} ),
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Duplicate$/ } ) );
		await waitFor( () => expect( connector.copySite ).toHaveBeenCalledWith( 'one' ) );
		await waitFor( () => expect( screen.queryByText( /^Duplicate$/ ) ).not.toBeInTheDocument() );
		expect( screen.getByText( 'Duplicating site…' ) ).toBeVisible();
		const progress = getVisibleToasts()[ 0 ];
		const copy = site( { id: 'copy', name: 'My site copy', path: '/sites/copy' } );
		connector.state.sites = [ ...connector.state.sites, copy ];
		await act( async () => finishCopy( copy ) );
		await screen.findByText( 'Site duplicated: My site copy' );
		expect( getVisibleToasts() ).toHaveLength( 1 );
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( { id: progress.id, intent: 'success' } );
		expect( history.location.pathname ).toBe( '/sites/one' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Open site' } ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/copy/new' ) );
	} );
} );

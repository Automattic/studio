import { getVisibleToasts } from '@/data/app-messages';
import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewTabsKey, usePreviewTabs } from '@/data/preview-tabs';
import { subscribeHeaderPanelRequest } from '@/data/use-open-header-panel';
import { SessionUIProvider, useSessionPreviewUI } from '@/data/use-session-ui';
import { SiteContextMenu } from '@/features/sites/stopped-site-preview';
import { aiSettings, createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SiteMenu } from './index';
import type { SyncSite } from '@/data/core';
import type { AiProviderId } from '@studio/providers';

const DATABASE_PATH = '/phpmyadmin/index.php?route=/database/structure&db=wordpress';

const unsubscribers: Array< () => void > = [];
afterEach( () => unsubscribers.splice( 0 ).forEach( ( unsubscribe ) => unsubscribe() ) );

function PreviewProbe() {
	const preview = useSessionPreviewUI();
	const { selected } = usePreviewTabs( previewTabsKey( 'selected' ) );
	return (
		<output aria-label="Preview">
			{ preview.open && preview.siteId ? `${ preview.siteId } ${ selected.path }` : '' }
		</output>
	);
}

function setup( {
	otherRunning = true,
	selectedRunning = true,
	contextMenu = false,
	busy = false,
	designAvailable = false,
	connections,
	providerConnection = null,
}: {
	otherRunning?: boolean;
	selectedRunning?: boolean;
	contextMenu?: boolean;
	busy?: boolean;
	designAvailable?: boolean;
	connections?: SyncSite[];
	providerConnection?: AiProviderId | null;
} = {} ) {
	const sites = [
		makeSite( { id: 'selected', name: 'Selected', running: selectedRunning, port: 9010 } ),
		makeSite( { id: 'other', name: 'Other', running: otherRunning } ),
		makeSite( { id: 'stopped', name: 'Stopped', running: false } ),
	];
	const connector = createFakeConnector(
		{ sites, user: connections || providerConnection === 'wpcom' ? TEST_USER : null },
		{
			getAiSettings: async () =>
				aiSettings( providerConnection ?? 'wpcom', [
					...( connections || providerConnection === 'wpcom' ? [ 'wpcom' as const ] : [] ),
					...( providerConnection === 'anthropic' ? [ 'anthropic' as const ] : [] ),
				] ),
			getRemoteSites: async () => connections ?? [],
			getSiteDesign: async () =>
				designAvailable
					? {
							design:
								'---\ncolors:\n  primary: "#c2552b"\n  background: "#ffffff"\ntypography:\n  body:\n    fontFamily: "Inter"\n---',
							themeJson: {},
					  }
					: null,
		}
	);
	const site = busy
		? { ...sites[ 0 ], operation: { pid: 1, kind: 'settings' as const } }
		: sites[ 0 ];
	const requests = { publish: vi.fn() };
	unsubscribers.push( subscribeHeaderPanelRequest( 'selected', 'publish', requests.publish ) );
	const view = renderWithProviders(
		<SessionUIProvider>
			{ contextMenu ? (
				<SiteContextMenu site={ site } disabled={ false }>
					<button>Site row</button>
				</SiteContextMenu>
			) : (
				<SiteMenu site={ site } />
			) }
			<PreviewProbe />
		</SessionUIProvider>,
		{ connector }
	);
	const open = async () => {
		if ( contextMenu ) {
			fireEvent.contextMenu( await screen.findByRole( 'button', { name: 'Site row' } ) );
		} else {
			fireEvent.click( await screen.findByRole( 'button', { name: 'Site menu' } ) );
		}
	};
	return { ...view, connector, requests, open };
}

describe( 'Stop other sites', () => {
	it.each( [ false, true ] )(
		'promotes external WordPress admin in either site menu (%s)',
		async ( contextMenu ) => {
			const { open, connector } = setup( { contextMenu } );
			await open();
			const admin = await screen.findByRole( 'menuitem', { name: 'Open Admin' } );
			expect( admin.previousElementSibling ).toHaveTextContent( 'Open in' );
			expect( admin.nextElementSibling ).toHaveRole( 'separator' );
			expect( admin.firstChild ).toBe( admin.querySelector( 'svg' ) );
			expect( admin.children ).toHaveLength( 1 );
			fireEvent.click( admin );
			await waitFor( () =>
				expect( connector.openSiteUrl ).toHaveBeenCalledExactlyOnceWith( 'selected', '/wp-admin/' )
			);
			expect( connector.trackEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.SITE_OPEN_WP_ADMIN, {
				browser: 'external',
			} );
			expect( screen.getByRole( 'status', { name: 'Preview' } ) ).toBeEmptyDOMElement();
			await open();
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
			const database = await screen.findByRole( 'menuitem', { name: 'Database' } );
			expect( database ).toBeVisible();
			expect(
				within( database.closest( '[role="menu"]' ) as HTMLElement ).queryByRole( 'menuitem', {
					name: /^(Open )?Admin$/,
				} )
			).not.toBeInTheDocument();
			fireEvent.keyDown( document.activeElement!, { key: 'Escape' } );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
			const browser = await screen.findByRole( 'menuitem', { name: 'Browser' } );
			expect(
				within( browser.closest( '[role="menu"]' ) as HTMLElement ).queryByRole( 'menuitem', {
					name: /^(Open )?Admin$/,
				} )
			).not.toBeInTheDocument();
		}
	);
	it.each( [
		[ false, false, 'wpcom' ],
		[ false, true, 'anthropic' ],
		[ true, false, 'anthropic' ],
		[ true, true, 'wpcom' ],
	] as const )(
		'opens a new chat from the first item (context menu: %s, running: %s, provider: %s)',
		async ( contextMenu, selectedRunning, providerConnection ) => {
			const { open, history, connector } = setup( {
				contextMenu,
				selectedRunning,
				providerConnection,
			} );
			await open();
			const newChat = await screen.findByRole( 'menuitem', { name: 'New chat' } );
			expect( screen.getAllByRole( 'menuitem' )[ 0 ] ).toBe( newChat );
			expect( newChat.nextElementSibling ).toHaveRole( 'separator' );
			fireEvent.click( newChat );
			await waitFor( () => expect( history.location.pathname ).toBe( '/sites/selected/new' ) );
			expect( connector.createSession ).not.toHaveBeenCalled();
			expect( connector.startSite ).not.toHaveBeenCalled();
		}
	);

	it.each( [ false, true ] )(
		'hides new chat and its separator without a connected provider (%s)',
		async ( contextMenu ) => {
			const { open, queryClient } = setup( { contextMenu } );
			await open();
			await waitFor( () => {
				expect( queryClient.getQueryState( [ 'auth-user' ] )?.status ).toBe( 'success' );
				expect( queryClient.getQueryState( [ 'ai-settings' ] )?.status ).toBe( 'success' );
			} );
			expect( screen.queryByRole( 'menuitem', { name: 'New chat' } ) ).not.toBeInTheDocument();
			const firstItem = screen.getAllByRole( 'menuitem' )[ 0 ];
			expect( firstItem ).toHaveTextContent( 'Stop' );
			expect( firstItem.previousElementSibling ).toBeNull();
		}
	);

	it.each( [ false, true ] )(
		'disables submenus with no available actions in either menu (%s)',
		async ( contextMenu ) => {
			const { open } = setup( { contextMenu, busy: true } );
			await open();
			for ( const name of [ 'Tools' ] ) {
				const trigger = await screen.findByRole( 'menuitem', { name } );
				expect( trigger ).toHaveAttribute( 'aria-disabled', 'true' );
				fireEvent.click( trigger );
				expect( screen.getAllByRole( 'menu' ) ).toHaveLength( 1 );
			}
			const openIn = screen.getByRole( 'menuitem', { name: 'Open in' } );
			expect( openIn ).not.toHaveAttribute( 'aria-disabled', 'true' );
			fireEvent.click( openIn );
			expect( await screen.findByRole( 'menuitem', { name: 'Finder' } ) ).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
		}
	);

	it.each( [
		[ false, false ],
		[ false, true ],
		[ true, false ],
		[ true, true ],
	] )( 'opens Publish from either menu (context: %s, busy: %s)', async ( contextMenu, busy ) => {
		const { open, requests, connector } = setup( { contextMenu, busy } );
		await open();
		const share = screen.getByRole( 'menuitem', { name: 'Share' } );
		if ( busy ) expect( share ).toHaveAttribute( 'aria-disabled', 'true' );
		else expect( share ).not.toHaveAttribute( 'aria-disabled', 'true' );
		const publish = await screen.findByRole( 'menuitem', { name: 'Publish' } );
		expect( publish ).not.toHaveAttribute( 'aria-disabled', 'true' );
		const items = screen.getAllByRole( 'menuitem' );
		expect( items[ items.indexOf( publish ) - 1 ] ).toHaveTextContent( 'Share' );
		expect( items[ items.indexOf( publish ) + 1 ] ).toHaveTextContent( 'Export' );
		fireEvent.click( publish );
		expect( requests.publish ).toHaveBeenCalledExactlyOnceWith( {
			panel: 'publish',
			siteId: 'selected',
			view: 'publish',
		} );
		expect( connector.publishPreviewSite ).not.toHaveBeenCalled();
		expect( connector.pushSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps the header and context menus identical', async () => {
		const readMenu = () =>
			screen.getAllByRole( 'menuitem' ).map( ( item ) => ( {
				label: item.textContent?.replace( /Ctrl\+Alt\+S|⌥⌘S/g, '' ),
				disabled: item.getAttribute( 'aria-disabled' ),
				submenu: item.getAttribute( 'aria-haspopup' ),
			} ) );
		const header = setup();
		await header.open();
		await screen.findByRole( 'menuitem', { name: 'Stop' } );
		const headerItems = readMenu();
		cleanup();
		const context = setup( { contextMenu: true } );
		await context.open();
		await screen.findByRole( 'menuitem', { name: 'Stop' } );
		expect( readMenu() ).toEqual( headerItems );
	} );

	it.each( [ false, true ] )(
		'keeps new chat available while the site is busy (%s)',
		async ( contextMenu ) => {
			const { open } = setup( {
				contextMenu,
				busy: true,
				providerConnection: 'anthropic',
			} );
			await open();
			expect( await screen.findByRole( 'menuitem', { name: 'New chat' } ) ).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
		}
	);

	it.each( [ false, true ] )(
		'opens settings focused on the name from either menu (%s)',
		async ( contextMenu ) => {
			const { open, history } = setup( { contextMenu } );
			await open();
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Rename' } ) );
			await waitFor( () =>
				expect( Object.fromEntries( new URLSearchParams( history.location.search ) ) ).toEqual( {
					settings: 'site',
					settingsSite: 'selected',
					settingsFocus: 'site-name',
				} )
			);
		}
	);

	it.each( [
		[ 'Database', DATABASE_PATH ],
		[ 'Email log', 'studio:email' ],
	] )( 'navigates to %s for the menu site', async ( label, path ) => {
		const { open, history } = setup();
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: label } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'status', { name: 'Preview' } ) ).toHaveTextContent(
				`selected ${ path }`
			)
		);
		expect( history.location.pathname ).toBe( '/sites/selected' );
	} );

	it.each( [ false, true ] )(
		'opens an available design system from either menu (%s)',
		async ( contextMenu ) => {
			const { open, history } = setup( { contextMenu, designAvailable: true } );
			await open();
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
			fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Design System' } ) );
			await waitFor( () =>
				expect( screen.getByRole( 'status', { name: 'Preview' } ) ).toHaveTextContent(
					`selected ${ DESIGN_SYSTEM_PREVIEW_PATH }`
				)
			);
			expect( history.location.pathname ).toBe( '/sites/selected' );
		}
	);

	it( 'omits the design system when the site has none', async () => {
		const { open } = setup();
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Database' } ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'menuitem', { name: 'Design System' } ) ).not.toBeInTheDocument();
	} );

	it( 'omits the design system while the site is stopped', async () => {
		const { open } = setup( { selectedRunning: false, designAvailable: true } );
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Database' } ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'menuitem', { name: 'Design System' } ) ).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'Database', DATABASE_PATH ],
		[ 'Email log', 'studio:email' ],
	] )( 'starts a stopped site before opening %s', async ( label, path ) => {
		const { open, connector } = setup( { selectedRunning: false } );
		await open();
		let finishStart!: () => void;
		connector.startSite.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishStart = () => resolve();
				} )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		const item = await screen.findByRole( 'menuitem', { name: label } );
		expect( item ).not.toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( item );
		await waitFor( () =>
			expect( connector.startSite ).toHaveBeenCalledExactlyOnceWith( 'selected' )
		);
		expect( screen.getByRole( 'status', { name: 'Preview' } ) ).toHaveTextContent(
			`selected ${ path }`
		);
		finishStart();
		await waitFor( () =>
			expect( screen.getByRole( 'status', { name: 'Preview' } ) ).toHaveTextContent(
				`selected ${ path }`
			)
		);
	} );

	it.each( [ false, true ] )(
		'stops the selected site directly from the Stop label (%s)',
		async ( contextMenu ) => {
			const { open, connector } = setup( { contextMenu } );
			await open();
			const item = await screen.findByRole( 'menuitem', { name: 'Stop' } );
			fireEvent.click( within( item ).getByText( 'Stop' ) );
			await waitFor( () =>
				expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'selected' )
			);
			expect( screen.queryByRole( 'menuitem', { name: 'Tools' } ) ).not.toBeInTheDocument();
		}
	);
	it( 'stops only other running sites', async () => {
		const { open, connector } = setup();
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
		const item = await screen.findByRole( 'menuitem', { name: 'Stop other sites' } );
		await waitFor( () => expect( item ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
		fireEvent.click( item );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'other' ) );
	} );

	it( 'refreshes running state before stopping and continues after a failure', async () => {
		const { open, connector, queryClient } = setup();
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
		const item = await screen.findByRole( 'menuitem', { name: 'Stop other sites' } );
		await waitFor( () => expect( item ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
		connector.state.sites = [
			makeSite( { id: 'selected', name: 'Selected', running: true } ),
			makeSite( { id: 'other', name: 'Other', running: false } ),
			makeSite( { id: 'new-running', name: 'New running', running: true } ),
			makeSite( { id: 'also-running', name: 'Also running', running: true } ),
		];
		connector.emit( 'onSiteEvent', {
			event: SITE_EVENTS.UPDATED,
			siteId: 'other',
			running: false,
		} );
		await waitFor( () =>
			expect( screen.getByRole( 'menuitem', { name: 'Stop other sites' } ) ).toBeInTheDocument()
		);
		await waitFor( () => expect( connector.getSites.mock.calls.length ).toBeGreaterThan( 1 ) );
		await waitFor( () => expect( queryClient.isFetching() ).toBe( 0 ) );
		connector.stopSite.mockRejectedValueOnce( new Error( 'Busy' ) );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Stop other sites' } ) );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.stopSite ).toHaveBeenNthCalledWith( 1, 'new-running' );
		expect( connector.stopSite ).toHaveBeenNthCalledWith( 2, 'also-running' );
	} );

	it.each( [ false, true ] )(
		'hides Stop for a stopped site even when multiple other sites are running (%s)',
		async ( contextMenu ) => {
			const { open, connector } = setup( { selectedRunning: false, contextMenu } );
			connector.state.sites.push( makeSite( { id: 'another', running: true } ) );
			await open();
			await screen.findByRole( 'menuitem', { name: /^Start(?:\s|$)/ } );
			await waitFor( () => expect( connector.getSites ).toHaveBeenCalled() );
			expect( screen.queryByRole( 'menuitem', { name: /^Stop/ } ) ).not.toBeInTheDocument();
		}
	);

	it.each( [ false, true ] )(
		'stops the only running site directly from either menu (%s)',
		async ( contextMenu ) => {
			const { open, connector } = setup( { otherRunning: false, contextMenu } );
			await open();
			const stop = await screen.findByRole( 'menuitem', { name: /^Stop(?:\s|$)/ } );
			expect( stop ).not.toHaveAttribute( 'aria-haspopup' );
			expect( screen.queryByRole( 'menuitem', { name: 'Stop site' } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'menuitem', { name: 'Stop other sites' } )
			).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'menuitem', { name: 'Stop all sites' } )
			).not.toBeInTheDocument();
			fireEvent.click( stop );
			await waitFor( () =>
				expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( 'selected' )
			);
		}
	);
} );

it.each( [ false, true ] )(
	'stops all running sites from either submenu (%s)',
	async ( contextMenu ) => {
		const { open, connector } = setup( { contextMenu } );
		await open();
		expect( screen.queryByRole( 'menuitem', { name: 'Stop site' } ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Stop' } ) );
		const item = await screen.findByRole( 'menuitem', { name: 'Stop all sites' } );
		expect( item.closest( '[role="menu"]' )?.querySelector( '[role="separator"]' ) ).toBeNull();
		fireEvent.click( item );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledTimes( 2 ) );
		expect( connector.stopSite ).toHaveBeenCalledWith( 'selected' );
		expect( connector.stopSite ).toHaveBeenCalledWith( 'other' );
		expect( connector.stopSite ).not.toHaveBeenCalledWith( 'stopped' );
	}
);

describe( 'Remove site confirmation', () => {
	it( 'includes a generic preview warning without loading preview data, and passes the file choice', async () => {
		const { open, connector } = setup();
		await open();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
		expect( await screen.findByText( /deletes its chats and shared previews/ ) ).toBeVisible();
		expect( within( screen.getByRole( 'alertdialog' ) ).getByText( 'Selected' ) ).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'checkbox', { name: 'Also move files and database to Trash' } )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove site' } ) );
		await waitFor( () => expect( connector.deleteSite ).toHaveBeenCalledWith( 'selected', true ) );
		expect( connector.getSnapshots ).not.toHaveBeenCalled();
	} );
} );

const publishedWebsite = {
	id: 42,
	localSiteId: 'selected',
	url: 'https://example.com',
	syncSupport: 'syncable',
	lastPushTimestamp: '2026-10-19T14:00:00Z',
} as SyncSite;

it.each( [ false, true ] )(
	'opens the publish dialog directly from either connected site menu (%s)',
	async ( contextMenu ) => {
		for ( const connections of [
			[ publishedWebsite ],
			[ publishedWebsite, { ...publishedWebsite, id: 43, url: 'https://second.com' } ],
		] ) {
			const { open, requests } = setup( { contextMenu, connections } );
			await open();
			const publish = await screen.findByRole( 'menuitem', { name: 'Publish' } );
			expect( publish ).not.toHaveAttribute( 'aria-haspopup' );
			fireEvent.click( publish );
			expect( requests.publish ).toHaveBeenCalledExactlyOnceWith( {
				panel: 'publish',
				siteId: 'selected',
				view: 'publish',
			} );
			expect( screen.queryByRole( 'menuitem', { name: 'Pull changes…' } ) ).not.toBeInTheDocument();
			cleanup();
			unsubscribers.splice( 0 ).forEach( ( unsubscribe ) => unsubscribe() );
		}
	}
);

it.each( [
	[ 'backup.txt', 'Can’t import .txt files as backups' ],
	[ 'backup', 'Choose a supported backup file' ],
] )( 'reports the problem with %s in one notice', async ( name, title ) => {
	const { open, connector } = setup();
	await open();
	fireEvent.change( screen.getByTestId( 'import-backup-file' ), {
		target: { files: [ new File( [ 'invalid' ], name, { type: 'text/plain' } ) ] },
	} );
	expect( getVisibleToasts() ).toEqual( [
		expect.objectContaining( {
			intent: 'error',
			title,
		} ),
	] );
	expect( getVisibleToasts()[ 0 ].description ).toBeUndefined();
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument();
	expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
} );

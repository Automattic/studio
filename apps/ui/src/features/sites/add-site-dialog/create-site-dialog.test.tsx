import { getVisibleToasts } from '@/data/app-messages';
import { deferred } from '@/test/deferred';
import { blueprintLibraryResponse, type GalleryEntry } from '@/test/blueprint-library';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { createMemoryHistory } from '@tanstack/react-router';
import {
	act,
	createEvent,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { rememberAccountJourney } from '@/data/account-analytics';
import { composerText, setComposerText } from '@/test/composer-input';
import { createFakeConnector, makeSession, makeSite } from '@/test/fake-connector';
import { createTestQueryClient, mockNarrowWorkspace, renderApp } from '@/test/render';
import type { TourProgress, SiteDetails, SyncSite } from '@/data/core';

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

const remote = {
	id: 42,
	name: 'Remote site',
	url: 'https://remote.example',
	visibility: 'public',
	syncSupport: 'syncable',
	isPressable: false,
} as SyncSite;

afterEach( () => vi.unstubAllGlobals() );

function setup( {
	blueprint = portfolio,
	path = '/?addSite=create',
	sites = [],
	colorScheme = 'light',
	strict = false,
	tourStep = 'ineligible',
	remoteChats = false,
	localMachine = true,
}: {
	blueprint?: GalleryEntry | null;
	path?: string;
	sites?: SiteDetails[];
	colorScheme?: 'light' | 'dark';
	strict?: boolean;
	tourStep?: TourProgress[ 'step' ];
	remoteChats?: boolean;
	localMachine?: boolean;
} = {} ) {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) =>
			blueprint
				? blueprintLibraryResponse( url, [ blueprint ] )
				: new Response( null, { status: 500 } )
		)
	);
	const site = makeSite( { id: 'created', name: 'New site', path: '/sites/new' } );
	const connector = createFakeConnector(
		{ sites, preferences: { colorScheme }, tourProgress: { step: tourStep } },
		{
			capabilities: { remoteChats, localMachine },
			createSite: async () => {
				connector.state.sites = [ ...connector.state.sites, site ];
				return site;
			},
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' ? [ { ...remote, inSidebar: false } ] : [],
			getFilePath: async () => '/tmp/upload/backup.zip',
		}
	);
	const history = createMemoryHistory( { initialEntries: [ path ] } );
	const queryClient = createTestQueryClient();
	const view = strict
		? {
				...render(
					<StrictMode>
						<App connector={ connector } queryClient={ queryClient } history={ history } />
					</StrictMode>
				),
				history,
				queryClient,
				user: userEvent.setup(),
		  }
		: renderApp( { connector, path, queryClient } );
	return { ...view, connector, site };
}

// The new site's page, or the chat it opens straight into.
const created = ( history: { location: { pathname: string } } ) =>
	waitFor( () =>
		expect( history.location.pathname ).toMatch( /^\/sites\/created\/new$|^\/sessions\// )
	);

async function useBlueprint( create = true ) {
	fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Add site' } ) );
	if ( ! create ) await screen.findByLabelText( 'Site name' );
}

async function submit() {
	const button = within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByTestId(
		'create-site-submit'
	);
	await waitFor( () => expect( button ).toBeEnabled() );
	fireEvent.click( button );
}

describe( 'Add site flow', () => {
	it.each( [ 'create', 'blank' ] as const )(
		'keeps the %s dialog open on outside presses during the creation tour, but allows the close button',
		async ( section ) => {
			const { user, history } = setup( {
				path: `/?addSite=${ section }`,
				tourStep: 'create',
			} );
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			fireEvent.click(
				screen
					.getAllByRole( 'presentation', { hidden: true } )
					.find( ( element ) => element.dataset.variant === 'dimmed' )!
			);
			expect( dialog ).toBeVisible();
			expect( history.location.search ).toContain( `addSite=${ section }` );
			await user.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
			await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
			expect( history.location.search ).not.toContain( 'addSite' );
		}
	);

	it( 'allows outside presses after the creation tour is completed', async () => {
		const { history } = setup( { tourStep: 'completed' } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		fireEvent.click(
			screen
				.getAllByRole( 'presentation', { hidden: true } )
				.find( ( element ) => element.dataset.variant === 'dimmed' )!
		);
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( history.location.search ).not.toContain( 'addSite' );
	} );

	it( 'allows outside presses to close the dialog when a site already exists', async () => {
		const { history } = setup( { sites: [ makeSite() ] } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		fireEvent.click(
			screen
				.getAllByRole( 'presentation', { hidden: true } )
				.find( ( element ) => element.dataset.variant === 'dimmed' )!
		);
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( history.location.search ).not.toContain( 'addSite' );
	} );

	it.each( [ 'light', 'dark' ] as const )(
		'completes the original connect journey when the initial pull fails and the user retries (%s)',
		async ( colorScheme ) => {
			const { connector, site } = setup( { colorScheme } );
			site.id = `connected-${ colorScheme }`;
			const context = {
				placement: 'add_site_connect',
				intent: 'connect_site',
				journey_id: crypto.randomUUID(),
			} as const;
			rememberAccountJourney( connector, context );
			connector.getRemoteSites.mockResolvedValue( [
				{ ...remote, localSiteId: site.id, syncSupport: 'already-connected' },
			] );
			connector.pullSite.mockRejectedValueOnce( new Error( 'Initial pull failed' ) );
			await screen.findByRole( 'button', { name: 'Start with Blank site' } );
			fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
			fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
			await screen.findByRole( 'heading', { name: 'Set up local site' } );
			const source = within( screen.getByRole( 'group', { name: 'Copy from' } ) );
			expect( source.getByRole( 'img', { name: 'Site preview' } ) ).toBeVisible();
			expect( source.getByText( remote.url ) ).toBeVisible();
			await submit();
			await waitFor( () =>
				expect( connector.trackEvent ).toHaveBeenCalledWith(
					TRACKS_EVENTS.SYNC_CONNECT,
					{ success: true, num_of_sites: 1, sync_type: 'wpcom', blog_id: 42 },
					site.id
				)
			);
			fireEvent.click( await screen.findByRole( 'button', { name: 'Pull from live site…' } ) );
			const confirmation = await screen.findByRole( 'alertdialog', {
				name: `Replace content on ${ site.name }?`,
			} );
			const retry = within( confirmation ).getByRole( 'button', {
				name: 'Replace selected content',
			} );
			expect(
				connector.trackEvent.mock.calls.filter(
					( [ name ] ) => name === TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED
				)
			).toHaveLength( 0 );
			await waitFor( () => expect( retry ).toBeEnabled() );
			fireEvent.click( retry );
			await waitFor( () =>
				expect( connector.trackEvent ).toHaveBeenCalledWith(
					TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
					{ ...context, completion_kind: 'sync_pull' }
				)
			);
			expect( connector.pullSite ).toHaveBeenCalledTimes( 2 );
		}
	);

	const sshSite = {
		id: 'deploy@acme.test:/srv/www',
		name: 'Acme',
		url: 'https://acme.test',
		contentDir: '/srv/www/wp-content',
	};

	async function connectOverSsh( connector: ReturnType< typeof setup >[ 'connector' ] ) {
		connector.runSitesAction.mockResolvedValue( [ { name: 'acme' } ] );
		connector.resolveRemoteSite.mockResolvedValue( sshSite );
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use SSH…' } ) );
		fireEvent.click( screen.getByRole( 'combobox', { name: 'Host' } ) );
		const host = await screen.findByRole( 'option', { name: 'acme' } );
		fireEvent.pointerDown( host, { pointerType: 'mouse' } );
		fireEvent.click( host );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'WordPress folder' } ), {
			target: { value: '/srv/www' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Find site' } ) );
		await screen.findByText( 'https://acme.test' );
		expect( connector.resolveRemoteSite ).toHaveBeenCalledWith( 'ssh', {
			host: 'acme',
			path: '/srv/www',
		} );
	}

	it( 'creates the local copy of a site it reaches over SSH, without also adding it live', async () => {
		const { connector, site } = setup( { remoteChats: true } );
		await connectOverSsh( connector );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		const name = await screen.findByLabelText( 'Site name' );
		await waitFor( () => expect( name ).toHaveValue( 'Acme' ) );
		expect(
			screen.queryByRole( 'checkbox', { name: 'Also work on it live' } )
		).not.toBeInTheDocument();

		await submit();
		await waitFor( () => expect( connector.pullSite ).toHaveBeenCalled() );
		expect( connector.connectRemoteSite ).toHaveBeenCalledWith( 'ssh', site.id, sshSite );
		expect( connector.addRemoteSite ).not.toHaveBeenCalled();
		expect( connector.pullSite.mock.calls[ 0 ].slice( 0, 3 ) ).toEqual( [
			'ssh',
			site.id,
			sshSite.id,
		] );
	} );

	it( 'reopens a saved SSH site from the picker without saving it again', async () => {
		const { connector, history } = setup( { remoteChats: true } );
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'ssh' ? [ sshSite ] : [ remote ]
		);
		fireEvent.click( await screen.findByRole( 'tab', { name: 'Existing site' } ) );
		const dialog = within( screen.getByRole( 'dialog' ) );
		fireEvent.click( await dialog.findByText( 'Acme' ) );
		fireEvent.click( await dialog.findByRole( 'button', { name: 'Work on live site' } ) );
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe(
				'/sites/ssh:' + sshSite.id + '/new'
			)
		);
		expect( connector.addRemoteSite ).not.toHaveBeenCalled();
		expect( connector.resolveRemoteSite ).not.toHaveBeenCalled();
	} );

	it( 'waits for Retry when neither provider loads in an empty workspace', async () => {
		const { connector } = setup( { remoteChats: true, path: '/sites?addSite=connect' } );
		const failure = deferred< never >();
		connector.listAccountSites.mockReturnValue( failure.promise );
		await screen.findByRole( 'status', { name: 'Loading your sites…' } );
		await act( async () => failure.reject( new Error( 'Unavailable' ) ) );
		const notice = await screen.findByRole( 'alert' );
		expect( notice ).toHaveTextContent( "We couldn't load your sites" );
		expect( connector.listAccountSites ).toHaveBeenCalledTimes( 2 );
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'ssh' ? [ sshSite ] : [ remote ]
		);
		fireEvent.click( within( notice ).getByRole( 'button', { name: 'Retry' } ) );
		expect( await screen.findByRole( 'searchbox' ) ).toBeVisible();
		expect( notice ).not.toBeInTheDocument();
	} );

	it( 'keeps saved SSH sites available while WordPress.com loads and after it fails', async () => {
		const { connector } = setup( {
			remoteChats: true,
			path: '/sites/one/new?addSite=connect',
			sites: [ makeSite( { id: 'one' } ) ],
		} );
		const account = deferred< SyncSite[] >();
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'ssh' ? [ sshSite ] : account.promise
		);
		const dialog = within( await screen.findByRole( 'dialog' ) );
		fireEvent.click( await dialog.findByText( 'Acme' ) );
		await act( async () => account.reject( new Error( 'Unavailable' ) ) );
		expect(
			await dialog.findByText( 'Couldn’t load WordPress.com and Pressable sites' )
		).toBeVisible();
		expect( dialog.getByRole( 'button', { name: 'Work on live site' } ) ).toBeEnabled();
		expect( dialog.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		expect( dialog.getByRole( 'alert' ) ).toHaveTextContent( 'Retry' );
		const recovery = deferred< SyncSite[] >();
		connector.listAccountSites.mockClear().mockReturnValue( recovery.promise );
		const retry = dialog.getByRole( 'button', { name: 'Retry' } );
		retry.focus();
		fireEvent.click( retry );
		await waitFor( () => expect( retry ).toHaveAttribute( 'aria-busy', 'true' ) );
		expect( retry ).toHaveFocus();
		await act( async () => recovery.resolve( [ remote ] ) );
		expect( await dialog.findByText( 'Remote site' ) ).toBeVisible();
		expect( dialog.getByText( 'Acme' ) ).toBeVisible();
		expect( dialog.getByRole( 'searchbox' ) ).toHaveFocus();
		expect( dialog.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		expect( connector.listAccountSites ).toHaveBeenCalledExactlyOnceWith( 'wpcom' );
	} );

	it( 'keeps account sites available when saved SSH sites fail and retries only SSH', async () => {
		const { connector } = setup( {
			remoteChats: true,
			path: '/sites/one/new?addSite=connect',
			sites: [ makeSite( { id: 'one' } ) ],
		} );
		connector.listAccountSites.mockImplementation( async ( provider ) => {
			if ( provider === 'ssh' ) throw new Error( 'Unavailable' );
			return [ remote ];
		} );
		const dialog = within( await screen.findByRole( 'dialog' ) );
		expect( await dialog.findByText( 'Couldn’t load saved SSH sites' ) ).toBeVisible();
		expect( await dialog.findByText( 'Remote site' ) ).toBeVisible();
		connector.listAccountSites.mockClear().mockResolvedValue( [ sshSite ] );
		fireEvent.click( dialog.getByRole( 'button', { name: 'Retry' } ) );
		expect( await dialog.findByText( 'Acme' ) ).toBeVisible();
		expect( connector.listAccountSites ).toHaveBeenCalledExactlyOnceWith( 'ssh' );
	} );

	it( 'keeps search and the filtered list available when a provider fails', async () => {
		const { connector } = setup( {
			remoteChats: true,
			path: '/sites/one/new?addSite=connect',
			sites: [ makeSite( { id: 'one' } ) ],
		} );
		const account = deferred< SyncSite[] >();
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'ssh'
				? [
						sshSite,
						{ ...sshSite, id: 'other:/www', name: 'Other site', url: 'https://other.test' },
				  ]
				: account.promise
		);
		const dialog = within( await screen.findByRole( 'dialog' ) );
		const search = await dialog.findByRole( 'searchbox' );
		fireEvent.change( search, { target: { value: 'Acme' } } );
		await act( async () => account.reject( new Error( 'Unavailable' ) ) );
		const notice = await dialog.findByRole( 'alert' );
		expect( dialog.getByRole( 'searchbox' ) ).toBe( search );
		expect( search ).toHaveValue( 'Acme' );
		expect( dialog.getByText( 'Acme' ) ).toBeVisible();
		expect( dialog.queryByText( 'Other site' ) ).not.toBeInTheDocument();
		connector.listAccountSites.mockResolvedValue( [ remote ] );
		const retry = within( notice ).getByRole( 'button', { name: 'Retry' } );
		retry.focus();
		fireEvent.click( retry );
		await waitFor( () => expect( notice ).not.toBeInTheDocument() );
		expect( search ).toHaveFocus();
		expect( search ).toHaveValue( 'Acme' );
		expect( dialog.queryByText( 'Remote site' ) ).not.toBeInTheDocument();
	} );

	it( 'stays on the selected tab when saving a previous SSH choice finishes', async () => {
		const { connector, history } = setup( { remoteChats: true } );
		const saving = deferred< void >();
		connector.addRemoteSite.mockImplementation( async () => {
			await saving.promise;
			connector.listAccountSites.mockImplementation( async ( provider ) =>
				provider === 'ssh' ? [ sshSite ] : [ remote ]
			);
		} );
		await connectOverSsh( connector );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work on live site' } ) );
		expect( connector.addRemoteSite ).toHaveBeenCalledOnce();
		fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
		connector.listAccountSites.mockClear();
		await act( async () => saving.resolve() );
		await waitFor( () => expect( connector.listAccountSites ).toHaveBeenLastCalledWith( 'ssh' ) );
		expect( history.location.search ).toContain( 'addSite' );
		expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toBeVisible();
	} );

	it( 'opens an SSH site directly without creating or pulling a local copy', async () => {
		const { connector, history } = setup( { remoteChats: true } );
		const saved: ( typeof sshSite )[] = [];
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'ssh' ? [ ...saved ] : [ remote ]
		);
		connector.addRemoteSite.mockImplementation( async () => {
			saved.push( sshSite );
		} );
		await connectOverSsh( connector );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work on live site' } ) );
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe(
				'/sites/ssh:' + sshSite.id + '/new'
			)
		);
		expect( connector.addRemoteSite ).toHaveBeenCalledWith( 'ssh', sshSite );
		expect( connector.createSite ).not.toHaveBeenCalled();
		expect( connector.pullSite ).not.toHaveBeenCalled();
	} );

	it( 'opens the connected site when choosing Work locally again', async () => {
		const local = makeSite( { id: 'connected', name: 'Existing', customDomain: 'existing.local' } );
		const { connector, history } = setup( {
			sites: [ local ],
			path: '/?addSite=connect',
			remoteChats: true,
		} );
		connector.getRemoteSites.mockImplementation( async ( provider ) =>
			provider === 'wpcom' ? [ { ...remote, localSiteId: local.id } ] : []
		);
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) );
		fireEvent.click( await dialog.findByRole( 'button', { name: /Remote site remote.example/ } ) );
		const action = await dialog.findByRole( 'button', { name: 'Work locally' } );
		expect( action ).toHaveAccessibleDescription( 'existing.local' );
		fireEvent.click( action );
		await waitFor( () => expect( history.location.search ).not.toContain( 'addSite' ) );
		expect( history.location.pathname ).toBe( '/sites/connected/new' );
		expect( connector.createSite ).not.toHaveBeenCalled();
		expect( connector.pullSite ).not.toHaveBeenCalled();
	} );

	it( 'waits for refreshed connections before offering to create another local copy', async () => {
		const local = makeSite( { id: 'one', customDomain: 'existing.local' } );
		const { connector, history } = setup( {
			sites: [ local ],
			path: '/sites/one/new?addSite=connect',
			remoteChats: true,
		} );
		const dialog = within( await screen.findByRole( 'dialog' ) );
		const row = await dialog.findByRole( 'button', { name: /Remote site remote.example/ } );
		fireEvent.click( row );
		await dialog.findByRole( 'button', { name: 'Work locally' } );
		fireEvent.click( row );
		const lookup = deferred< SyncSite[] >();
		connector.getRemoteSites.mockReturnValueOnce( lookup.promise );
		fireEvent.click( row );
		expect( dialog.queryByRole( 'button', { name: 'Work locally' } ) ).not.toBeInTheDocument();
		expect( dialog.getByRole( 'button', { name: 'Work on live site' } ) ).toBeEnabled();
		await act( async () => lookup.resolve( [ { ...remote, localSiteId: local.id } ] ) );
		const action = await dialog.findByRole( 'button', { name: 'Work locally' } );
		expect( action ).toHaveAccessibleDescription( 'existing.local' );
		fireEvent.click( action );
		await waitFor( () => expect( history.location.search ).not.toContain( 'addSite' ) );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'adds just the local copy to the sidebar and waits for the user to open it', async () => {
		const { connector, history } = setup( {
			path: '/sites/existing/new?addSite=connect',
			sites: [ makeSite( { id: 'existing', name: 'Existing site' } ) ],
			remoteChats: true,
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site remote.example/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		await submit();
		await waitFor( () => expect( connector.pullSite ).toHaveBeenCalled() );
		const sidebar = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		expect( await sidebar.findByRole( 'button', { name: 'New site' } ) ).toBeVisible();
		expect( sidebar.queryByRole( 'button', { name: 'Remote site' } ) ).not.toBeInTheDocument();
		expect( connector.addRemoteSite ).not.toHaveBeenCalled();
		const open = await screen.findByRole( 'button', { name: 'Open site' } );
		expect( history.location.pathname ).toBe( '/sites/existing/new' );
		expect(
			getVisibleToasts().filter( ( notice ) => notice.title === 'Site created: New site' )
		).toHaveLength( 1 );
		fireEvent.click( open );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/created' ) );
	} );

	it( 'adds an account site to the sidebar only when the user opens it live', async () => {
		const { connector, history } = setup( { path: '/?addSite=connect', remoteChats: true } );
		const nav = within( await screen.findByRole( 'tablist', { name: 'Ways to add a site' } ) );
		expect( nav.queryByRole( 'tab', { name: /^(Connect|Live|SSH)$/ } ) ).not.toBeInTheDocument();
		expect( nav.getByRole( 'tab', { name: 'Existing site' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site remote.example/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work on live site' } ) );
		await waitFor( () =>
			expect( decodeURIComponent( history.location.pathname ) ).toBe( '/sites/wpcom:42/new' )
		);
		expect( connector.addRemoteSite ).toHaveBeenCalledExactlyOnceWith(
			'wpcom',
			expect.objectContaining( { id: 42 } )
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		expect( connector.pullSite ).not.toHaveBeenCalled();
		const sidebar = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
		expect( await sidebar.findByRole( 'button', { name: 'Remote site' } ) ).toBeVisible();
		fireEvent.click( sidebar.getByRole( 'button', { name: 'Actions for Remote site' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Hide from sidebar' } ) );
		const dialog = within(
			await screen.findByRole( 'alertdialog', { name: 'Hide Remote site from the sidebar?' } )
		);
		fireEvent.click( dialog.getByRole( 'button', { name: 'Hide' } ) );
		await waitFor( () => expect( connector.removeRemoteSite ).toHaveBeenCalledWith( 'wpcom', 42 ) );
		await waitFor( () =>
			expect( sidebar.queryByRole( 'button', { name: 'Remote site' } ) ).not.toBeInTheDocument()
		);
	} );

	it( 'returns from setup to the resolved SSH site without re-entering its address', async () => {
		const { connector } = setup( { remoteChats: true } );
		await connectOverSsh( connector );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		await screen.findByLabelText( 'Site name' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( await screen.findByRole( 'button', { name: 'Work on live site' } ) ).toBeVisible();
		expect( connector.resolveRemoteSite ).toHaveBeenCalledTimes( 1 );
		expect( screen.getByRole( 'heading', { name: 'Acme' } ) ).toHaveFocus();
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		const host = await screen.findByRole( 'combobox', { name: 'Host' } );
		expect( host ).toHaveFocus();
		expect( host ).toHaveTextContent( 'acme' );
		expect( screen.getByRole( 'textbox', { name: 'WordPress folder' } ) ).toHaveValue( '/srv/www' );
		expect( screen.getByRole( 'button', { name: 'Find site' } ) ).toHaveAttribute(
			'data-variant',
			'neutral'
		);
	} );

	it( 'retries a failed local lookup without resolving the SSH site again', async () => {
		const { connector, user } = setup( { remoteChats: true } );
		connector.getRemoteSites.mockRejectedValueOnce( new Error( 'Unavailable' ) );
		await connectOverSsh( connector );
		expect( screen.getByRole( 'heading', { name: 'Acme' } ) ).toHaveFocus();
		const notice = await screen.findByRole( 'alert' );
		expect( notice ).toHaveTextContent( 'Couldn’t check for local sites' );
		expect( screen.queryByRole( 'button', { name: 'Work locally' } ) ).not.toBeInTheDocument();
		const retry = within( notice ).getByRole( 'button', { name: 'Retry' } );
		const lookup = deferred< [] >();
		connector.getRemoteSites.mockReturnValueOnce( lookup.promise );
		retry.focus();
		await user.keyboard( '{Enter}' );
		await waitFor( () => expect( retry ).toHaveAttribute( 'aria-busy', 'true' ) );
		expect( retry ).toHaveFocus();
		await act( async () => lookup.resolve( [] ) );
		expect( await screen.findByRole( 'button', { name: 'Work locally' } ) ).toHaveFocus();
		expect( connector.resolveRemoteSite ).toHaveBeenCalledOnce();
	} );

	it( 'offers only direct access for a multisite network over SSH', async () => {
		const { connector } = setup( { remoteChats: true } );
		connector.resolveRemoteSite.mockResolvedValueOnce( { ...sshSite, multisite: true } );
		await connectOverSsh( connector );
		expect( await screen.findByText( /can’t pull a multisite network/ ) ).toBeVisible();
		const actions = within( screen.getByRole( 'group', { name: 'Acme' } ) );
		expect( actions.getAllByRole( 'button' ) ).toHaveLength( 1 );
		expect( actions.getByRole( 'button', { name: 'Work on live site' } ) ).toBeEnabled();
		expect( actions.queryByText( /can’t pull a multisite network/ ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Work locally' } ) ).not.toBeInTheDocument();
	} );

	it( 'omits Import, Live and SSH from Add Site on devices without local access', async () => {
		setup( { path: '/?addSite=connect', localMachine: false, remoteChats: true } );
		expect(
			await screen.findByRole( 'button', { name: /Remote site remote.example/ } )
		).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Use SSH…' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'tab', { name: 'Import' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'tab', { name: 'Live' } ) ).not.toBeInTheDocument();
	} );

	it( 'restores the site search when returning from SSH and setup', async () => {
		const { connector, user } = setup( { path: '/?addSite=connect' } );
		connector.listAccountSites.mockImplementation( async ( provider ) =>
			provider === 'wpcom'
				? [ remote, { ...remote, id: 43, name: 'Another site', url: 'https://another.example' } ]
				: []
		);

		await user.type(
			await screen.findByRole( 'searchbox', { name: 'Search sites' } ),
			'remote.example'
		);
		await user.click( screen.getByRole( 'button', { name: 'Use SSH…' } ) );
		expect( await screen.findByRole( 'combobox', { name: 'Host' } ) ).toBeVisible();

		await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( await screen.findByRole( 'searchbox' ) ).toHaveValue( 'remote.example' );
		await user.click( screen.getByRole( 'button', { name: /Remote site remote.example/ } ) );
		await user.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		expect( await screen.findByRole( 'textbox', { name: 'Site name' } ) ).toHaveValue(
			'Remote site'
		);

		await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( await screen.findByRole( 'searchbox' ) ).toHaveValue( 'remote.example' );
		expect( screen.queryByRole( 'button', { name: /Another site/ } ) ).not.toBeInTheDocument();
	} );

	it( 'returns to the site picker when leaving while an SSH site is being checked', async () => {
		const { connector, user } = setup( { path: '/?addSite=connect' } );
		const resolution = deferred< typeof sshSite >();
		connector.runSitesAction.mockResolvedValue( [ { name: 'acme' } ] );
		connector.resolveRemoteSite.mockReturnValue( resolution.promise );

		await screen.findByRole( 'button', { name: /Remote site remote.example/ } );
		await user.click( screen.getByRole( 'button', { name: 'Use SSH…' } ) );
		fireEvent.click( await screen.findByRole( 'combobox', { name: 'Host' } ) );
		const host = await screen.findByRole( 'option', { name: 'acme' } );
		fireEvent.pointerDown( host, { pointerType: 'mouse' } );
		fireEvent.click( host );
		await user.type( screen.getByRole( 'textbox', { name: 'WordPress folder' } ), '/srv/www' );
		await user.click( screen.getByRole( 'button', { name: 'Find site' } ) );
		await waitFor( () => expect( connector.resolveRemoteSite ).toHaveBeenCalled() );

		await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
		await act( async () => resolution.resolve( sshSite ) );
		expect( await screen.findByRole( 'heading', { name: 'Existing site' } ) ).toBeVisible();
		expect( screen.queryByRole( 'textbox', { name: 'Site name' } ) ).not.toBeInTheDocument();
	} );

	it( 'retraces tab changes and closes from the initial screen', async () => {
		setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( screen.getByRole( 'tab', { name: 'Existing site' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( screen.getByRole( 'tab', { name: 'New' } ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect( screen.getByRole( 'button', { name: 'Back' } ) ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
	} );

	it.each( [ 'blank', 'connect', 'import', 'upload' ] )(
		'returns directly opened %s setup to the chooser, then exits with Back',
		async ( section ) => {
			setup( { path: `/?addSite=${ section }` } );
			const back = await screen.findByRole( 'button', { name: 'Back' } );
			expect( back ).not.toHaveAttribute( 'aria-disabled', 'true' );
			fireEvent.click( back );
			expect(
				await screen.findByRole( 'button', { name: 'Start with Blank site' } )
			).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
			await waitFor( () =>
				expect(
					screen.queryByRole( 'dialog', { name: 'Add a WordPress' } )
				).not.toBeInTheDocument()
			);
		}
	);

	it( 'keeps the name, custom folder and AI brief when going Back to the chooser and returning', async () => {
		const { connector } = setup( { path: '/?addSite=blank' } );
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'custom',
			path: '/sites/custom',
			isEmpty: true,
			isWordPress: false,
		} );
		fireEvent.change( await screen.findByLabelText( 'Site name' ), {
			target: { value: 'My bakery' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/custom' )
		);
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'A bakery with a seasonal menu' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		expect( await screen.findByLabelText( 'Site name' ) ).toHaveValue( 'My bakery' );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/custom' );
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
			'A bakery with a seasonal menu'
		);
	} );

	it( 'starts downloading a Blueprint’s plugins when its details open, not before', async () => {
		const { connector } = setup();
		const card = await screen.findByRole( 'button', { name: 'View Portfolio' } );
		expect( connector.prefetchBlueprintPackages ).not.toHaveBeenCalled();

		fireEvent.click( card );

		await waitFor( () =>
			expect( connector.prefetchBlueprintPackages ).toHaveBeenCalledExactlyOnceWith(
				portfolio.blueprint
			)
		);
	} );

	it( 'shows only a spinner while Blueprints load, then focuses Blank', async () => {
		setup();
		let resolve!: () => void;
		const loading = new Promise< void >( ( done ) => ( resolve = done ) );
		vi.mocked( fetch ).mockImplementation( async ( url ) => {
			await loading;
			return blueprintLibraryResponse( url, [ portfolio ] );
		} );
		expect( await screen.findByRole( 'status', { name: 'Loading sites…' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'Start with Blank site' } )
		).not.toBeInTheDocument();
		await act( async () => resolve() );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toHaveFocus()
		);
	} );

	it( 'opens a title-only picker with grouped navigation and focuses Blank', async () => {
		setup();
		const blank = await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		await waitFor( () => expect( blank ).toHaveFocus() );
		expect( screen.getByRole( 'tab', { name: 'Import' } ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'tab', { name: 'Upload' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Upload Blueprint…' } ) ).not.toBeInTheDocument();

		expect(
			screen.queryByRole( 'combobox', { name: 'Blueprint collection' } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		expect( screen.getAllByText( 'Create a new WordPress' ) ).toHaveLength( 1 );
		expect(
			within( screen.getByRole( 'tablist', { name: 'Ways to add a site' } ) ).getAllByRole( 'tab' )
		).toHaveLength( 5 );
		const card = await screen.findByRole( 'button', { name: 'View Portfolio' } );
		expect( within( card ).getByText( 'View Blueprint' ) ).toBeInTheDocument();
		expect( within( card ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'displays the library screenshots in order', async () => {
		const images = Array.from( { length: 5 }, ( _, i ) => ( {
			url: `https://example.test/${ i }.jpg`,
			alt: i === 0 ? 'Homepage' : '',
		} ) );
		setup( { blueprint: { ...portfolio, images } } );
		const card = await screen.findByRole( 'button', { name: 'View Portfolio' } );
		expect( within( card ).getByRole( 'img' ) ).toHaveAttribute( 'src', portfolio.image );
		fireEvent.click( card );
		const first = await screen.findByRole( 'img', { name: 'Homepage' } );
		const gallery = within( first.closest( '[data-slot="preview-frame"]' )!.parentElement! );
		expect( gallery.getAllByRole( 'img' ).map( ( image ) => image.getAttribute( 'src' ) ) ).toEqual(
			images.map( ( image ) => image.url )
		);
		expect( gallery.getByRole( 'img', { name: 'Portfolio screenshot 5' } ) ).toBeVisible();
	} );

	it( 'confirms an uploaded Blueprint and goes back to Import', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'tab', { name: 'Import' } ) );
		await screen.findByRole( 'button', { name: /^Choose file/ } );
		connector.readBlueprint.mockResolvedValueOnce( {
			meta: { title: 'Uploaded site', author: 'Studio' },
		} );
		fireEvent.change( document.querySelector( 'input[type="file"]' )!, {
			target: { files: [ new File( [ 'bundle' ], 'blueprint.zip', { type: 'application/zip' } ) ] },
		} );
		expect( await screen.findByText( 'blueprint.zip', { selector: 'span' } ) ).toBeVisible();
		expect( screen.getByRole( 'heading', { name: 'Set up your WordPress' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Upload Blueprint…' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Back' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: /^Back$/ } ) );
		expect(
			await screen.findByRole( 'heading', { name: 'Import a blueprint, backup, or static site' } )
		).toBeVisible();
	} );

	it( 'can start blank while an uploaded bundle is still loading', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'tab', { name: 'Import' } ) );
		await screen.findByRole( 'button', { name: /^Choose file/ } );
		let complete!: ( value: Awaited< ReturnType< typeof connector.readBlueprint > > ) => void;
		connector.readBlueprint.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				complete = resolve;
			} )
		);
		fireEvent.change( document.querySelector( 'input[type="file"]' )!, {
			target: { files: [ new File( [ 'bundle' ], 'blueprint.zip', { type: 'application/zip' } ) ] },
		} );
		await waitFor( () => expect( connector.readBlueprint ).toHaveBeenCalledOnce() );
		expect(
			screen.getByText( 'Loading file…', { selector: '[role="status"]' } )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
		expect( screen.queryByText( 'Loading file…' ) ).not.toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		await waitFor( () =>
			expect(
				within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByTestId(
					'create-site-submit'
				)
			).toBeEnabled()
		);
		await act( async () => complete( {} ) );
		expect( screen.getByRole( 'heading', { name: 'Set up your WordPress' } ) ).toBeVisible();
	} );

	it( 'shows shared drag feedback across the import modal', async () => {
		setup( { path: '/?addSite=import' } );
		const target = ( await screen.findByText( /Drop your file.* here/ ) ).parentElement!
			.parentElement!;
		const dataTransfer = {
			files: [ new File( [ 'backup' ], 'backup.wpress', { type: 'application/octet-stream' } ) ],
			types: [ 'Files' ],
		};
		const dialog = screen.getByRole( 'dialog', { name: 'Add a WordPress' } );
		fireEvent.dragEnter( window, { dataTransfer } );
		expect( target ).not.toHaveAttribute( 'data-dragging' );
		fireEvent.dragEnter( target, { dataTransfer } );
		expect( dialog ).toHaveAttribute( 'data-dragging' );
		expect( within( dialog ).getByText( 'Drop to add site' ) ).toBeVisible();
		expect( target ).not.toHaveAttribute( 'data-dragging' );
		fireEvent.dragLeave( target, { dataTransfer } );
		expect( dialog ).not.toHaveAttribute( 'data-dragging' );
		fireEvent.drop( target, { dataTransfer } );
		expect(
			await within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).findByRole(
				'button',
				{
					name: 'Add site',
				}
			)
		).toBeVisible();
	} );

	it.each( [ 'create', 'blank' ] )( 'ignores a PNG dropped on the %s dialog', async ( section ) => {
		const { connector, history } = setup( { path: `/?addSite=${ section }`, strict: true } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		const file = new File( [ 'reference image' ], 'reference.png', { type: 'image/png' } );
		const dataTransfer = { types: [ 'Files' ], items: [ { kind: 'file', type: file.type } ] };

		fireEvent.dragEnter( dialog, { dataTransfer: { ...dataTransfer, files: [] } } );
		expect( dialog ).not.toHaveAttribute( 'data-dragging' );
		expect( within( dialog ).queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		expect( within( dialog ).queryByText( 'Drop to add site' ) ).not.toBeInTheDocument();

		const drop = createEvent.drop( dialog, { dataTransfer: { ...dataTransfer, files: [ file ] } } );
		await act( async () => void fireEvent( dialog, drop ) );
		expect( drop.defaultPrevented ).toBe( true );
		expect( history.location.search ).toBe( `?addSite=${ section }` );
		expect(
			within( dialog ).queryByRole( 'listitem', { name: 'reference.png' } )
		).not.toBeInTheDocument();
		expect( screen.getAllByRole( 'dialog' ) ).toEqual( [ dialog ] );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'attaches a PNG dropped on the Instructions field', async () => {
		setup( { path: '/?addSite=blank' } );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		const instructions = within( dialog ).getByRole( 'textbox', { name: 'Instructions' } );
		const file = new File( [ 'reference image' ], 'reference.png', { type: 'image/png' } );
		const dataTransfer = { types: [ 'Files' ], items: [ { kind: 'file', type: file.type } ] };

		fireEvent.dragEnter( instructions, { dataTransfer: { ...dataTransfer, files: [] } } );
		expect( within( dialog ).getByText( 'Drop to attach' ) ).toBeVisible();
		expect( dialog ).not.toHaveAttribute( 'data-dragging' );
		fireEvent.drop( instructions, { dataTransfer: { ...dataTransfer, files: [ file ] } } );
		expect(
			await within( dialog ).findByRole( 'button', { name: 'Preview reference.png' } )
		).toBeVisible();
	} );

	it( 'opens legacy Upload links in Import and accepts a dropped Blueprint', async () => {
		setup( { path: '/?addSite=upload' } );
		expect(
			await screen.findByRole( 'heading', { name: 'Import a blueprint, backup, or static site' } )
		).toBeVisible();
		expect( screen.getByRole( 'tab', { name: 'Import' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		const file = new File( [ '{}' ], 'blueprint.json', { type: 'application/json' } );
		Object.defineProperty( file, 'text', { value: async () => '{}' } );
		fireEvent.drop( screen.getByText( /Drop your file.* here/ ).parentElement!.parentElement!, {
			dataTransfer: { files: [ file ], types: [ 'Files' ] },
		} );
		expect(
			await within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).findByRole(
				'button',
				{
					name: 'Create site',
				}
			)
		).toBeVisible();
	} );

	it( 'updates sidebar categories and filtering from the library response', async () => {
		const { queryClient, user } = setup();
		await screen.findByRole( 'button', { name: 'View Portfolio' } );
		expect( screen.queryByRole( 'tab', { name: 'Business' } ) ).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
		expect( screen.getByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
		vi.mocked( fetch ).mockImplementation( async ( url ) =>
			blueprintLibraryResponse( url, [
				{
					...portfolio,
					blueprint: { meta: { categories: [ 'Recipes', 'Existing site' ] }, steps: [] },
				},
			] )
		);
		await act( async () => queryClient.invalidateQueries( { queryKey: [ 'blueprints' ] } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'tab', { name: 'Gallery' } ) ).not.toBeInTheDocument()
		);
		expect( screen.getByText( 'No matching sites.' ) ).toBeVisible();
		await user.click( screen.getByRole( 'button', { name: 'Clear filters' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Recipes' } ) );
		expect( screen.getByRole( 'heading', { name: 'Recipes' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
		await user.click( screen.getAllByRole( 'tab', { name: 'Existing site' } )[ 1 ] );
		expect( screen.getByRole( 'heading', { name: 'Existing site' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
	} );

	it( 'filters by use case and restores the gallery when filters are cleared', async () => {
		setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
		expect( await screen.findByRole( 'button', { name: 'View Portfolio' } ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Start with Blank site' } )
		).not.toBeInTheDocument();
		expect( screen.getAllByText( 'Portfolio' ).length ).toBeGreaterThan( 1 );
		fireEvent.click( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) );
		expect( screen.getByRole( 'tab', { name: 'New' } ) ).toHaveAttribute( 'aria-selected', 'true' );
		expect(
			await screen.findByRole( 'button', { name: 'Start with Blank site' } )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
		expect( screen.queryByRole( 'button', { name: 'Blueprints' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
		expect( screen.getByText( 'Create a new WordPress' ) ).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
		fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
		expect(
			await screen.findByRole( 'button', { name: 'Start with Blank site' } )
		).toBeInTheDocument();
	} );

	it( 'opens direct blank setup with the standard Back and close controls', async () => {
		const { connector } = setup( { path: '/?addSite=blank' } );
		expect( await screen.findByLabelText( 'Site name' ) ).toHaveFocus();
		expect( screen.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'combobox', { name: 'Type' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Back' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		expect( connector.trackEvent ).not.toHaveBeenCalled();
	} );

	it.each( [ 'light', 'dark' ] as const )(
		'creates directly with an available name in %s mode',
		async ( colorScheme ) => {
			const { connector, history } = setup( { colorScheme } );
			connector.generateNumberedSiteName.mockResolvedValue( 'Portfolio 2' );
			await useBlueprint();
			await created( history );
			expect( connector.generateNumberedSiteName ).toHaveBeenCalledWith( 'Portfolio', [] );
			expect( connector.createSite ).toHaveBeenCalledWith(
				expect.objectContaining( {
					name: 'Portfolio 2',
					path: '/sites/Portfolio 2',
					blueprint: { librarySlug: portfolio.slug, blueprint: portfolio.blueprint },
				} )
			);
			expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
		}
	);

	it( 'creates a site with the decoded WordPress title from the Blueprint', async () => {
		const blueprint = {
			...portfolio.blueprint,
			siteOptions: { blogname: 'Emma &amp; James' },
		};
		const { connector, history } = setup( { blueprint: { ...portfolio, blueprint } } );

		await useBlueprint();
		await created( history );

		expect( connector.generateNumberedSiteName ).toHaveBeenCalledWith( 'Emma & James', [] );
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( {
				name: 'Emma & James',
				path: '/sites/Emma & James',
				blueprint: { librarySlug: portfolio.slug, blueprint },
			} )
		);
	} );

	it( 'creates with Blueprint defaults and continues creation after dismissal', async () => {
		const { connector, history, site } = setup( {
			sites: [ makeSite( { id: 'existing', name: 'Existing site' } ) ],
			path: '/sites/existing/new?addSite=create',
			blueprint: {
				...portfolio,
				blueprint: {
					preferredVersions: { php: '8.2', wp: '6.8' },
					steps: [ { step: 'setSiteOptions', options: { blogname: 'Recipe name' } } ],
				},
			},
		} );
		let complete!: ( site: SiteDetails ) => void;
		connector.createSite.mockImplementationOnce(
			() => new Promise( ( resolve ) => ( complete = resolve ) )
		);
		await useBlueprint();
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
			{ blueprint_slug: portfolio.slug, placement: 'add_site_blueprint_details' }
		);
		await waitFor( () =>
			expect( connector.createSite ).toHaveBeenCalledWith(
				expect.objectContaining( {
					name: 'Recipe name',
					path: '/sites/Recipe name',
					phpVersion: '8.2',
					wpVersion: '6.8',
				} )
			)
		);
		const addingButton = within(
			screen.getByRole( 'dialog', { name: 'Add a WordPress' } )
		).getByRole( 'button', { name: 'Adding site Add site' } );
		expect( addingButton ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( addingButton );
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT
			)
		).toHaveLength( 1 );
		expect( screen.getByRole( 'status', { name: 'Adding site' } ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Creating site…' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( screen.queryByText( 'Creating your site…' ) ).not.toBeInTheDocument();
		expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
		fireEvent.keyDown( document.activeElement!, { key: 'Escape', code: 'Escape' } );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		await act( async () => {
			connector.state.sites = [ ...connector.state.sites, site ];
			complete( site );
		} );
		await waitFor( () => expect( screen.getByText( 'Site created: New site' ) ).toBeVisible() );
		expect( history.location.pathname ).toBe( '/sites/existing/new' );
	} );

	it( 'uses the bottom failure notice and retries without reselecting the Blueprint', async () => {
		const { connector, history } = setup();
		connector.createSite.mockRejectedValueOnce( new Error( 'Creation interrupted' ) );
		await useBlueprint();
		expect( await screen.findByText( 'Couldn’t create site: Portfolio' ) ).toBeVisible();
		expect(
			screen.queryByText( 'WordPress Studio could not create the site.' )
		).not.toBeInTheDocument();
		expect(
			within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).queryByRole( 'alert' )
		).not.toBeInTheDocument();
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'Portfolio' );
		await submit();
		await created( history );
		expect( connector.createSite ).toHaveBeenCalledTimes( 2 );
		await waitFor( () =>
			expect( getVisibleToasts() ).toMatchObject( [
				{ title: 'Site created: New site', intent: 'success', durationMs: 4_500 },
			] )
		);
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ name ] ) => name === TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT
			)
		).toHaveLength( 1 );
	} );

	it( 'shows screenshots before preparing a Blueprint and restores the filtered gallery focus', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		expect( await screen.findByRole( 'img', { name: 'Portfolio preview' } ) ).toHaveAttribute(
			'src',
			expect.stringContaining( 'wedding-rsvp.jpg' )
		);
		fireEvent.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		expect( await screen.findByRole( 'img', { name: 'Portfolio screenshot' } ) ).toHaveAttribute(
			'src',
			expect.stringContaining( 'wedding-rsvp.jpg' )
		);
		expect( screen.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
		expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Add site' } ) ).toHaveFocus()
		);
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		expect( connector.createSite ).not.toHaveBeenCalled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'View Portfolio' } ) ).toHaveFocus()
		);
		expect( screen.getByRole( 'tab', { name: 'Portfolio' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
		expect(
			screen.queryByRole( 'button', { name: 'Start with Blank site' } )
		).not.toBeInTheDocument();
	} );

	it( 'creates from details even when a screenshot cannot load', async () => {
		const { history } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.error( await screen.findByRole( 'img', { name: 'Portfolio screenshot' } ) );
		expect( screen.queryByRole( 'img', { name: 'Portfolio screenshot' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Add site' } ) );
		await created( history );
		expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
	} );

	it( 'previews from details in a separate browser without preparing or creating a site', async () => {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Preview in browser' } ) );
		await waitFor( () =>
			expect( connector.openExternalUrl ).toHaveBeenCalledWith(
				'https://grammerthemedemo.wordpress.com/'
			)
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'falls back to the Playground preview for a Blueprint without a demo', async () => {
		const { connector } = setup( { blueprint: { ...portfolio, slug: 'my-recipe' } } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Preview in browser' } ) );
		await waitFor( () =>
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( portfolio.playground_url )
		);
	} );

	it( 'leaves the choice to the setup form when the Blueprint folder is taken', async () => {
		const { connector } = setup();
		connector.generateProposedSitePath.mockResolvedValue( {
			path: '/sites/Portfolio',
			isEmpty: false,
			isWordPress: true,
		} );
		await useBlueprint( false );
		expect( await screen.findByLabelText( 'Site name' ) ).toBeVisible();
		expect(
			await within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).findByRole(
				'button',
				{
					name: 'Create site',
				}
			)
		).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps Blank site available and clears the error when Blueprints load on retry', async () => {
		setup( { blueprint: null } );
		const error = () =>
			getVisibleToasts().find( ( notice ) => notice.title === 'Couldn’t load Blueprints' );
		await waitFor( () => expect( error()?.action?.label ).toBe( 'Try again' ) );
		expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toBeVisible();
		vi.mocked( fetch ).mockImplementation( async ( url ) =>
			blueprintLibraryResponse( url, [ portfolio ] )
		);
		await act( async () => {
			await error()!.action!.onClick();
		} );
		expect( await screen.findByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
		await waitFor( () => expect( error() ).toBeUndefined() );
	} );

	it( 'waits for Settings to close before opening', async () => {
		setup( { path: '/?addSite=create&settings=general' } );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
		fireEvent.keyDown( settings, { key: 'Escape' } );
		expect( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
	} );

	it( 'allows another starting method after Blueprint creation fails', async () => {
		const { connector } = setup();
		connector.createSite.mockRejectedValueOnce( new Error( 'Invalid recipe' ) );
		await useBlueprint();
		expect( await screen.findByText( 'Invalid recipe.' ) ).toBeInTheDocument();
		fireEvent.click( await screen.findByRole( 'button', { name: /^Back$/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Back to Blueprints' } ) );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		await submit();
		await waitFor( () => expect( connector.pullSite ).toHaveBeenCalled() );
	} );
} );

describe( 'Modal-wide file drops', () => {
	function drop( target: Element | Window, filename = 'different-theme name.zip' ) {
		fireEvent.drop( target, {
			dataTransfer: {
				files: [ new File( [ 'bundle' ], filename, { type: 'application/zip' } ) ],
				types: [ 'Files' ],
			},
		} );
	}
	function extracted( title = 'SYSTEM' ) {
		return {
			meta: { title: 'Fashion Magazine', author: 'Studio' },
			siteOptions: { blogname: title },
		};
	}

	it.each( [ '.json', '.zip', '.gz', '.gzip', '.tar', '.tar.gz', '.tgz', '.wpress', '.xml' ] )(
		'accepts %s from the shared Import picker',
		async ( extension ) => {
			const { connector } = setup( { path: '/?addSite=import' } );
			await screen.findByRole( 'button', { name: /^Choose file/ } );
			const input = document.querySelector< HTMLInputElement >( 'input[type="file"]' )!;
			expect( input.accept.split( ',' ) ).toContain( extension );
			const file = new File( [ '{}' ], 'My Store' + extension );
			if ( extension === '.json' )
				Object.defineProperty( file, 'text', {
					value: async () => JSON.stringify( { siteOptions: { blogname: 'SYSTEM' } } ),
				} );
			if ( extension === '.zip' )
				connector.readBlueprint.mockRejectedValueOnce(
					new Error( 'No blueprint.json found in the ZIP.' )
				);
			fireEvent.change( input, { target: { files: [ file ] } } );
			await waitFor( () =>
				expect( screen.getByLabelText( 'Site name' ) ).toHaveValue(
					extension === '.json' ? 'SYSTEM' : 'My Store'
				)
			);
			expect( screen.getByRole( 'heading', { name: 'Set up your WordPress' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Cancel' } ) ).toBeVisible();
			expect(
				within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByTestId(
					'create-site-submit'
				)
			).toBeEnabled();
		}
	);

	it.each( [ 'create', 'connect', 'upload', 'import' ] )(
		'opens the shared setup for a backup ZIP dropped on %s',
		async ( section ) => {
			const { connector } = setup( { path: '/?addSite=' + section } );
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			connector.readBlueprint.mockRejectedValueOnce(
				new Error(
					'No blueprint.json found in the ZIP. Place it at the root or inside one enclosing folder.'
				)
			);
			drop( dialog, 'studio-backup-My Store.zip' );
			await waitFor( () =>
				expect( within( dialog ).getByLabelText( 'Site name' ) ).toHaveValue( 'My Store' )
			);
			expect( within( dialog ).getByText( 'studio-backup-My Store.zip' ) ).toBeVisible();
			expect(
				within( dialog ).getByRole( 'heading', { name: 'Set up your WordPress' } )
			).toBeVisible();
			expect( within( dialog ).getByRole( 'button', { name: 'Add site' } ) ).toBeEnabled();
			expect( connector.readBlueprint ).toHaveBeenCalledOnce();
			expect( connector.createSite ).not.toHaveBeenCalled();
		}
	);

	it( 'accepts non-ZIP backups anywhere in the modal without Blueprint extraction', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		fireEvent.drop( screen.getByRole( 'tab', { name: 'New' } ), {
			dataTransfer: { files: [ new File( [ 'backup' ], 'My Store.wpress' ) ], types: [ 'Files' ] },
		} );
		await screen.findByText( 'My Store.wpress' );
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'My Store' );
		expect( connector.readBlueprint ).not.toHaveBeenCalled();
	} );

	it( 'does not treat a malformed Blueprint as a backup', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		connector.readBlueprint.mockRejectedValueOnce( new SyntaxError( 'Unexpected token' ) );
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		expect( await screen.findByText( 'Unexpected token' ) ).toBeVisible();
		expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
	} );

	it( 'discards stale backup detection after a newer Blueprint drop', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		let reject!: ( error: Error ) => void;
		connector.readBlueprint.mockReturnValueOnce(
			new Promise( ( _, fail ) => {
				reject = fail;
			} )
		);
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ), 'old-backup.zip' );
		connector.readBlueprint.mockResolvedValueOnce( extracted() );
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' ) );
		await act( async () => reject( new Error( 'No blueprint.json found in the ZIP.' ) ) );
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' );
		expect( screen.queryByText( 'old-backup.zip' ) ).not.toBeInTheDocument();
	} );

	it( 'replaces a selected Blueprint with a backup', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		connector.readBlueprint.mockResolvedValueOnce( extracted() );
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' ) );
		connector.readBlueprint.mockRejectedValueOnce(
			new Error( 'No blueprint.json found in the ZIP.' )
		);
		drop(
			within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByRole( 'button', {
				name: 'Create site',
			} ),
			'backup-My Store.zip'
		);
		expect( await screen.findByText( 'backup-My Store.zip' ) ).toBeVisible();
	} );

	it.each( [ 'header', 'sidebar', 'gallery', 'upload', 'import', 'setup' ] )(
		'accepts a ZIP on %s exactly once and uses the Blueprint site title',
		async ( area ) => {
			const { connector } = setup( {
				path:
					area === 'import'
						? '/?addSite=import'
						: area === 'upload'
						? '/?addSite=upload'
						: area === 'setup'
						? '/?addSite=blank'
						: '/?addSite=create',
			} );
			const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
			connector.readBlueprint.mockResolvedValueOnce( extracted() );
			const target =
				area === 'sidebar'
					? await within( dialog ).findByRole( 'tab', { name: 'New' } )
					: area === 'header'
					? await within( dialog ).findByText( 'Create a new WordPress' )
					: area === 'upload'
					? await within( dialog ).findByText( /Drop your file.* here/ )
					: area === 'import'
					? await within( dialog ).findByText( /Drop your file.* here/ )
					: area === 'setup'
					? await within( dialog ).findByLabelText( 'Site name' )
					: await within( dialog ).findByRole( 'button', { name: 'Start with Blank site' } );
			drop( target );
			await waitFor( () =>
				expect( within( dialog ).getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' )
			);
			expect(
				within( dialog ).getByRole( 'heading', { name: 'Set up your WordPress' } )
			).toBeVisible();
			expect( within( dialog ).getByRole( 'button', { name: 'Cancel' } ) ).toBeVisible();
			expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeVisible();
			expect( connector.readBlueprint ).toHaveBeenCalledOnce();
			expect( connector.importSiteFromBackup ).not.toHaveBeenCalled();
		}
	);

	it( 'replaces a connected source with a Blueprint before submitting', async () => {
		const { connector } = setup( { path: '/?addSite=connect' } );
		fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
		await screen.findByLabelText( 'Site name' );
		connector.readBlueprint.mockResolvedValueOnce( extracted() );
		drop(
			within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByRole( 'button', {
				name: 'Create local site',
			} )
		);
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' ) );
		expect( screen.queryByText( 'remote.example' ) ).not.toBeInTheDocument();
		await submit();
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalled() );
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( {
				blueprint: expect.any( File ),
			} )
		);
		expect( connector.pullSite ).not.toHaveBeenCalled();
	} );

	it( 'preserves edits and a valid Blueprint after a failed replacement', async () => {
		const { connector } = setup( { path: '/?addSite=blank' } );
		await screen.findByLabelText( 'Site name' );
		connector.readBlueprint.mockResolvedValueOnce( extracted() );
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'SYSTEM' ) );
		fireEvent.change( screen.getByLabelText( 'Site name' ), {
			target: { value: 'My Edited Title' },
		} );
		connector.readBlueprint.mockRejectedValueOnce( new Error( 'Invalid ZIP' ) );
		drop(
			within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByRole( 'button', {
				name: 'Create site',
			} )
		);
		expect( await screen.findByText( 'Invalid ZIP' ) ).toBeVisible();
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'My Edited Title' );
		await submit();
		await waitFor( () =>
			expect( connector.createSite ).toHaveBeenCalledWith(
				expect.objectContaining( {
					name: 'My Edited Title',
					blueprint: expect.any( File ),
				} )
			)
		);
	} );

	it( 'ignores a superseded bundle and drops during creation', async () => {
		const { connector } = setup( { path: '/?addSite=blank' } );
		await screen.findByLabelText( 'Site name' );
		let complete!: ( value: ReturnType< typeof extracted > ) => void;
		connector.readBlueprint.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				complete = resolve;
			} )
		);
		const dialog = screen.getByRole( 'dialog', { name: 'Add a WordPress' } );
		drop( dialog );
		connector.readBlueprint.mockResolvedValueOnce( extracted( 'Latest' ) );
		drop( dialog );
		await waitFor( () => expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'Latest' ) );
		await act( async () => complete( extracted( 'Stale' ) ) );
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'Latest' );
		connector.createSite.mockReturnValueOnce( new Promise( () => {} ) );
		await submit();
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		drop( dialog );
		expect( connector.readBlueprint ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'ignores drops outside the modal and loads completed after closure', async () => {
		const { connector } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		drop( window );
		expect( connector.readBlueprint ).not.toHaveBeenCalled();
		let complete!: ( value: ReturnType< typeof extracted > ) => void;
		connector.readBlueprint.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				complete = resolve;
			} )
		);
		drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		await act( async () => complete( extracted() ) );
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
	} );
} );

describe( 'Preview navigation', () => {
	it.each( [ 'New', 'Portfolio' ] )(
		'hides the sidebar on a preview and restores the %s gallery',
		async ( tab ) => {
			setup();
			await screen.findByRole( 'button', { name: 'View Portfolio' } );
			if ( tab === 'Portfolio' ) fireEvent.click( screen.getByRole( 'tab', { name: tab } ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'View Portfolio' } ) );
			await screen.findByRole( 'button', { name: 'Blueprints' } );
			expect( screen.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
			fireEvent.click( screen.getByRole( 'button', { name: 'Blueprints' } ) );
			expect( await screen.findByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
			expect( screen.getByRole( 'tab', { name: tab } ) ).toHaveAttribute( 'aria-selected', 'true' );
		}
	);
} );

it( 'centers category headings and uses New to clear the category', async () => {
	setup();
	await screen.findByRole( 'button', { name: 'Start with Blank site' } );
	fireEvent.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
	expect( await screen.findByRole( 'heading', { name: 'Portfolio' } ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
	const heading = await screen.findByRole( 'heading', { name: 'Gallery' } );
	expect( heading.closest( '[data-slot="panel-header"]' ) ).toHaveAttribute(
		'data-title-align',
		'center'
	);
	expect( screen.queryByRole( 'button', { name: 'Blueprints' } ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
	expect( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) ).toBeVisible();
	expect( screen.getByRole( 'tab', { name: 'New' } ) ).toHaveAttribute( 'aria-selected', 'true' );
	expect( screen.queryByRole( 'button', { name: 'Blueprints' } ) ).not.toBeInTheDocument();
} );

it( 'resolves connect failure telemetry before removing the local record', async () => {
	const { connector, site } = setup();
	connector.connectRemoteSite.mockRejectedValueOnce( new Error( 'Cannot save connection' ) );
	let finishTelemetry: () => void = () => {};
	connector.trackEvent.mockImplementation( async ( event ) => {
		if ( event === TRACKS_EVENTS.SYNC_CONNECT )
			await new Promise< void >( ( resolve ) => {
				finishTelemetry = resolve;
			} );
	} );
	await screen.findByRole( 'button', { name: 'Start with Blank site' } );
	fireEvent.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
	fireEvent.click( await screen.findByRole( 'button', { name: /Remote site/ } ) );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Work locally' } ) );
	await submit();
	await waitFor( () =>
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SYNC_CONNECT,
			{
				success: false,
				sync_type: 'wpcom',
				blog_id: 42,
				failure_reason: 'storage_write',
				num_of_sites: 0,
			},
			site.id
		)
	);
	expect( connector.deleteSite ).not.toHaveBeenCalled();
	await act( async () => finishTelemetry() );
	await waitFor( () => expect( connector.deleteSite ).toHaveBeenCalled() );
} );

function blueprintEvents( connector: ReturnType< typeof createFakeConnector > ) {
	return connector.trackEvent.mock.calls.filter(
		( [ name ] ) =>
			name.startsWith( 'studio_blueprint_' ) || name === TRACKS_EVENTS.BLANK_SITE_SELECTED
	);
}

describe( 'Add site Blueprint Tracks actions', () => {
	it.each( [ false, true ] )(
		'records view, preview and create once with exact props (filtered: %s)',
		async ( filtered ) => {
			const { connector, history, queryClient, user } = setup();
			const card = await screen.findByRole( 'button', { name: 'View Portfolio' } );
			fireEvent.load( screen.getByRole( 'img', { name: 'Portfolio preview' } ) );
			expect( blueprintEvents( connector ) ).toEqual( [] );
			const props = {
				blueprint_slug: portfolio.slug,
				...( filtered ? { use_case: 'portfolio' } : {} ),
			};
			const expected = [];
			if ( filtered ) {
				await user.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
				expected.push( [
					TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED,
					{ use_case: 'portfolio' },
				] );
			}
			await user.click( card );
			expected.push( [ TRACKS_EVENTS.BLUEPRINT_VIEWED, props ] );
			fireEvent.error( await screen.findByRole( 'img', { name: 'Portfolio screenshot' } ) );
			await act( async () => queryClient.invalidateQueries( { queryKey: [ 'blueprints' ] } ) );
			expect( blueprintEvents( connector ) ).toStrictEqual( expected );
			await user.click( screen.getByRole( 'button', { name: 'Preview in browser' } ) );
			expected.push( [
				TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
				{ ...props, placement: 'add_site_blueprint_details' },
			] );
			expect( blueprintEvents( connector ) ).toStrictEqual( expected );
			expect( connector.trackEvent.mock.invocationCallOrder.at( -1 ) ).toBeLessThan(
				connector.openExternalUrl.mock.invocationCallOrder[ 0 ]
			);
			await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );
			expected.push( [
				TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
				{ ...props, placement: 'add_site_blueprint_details' },
			] );
			await created( history );
			expect( blueprintEvents( connector ) ).toStrictEqual( expected );
			expect( connector.trackEvent.mock.invocationCallOrder.at( -1 ) ).toBeLessThan(
				connector.createSite.mock.invocationCallOrder[ 0 ]
			);
		}
	);

	it( 'records a category once and ignores unchanged selections', async () => {
		const { connector, user } = setup();
		await screen.findByRole( 'button', { name: 'View Portfolio' } );
		await user.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
		expect( blueprintEvents( connector ) ).toStrictEqual( [
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'gallery' } ],
		] );
	} );

	it( 'records clearing categories from New and leaves Back and other tabs silent', async () => {
		const { connector, user } = setup();
		await screen.findByRole( 'button', { name: 'View Portfolio' } );
		await user.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
		await user.click( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'New' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Portfolio' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'New' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'Existing site' } ) );
		await user.click( screen.getByRole( 'tab', { name: 'New' } ) );
		expect( blueprintEvents( connector ) ).toStrictEqual( [
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'portfolio' } ],
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'gallery' } ],
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'all' } ],
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'portfolio' } ],
			[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'all' } ],
		] );
	} );

	it( 'records each keyboard activation of Blank site with placement only', async () => {
		const { connector, history, user } = setup();
		await screen.findByRole( 'button', { name: 'Start with Blank site' } );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toHaveFocus()
		);
		await user.keyboard( '{Enter}' );
		await screen.findByLabelText( 'Site name' );
		await user.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		await act( async () => history.push( '/?addSite=create' ) );
		await user.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		expect( blueprintEvents( connector ) ).toStrictEqual( [
			[ TRACKS_EVENTS.BLANK_SITE_SELECTED, { placement: 'add_site_blueprint_gallery' } ],
			[ TRACKS_EVENTS.BLANK_SITE_SELECTED, { placement: 'add_site_blueprint_gallery' } ],
		] );
	} );

	it.each( [ 'taken-folder', 'custom-domain' ] )(
		'records create intent when details open setup (%s)',
		async ( reason ) => {
			const { connector, user } = setup( {
				blueprint:
					reason === 'custom-domain'
						? { ...portfolio, blueprint: { steps: [ { step: 'enableMultisite' } ] } }
						: portfolio,
			} );
			if ( reason === 'taken-folder' )
				connector.generateProposedSitePath.mockResolvedValue( {
					path: '/sites/taken',
					isEmpty: false,
					isWordPress: true,
				} );
			await user.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
			await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );
			await screen.findByLabelText( 'Site name' );
			expect( connector.createSite ).not.toHaveBeenCalled();
			expect( blueprintEvents( connector ) ).toStrictEqual( [
				[ TRACKS_EVENTS.BLUEPRINT_VIEWED, { blueprint_slug: portfolio.slug } ],
				[
					TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
					{ blueprint_slug: portfolio.slug, placement: 'add_site_blueprint_details' },
				],
			] );
		}
	);

	it( 'counts deliberate repeat views and previews without counting Back', async () => {
		const { connector, user } = setup();
		for ( let attempt = 0; attempt < 2; attempt++ ) {
			await user.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
			await user.click( screen.getByRole( 'button', { name: 'Preview in browser' } ) );
			await user.click( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) );
		}
		expect( blueprintEvents( connector ).map( ( [ name ] ) => name ) ).toEqual( [
			TRACKS_EVENTS.BLUEPRINT_VIEWED,
			TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
			TRACKS_EVENTS.BLUEPRINT_VIEWED,
			TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
		] );
	} );

	it.each( [ 'reject', 'pending' ] )(
		'keeps every action working when tracking is %s',
		async ( failure ) => {
			const { connector, history, user } = setup();
			if ( failure === 'reject' )
				connector.trackEvent.mockRejectedValue( new Error( 'Tracks unavailable' ) );
			else connector.trackEvent.mockImplementation( () => new Promise( () => {} ) );
			await screen.findByRole( 'button', { name: 'View Portfolio' } );
			await user.click( screen.getByRole( 'button', { name: 'Start with Blank site' } ) );
			await screen.findByLabelText( 'Site name' );
			await user.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
			await waitFor( () =>
				expect(
					screen.queryByRole( 'dialog', { name: 'Add a WordPress' } )
				).not.toBeInTheDocument()
			);
			await act( async () => history.push( '/?addSite=create' ) );
			await screen.findByRole( 'button', { name: 'View Portfolio' } );
			await user.click( screen.getByRole( 'tab', { name: 'Gallery' } ) );
			await user.click( screen.getByRole( 'tab', { name: 'New' } ) );
			await user.click( screen.getByRole( 'button', { name: 'View Portfolio' } ) );
			await user.click( screen.getByRole( 'button', { name: 'Preview in browser' } ) );
			expect( connector.openExternalUrl ).toHaveBeenCalledOnce();
			await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );
			await created( history );
			expect( blueprintEvents( connector ).map( ( [ name ] ) => name ) ).toEqual( [
				TRACKS_EVENTS.BLANK_SITE_SELECTED,
				TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED,
				TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED,
				TRACKS_EVENTS.BLUEPRINT_VIEWED,
				TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
				TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
			] );
		}
	);

	it( 'uses the selected bundle and records only the public catalog slug and fixed props', async () => {
		const sensitive = {
			...portfolio,
			slug: 'public-catalog-entry',
			title: 'Private title private@example.test',
			excerpt: 'Private excerpt',
			image: 'https://private.example.test/screenshot?token=private-token',
			playground_url: 'https://private.example.test/preview?token=private-token',
			bundle_url: 'https://private.example.test/bundle?token=private-token',
			filePath: '/private/local/blueprint.json',
			blueprint: {
				...portfolio.blueprint,
				login: { username: 'private-user', password: 'private-password' },
			},
		};
		const { connector, history, user } = setup( { blueprint: sensitive } );
		await user.click( await screen.findByRole( 'button', { name: `View ${ sensitive.title }` } ) );
		await user.click( screen.getByRole( 'button', { name: 'Preview in browser' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( sensitive.playground_url );
		await user.click( screen.getByRole( 'button', { name: 'Add site' } ) );
		await created( history );
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( {
				blueprint: {
					librarySlug: sensitive.slug,
					blueprint: sensitive.blueprint,
					bundleUrl: sensitive.bundle_url,
				},
			} )
		);
		expect( blueprintEvents( connector ) ).toStrictEqual( [
			[ TRACKS_EVENTS.BLUEPRINT_VIEWED, { blueprint_slug: sensitive.slug } ],
			[
				TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
				{ blueprint_slug: sensitive.slug, placement: 'add_site_blueprint_details' },
			],
			[
				TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
				{ blueprint_slug: sensitive.slug, placement: 'add_site_blueprint_details' },
			],
		] );
		expect( JSON.stringify( blueprintEvents( connector ) ) ).not.toMatch(
			/private|https?:|filePath|title|email|token|password|username/
		);
	} );
} );

it.each( [ false, true ] )(
	'keeps the current chat and draft when creating a site (instructions: %s)',
	async ( withInstructions ) => {
		if ( withInstructions ) mockNarrowWorkspace();
		const connector = createFakeConnector( {
			sites: [ makeSite( { id: 'existing' } ) ],
			sessions: [
				{
					summary: makeSession( { id: 'current', ownerSiteId: 'existing', title: 'Current chat' } ),
					entries: [],
				},
			],
		} );
		const { history } = renderApp( { connector, path: '/sessions/current' } );
		const composer = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( composer, 'Still typing' );
		composer.focus();
		expect( composer ).toHaveFocus();
		await act( async () => history.push( '/sessions/current?addSite=blank' ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		if ( withInstructions ) {
			fireEvent.change( await within( dialog ).findByRole( 'textbox', { name: 'Instructions' } ), {
				target: { value: 'Create a bakery homepage' },
			} );
		}
		await submit();
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( history.location.pathname ).toBe( '/sessions/current' );
		expect( composer ).toBeInTheDocument();
		await waitFor( () => expect( composer ).toHaveFocus() );
		expect( composerText( composer ) ).toBe( 'Still typing' );
		const action = await screen.findByRole( 'button', {
			name: withInstructions ? 'Open chat' : 'Open site',
		} );
		expect( composer ).toHaveFocus();
		fireEvent.click( action );
		const target = withInstructions
			? '/sessions/' + connector.state.sessions.at( -1 )!.summary.id
			: '/sites/' + connector.state.sites.at( -1 )!.id + '/new';
		await waitFor( () => expect( history.location.pathname ).toBe( target ) );
		if ( withInstructions ) {
			await waitFor( () => expect( composer ).not.toBeInTheDocument() );
			expect(
				await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } )
			).toBeVisible();
		}
	}
);

it( 'waits for the setup chat before announcing site creation', async () => {
	const { connector } = setup( {
		sites: [ makeSite( { id: 'existing' } ) ],
		path: '/sites/existing/new?addSite=blank',
	} );
	const gate = deferred< void >();
	connector.setSessionProvider.mockReturnValueOnce( gate.promise );
	fireEvent.change( await screen.findByRole( 'textbox', { name: 'Instructions' } ), {
		target: { value: 'Create a bakery homepage' },
	} );
	await submit();
	await waitFor( () => expect( connector.setSessionProvider ).toHaveBeenCalledOnce() );
	expect( getVisibleToasts().some( ( item ) => item.title === 'Site created: New site' ) ).toBe(
		false
	);
	await act( async () => gate.resolve() );
	const notice = await screen.findByRole( 'dialog', { name: 'Site created: New site' } );
	expect( within( notice ).getByRole( 'button', { name: 'Open chat' } ) ).toBeVisible();
} );

it( 'sends the initial brief exactly once after Add site closes', async () => {
	const { connector, history, site } = setup( {
		sites: [ makeSite( { id: 'existing' } ) ],
		path: '/sites/existing/new?addSite=blank',
		strict: true,
	} );
	const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );

	const gate = deferred< SiteDetails >();
	connector.createSite.mockReturnValueOnce( gate.promise );
	fireEvent.change( await within( dialog ).findByRole( 'textbox', { name: 'Instructions' } ), {
		target: { value: 'Create a bakery homepage' },
	} );
	await submit();
	await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close Add a WordPress' } ) );
	await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
	const composer = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
	setComposerText( composer, 'Keep this draft' );
	composer.focus();
	await act( async () => {
		connector.state.sites.push( site );
		gate.resolve( site );
	} );
	await waitFor( () =>
		expect( connector.continueSession ).toHaveBeenCalledExactlyOnceWith(
			expect.any( String ),
			'Create a bakery homepage',
			expect.anything()
		)
	);
	expect( history.location.pathname ).toEqual( '/sites/existing/new' );
	expect( composer ).toHaveFocus();
	expect( composerText( composer ) ).toBe( 'Keep this draft' );
} );
it( 'accepts a second Blueprint while a dismissed creation is pending', async () => {
	const path = '/sites/existing/new?addSite=create';
	const { connector, history, site } = setup( { sites: [ makeSite( { id: 'existing' } ) ], path } );
	const gate = deferred< SiteDetails >();
	connector.createSite.mockReturnValueOnce( gate.promise );
	await useBlueprint();
	await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
	);
	await act( async () => {
		history.push( path );
	} );
	fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
	const button = await within(
		screen.getByRole( 'dialog', { name: 'Add a WordPress' } )
	).findByRole( 'button', { name: 'Add site' } );
	expect( button ).not.toHaveAttribute( 'aria-disabled', 'true' );
	fireEvent.click( button );
	await waitFor( () => expect( connector.createSite ).toHaveBeenCalledTimes( 2 ) );
	expect(
		connector.trackEvent.mock.calls.filter(
			( [ type ] ) => type === TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT
		)
	).toHaveLength( 2 );
	await act( async () => {
		connector.state.sites.push( site );
		gate.resolve( site );
	} );
} );
it( 'appends the new site to the latest sidebar pins after dismissal', async () => {
	const { connector, site, queryClient } = setup( {
		sites: [ makeSite( { id: 'existing' } ) ],
		path: '/sites/existing/new?addSite=create&pin=true',
	} );
	const gate = deferred< SiteDetails >();
	connector.createSite.mockReturnValueOnce( gate.promise );
	await useBlueprint();
	await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
	);
	await act( async () => {
		await connector.setUserPreferences( { sidebarPins: [ 'site:existing' ] } );
		await queryClient.invalidateQueries( { queryKey: [ 'user-preferences' ] } );
	} );
	expect( connector.state.preferences.sidebarPins ).toEqual( [ 'site:existing' ] );
	await act( async () => {
		connector.state.sites.push( site );
		gate.resolve( site );
	} );
	await waitFor( () =>
		expect( connector.state.preferences.sidebarPins ).toEqual( [
			'site:existing',
			'site:' + site.id,
		] )
	);
} );

it( 'reports a background Blueprint folder validation failure', async () => {
	const { connector } = setup( {
		sites: [ makeSite( { id: 'existing' } ) ],
		path: '/sites/existing/new?addSite=create',
	} );

	const gate = deferred< Awaited< ReturnType< typeof connector.generateProposedSitePath > > >();
	connector.generateProposedSitePath.mockReturnValueOnce( gate.promise );
	await useBlueprint();
	await waitFor( () => expect( connector.generateProposedSitePath ).toHaveBeenCalled() );
	fireEvent.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
	);
	await act( async () =>
		gate.resolve( { path: '/occupied', isEmpty: false, isWordPress: true, isNameTooLong: false } )
	);
	await waitFor( () => expect( connector.comparePaths ).toHaveBeenCalled() );
	expect( connector.createSite ).not.toHaveBeenCalled();
	await waitFor( () =>
		expect( getVisibleToasts() ).toContainEqual(
			expect.objectContaining( {
				title: 'Couldn’t add the Blueprint',
				description: expect.stringContaining( 'empty folder' ),
			} )
		)
	);
} );

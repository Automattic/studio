import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { remoteSitesQueryKey } from '@/data/queries/use-remote-sites';
import { siteThumbnailQueryKey } from '@/data/queries/use-site-thumbnail';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import { SITE_CONVERSATIONS_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { rememberVisit } from '@/features/sidebar/last-visited';
import { deferred } from '@/test/deferred';
import type { SiteAgent } from '@studio/providers';
import {
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
	type FakeConnectorInitialState,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Connector, UserPreferences } from '@/data/core';
import type { SyncActivity } from '@/data/sync-activity';

const mySite = makeSite( { id: 'one', name: 'My site', path: '/sites/my-site' } );
const runningSite = makeSite( {
	id: 'two',
	name: 'Running site',
	path: '/sites/running',
	running: true,
} );

function chat( id: string, updatedAt: string, archived?: boolean ) {
	return {
		summary: makeSession( {
			id,
			firstPrompt: `Prompt of ${ id }`,
			ownerSiteId: 'one',
			ownerSitePath: '/sites/my-site',
			updatedAt,
			archived,
		} ),
		entries: [],
	};
}

async function setup( {
	path = '/sites/two',
	queryClient,
	methods,
	...state
}: FakeConnectorInitialState & {
	path?: string;
	queryClient?: QueryClient;
	methods?: Parameters< typeof createFakeConnector >[ 1 ];
} = {} ) {
	const connector = createFakeConnector(
		{
			sites: [ mySite, runningSite ],
			...state,
			preferences: { autoCollapseSites: false, ...state.preferences },
		},
		methods
	);
	return settled( renderApp( { connector, path, queryClient } ), path );
}

async function settled< T extends ReturnType< typeof renderApp > >( view: T, path: string ) {
	await waitFor( () => expect( view.history.location.pathname ).toBe( path ) );
	await screen.findByRole( 'button', { name: 'Site menu' } );
	return view;
}

const siteButton = async ( name: string ) =>
	within( await screen.findByRole( 'group', { name: 'Sites' } ) ).findByRole( 'button', { name } );
const siteRow = async ( name: string ) => ( await siteButton( name ) ).closest( 'li' )!;

async function openIn( name: string ) {
	fireEvent.contextMenu( await siteButton( name ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Open in' } ) );
}

function pointer( type: string, clientY: number ) {
	const event = new MouseEvent( type, { bubbles: true, cancelable: true, clientX: 16, clientY } );
	Object.defineProperty( event, 'pointerId', { value: 1 } );
	return event;
}

function stackRows( buttons: HTMLElement[] ) {
	return buttons.map( ( button, index ) => {
		const row = button.closest< HTMLElement >( '[data-reorder-id]' )!;
		vi.spyOn( row, 'getBoundingClientRect' ).mockReturnValue(
			new DOMRect( 8, index * 35, 272, 34 )
		);
		return row;
	} );
}

function drag( row: HTMLElement, toY: number ) {
	fireEvent( row, pointer( 'pointerdown', 10 ) );
	fireEvent( window, pointer( 'pointermove', toY ) );
}

function pointAt( element: HTMLElement ) {
	const original = Object.getOwnPropertyDescriptor( document, 'elementFromPoint' );
	Object.defineProperty( document, 'elementFromPoint', {
		configurable: true,
		value: () => element,
	} );
	return () => {
		if ( original ) Object.defineProperty( document, 'elementFromPoint', original );
		else Reflect.deleteProperty( document, 'elementFromPoint' );
	};
}

const ago = ( days: number ) => new Date( Date.now() - days * 86_400_000 ).toISOString();

beforeEach( () => localStorage.clear() );

function liveCopy( liveName = 'North Studio', connected = true, agents?: SiteAgent[] ) {
	const live = {
		id: 41,
		name: liveName,
		url: 'https://north.example',
		syncSupport: 'syncable',
		agents,
	} as const;
	return {
		listAccountSites: async ( provider ) => ( provider === 'wpcom' ? ( [ live ] as never ) : [] ),
		getRemoteSites: async ( provider ) =>
			provider === 'wpcom' && connected
				? ( [
						{
							...live,
							localSiteId: mySite.id,
							lastPushTimestamp: null,
							lastPullTimestamp: null,
						},
				  ] as never )
				: [],
	} satisfies Parameters< typeof createFakeConnector >[ 1 ];
}

const northOrganization = { name: 'North team', sites: [] as string[] };
const readNorthOrganization: Connector[ 'runSitesAction' ] = async ( _provider, action, input ) =>
	action === 'getOrganization' && input?.site === '41' ? northOrganization : null;

describe( 'sidebar organizations', () => {
	const helper = { id: 'helper', name: 'Site helper' };
	const group = ( name: string ) => within( screen.getByRole( 'group', { name } ) );
	const switcher = ( name: string ) =>
		screen.getByRole( 'button', { name: `Organization: ${ name }`, expanded: false } );

	it.each( [ false ] )(
		'names the personal organization only with Multiplayer (%s)',
		async ( multiplayer ) => {
			await setup( {
				user: multiplayer ? null : TEST_USER,
				preferences: { multiplayer },
				methods: multiplayer ? {} : liveCopy( 'North site', true, [ helper ] ),
			} );
			expect( await siteButton( 'My site' ) ).toBeVisible();
			expect( await siteButton( 'Running site' ) ).toBeVisible();
			if ( multiplayer ) {
				expect( switcher( 'My organization' ) ).toBeVisible();
			} else {
				expect( await siteButton( 'North site' ) ).toBeVisible();
				expect(
					screen.queryByRole( 'button', { name: /^Organization:/ } )
				).not.toBeInTheDocument();
				expect( screen.queryByText( 'My organization' ) ).not.toBeInTheDocument();
			}
		}
	);

	it( 'lists the person and bots on this computer even without another organization', async () => {
		const { user } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: { getOrganizationBots: async () => [ { id: 'helper', name: 'Helper' } ] },
		} );
		const trigger = switcher( TEST_USER.displayName );
		await user.click( trigger );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( menu.getAllByRole( 'menuitem' ) ).toHaveLength( 1 );
		await user.click( menu.getByRole( 'menuitem', { name: 'Members' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Members' } ) );
		expect( await dialog.findByText( TEST_USER.displayName ) ).toBeVisible();
		expect( dialog.getByText( 'Helper' ) ).toBeVisible();
		expect( dialog.getByText( 'Bot' ) ).toBeVisible();
		expect( dialog.getAllByRole( 'button' ) ).toEqual( [
			dialog.getByRole( 'button', { name: 'Close' } ),
		] );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( trigger ).toHaveFocus() );
	} );

	it( 'names the personal organization and lists its sites when signed out', async () => {
		await setup( { user: null, preferences: { multiplayer: true } } );
		expect( await siteButton( 'My site' ) ).toBeVisible();
		expect( await siteButton( 'Running site' ) ).toBeVisible();
		expect( switcher( 'My organization' ) ).toBeVisible();
	} );

	it( 'keeps a live site with a bot but no organization in the personal site list only', async () => {
		const { user } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: { ...liveCopy( 'North site', false, [ helper ] ), runSitesAction: async () => null },
		} );
		expect( await siteButton( 'North site' ) ).toBeVisible();
		await user.click( switcher( TEST_USER.displayName ) );
		const menu = within( await screen.findByRole( 'menu' ) );
		expect( await menu.findByRole( 'menuitem', { name: 'New organization' } ) ).toBeVisible();
		expect( menu.queryByRole( 'menuitem', { name: 'Edit organization' } ) ).not.toBeInTheDocument();
	} );

	async function manageOrganization(
		initial: typeof northOrganization | null,
		{ beforeWrite, refuse }: { beforeWrite?: Promise< void >; refuse?: boolean } = {}
	) {
		let saved = initial;
		const methods = liveCopy( 'North site', false, [ helper ] );
		const view = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...methods,
				listAccountSites: async ( provider ) => {
					const sites: object[] = await methods.listAccountSites( provider );
					return sites.length
						? ( [
								...sites,
								{
									...sites[ 0 ],
									id: 42,
									name: 'East site',
									url: 'http://east.example/',
									agents: [],
								},
								{
									...sites[ 0 ],
									id: 43,
									name: 'South site',
									url: 'https://south.example',
									syncSupport: 'missing-permissions',
									hostingFeatures: true,
								},
						  ] as never )
						: [];
				},
				runSitesAction: async ( _provider, action, input ) => {
					if ( action === 'getOrganization' ) return input?.site === '41' ? saved : null;
					if ( action !== 'updateOrganization' ) return null;
					await beforeWrite;
					if ( refuse )
						throw new Error( 'Only an administrator of this site can change its organization.' );
					saved =
						input?.organization === 'null'
							? null
							: { name: input!.name, sites: JSON.parse( input!.sites ) };
					return saved;
				},
			},
		} );
		await view.user.click( switcher( TEST_USER.displayName ) );
		if ( initial ) {
			await view.user.click( await screen.findByRole( 'menuitem', { name: initial.name } ) );
			await view.user.click( switcher( initial.name ) );
		}
		const title = initial ? 'Edit organization' : 'New organization';
		await view.user.click( await screen.findByRole( 'menuitem', { name: title } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: title } ) );
		return {
			...view,
			dialog,
			name: dialog.getByRole( 'textbox', { name: 'Name' } ),
			save: dialog.getByRole( 'button', { name: 'Save' } ),
		};
	}

	it( 'creates and selects an organization on an eligible home', async () => {
		const write = deferred< void >();
		const { user, connector, dialog, name, save } = await manageOrganization( null, {
			beforeWrite: write.promise,
		} );
		expect( save ).toBeDisabled();
		await user.type( name, 'North team' );
		expect( save ).toBeDisabled();
		await user.click( dialog.getByRole( 'combobox', { name: 'Home' } ) );
		const list = within( await screen.findByRole( 'listbox' ) );
		expect( list.getAllByRole( 'option' ) ).toHaveLength( 1 );
		await user.click( list.getByRole( 'option', { name: 'North site' } ) );
		expect( dialog.queryByRole( 'checkbox', { name: 'North site' } ) ).not.toBeInTheDocument();
		await user.click( dialog.getByRole( 'checkbox', { name: 'East site' } ) );
		connector.runSitesAction.mockClear();
		await user.click( save );
		expect( save ).toHaveAttribute( 'aria-busy', 'true' );
		await user.click( save );
		expect( connector.runSitesAction ).toHaveBeenCalledTimes( 1 );
		write.resolve();
		await waitFor( () => expect( switcher( 'North team' ) ).toBeVisible() );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'getOrganization', {
			site: '41',
		} );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'updateOrganization', {
			site: '41',
			name: 'North team',
			sites: '["http://east.example/"]',
		} );
	} );

	it( 'keeps unseen sites while editing the name and visible sites', async () => {
		const { user, connector, dialog, name, save } = await manageOrganization( {
			...northOrganization,
			sites: [ 'https://east.example', 'https://unseen.example' ],
		} );
		expect( dialog.queryByRole( 'combobox', { name: 'Home' } ) ).not.toBeInTheDocument();
		const east = dialog.getByRole( 'checkbox', { name: 'East site' } );
		expect( east ).toBeChecked();
		await user.click( east );
		await user.clear( name );
		await user.type( name, 'North renamed' );
		await user.click( save );
		await waitFor( () => expect( switcher( 'North renamed' ) ).toBeVisible() );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'updateOrganization', {
			site: '41',
			name: 'North renamed',
			sites: '["https://unseen.example"]',
		} );
	} );

	it( 'shows a refusal and keeps the draft', async () => {
		const { user, dialog, name, save } = await manageOrganization( northOrganization, {
			refuse: true,
		} );
		await user.type( name, ' draft' );
		const east = dialog.getByRole( 'checkbox', { name: 'East site' } );
		await user.click( east );
		await user.click( save );
		expect( await dialog.findByRole( 'alert' ) ).toHaveTextContent(
			'Only an administrator of this site can change its organization.'
		);
		expect( name ).toHaveValue( 'North team draft' );
		expect( east ).toBeChecked();
		expect( save ).toBeEnabled();
	} );

	it( 'asks before deleting and goes back to the personal organization', async () => {
		const { user, connector, dialog } = await manageOrganization( northOrganization );
		await user.click( dialog.getByRole( 'button', { name: 'Delete organization' } ) );
		const confirmation = within(
			await screen.findByRole( 'alertdialog', { name: 'Delete organization?' } )
		);
		expect( confirmation.getByText( 'The sites, bots and conversations stay.' ) ).toBeVisible();
		expect( connector.runSitesAction ).not.toHaveBeenCalledWith(
			'wpcom',
			'updateOrganization',
			expect.anything()
		);
		await user.click( confirmation.getByRole( 'button', { name: 'Delete' } ) );
		await waitFor( () => expect( switcher( TEST_USER.displayName ) ).toBeVisible() );
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'updateOrganization', {
			site: '41',
			organization: 'null',
		} );
	} );

	it( 'shows the home and listed live sites in an organization, but not unrelated sites', async () => {
		const methods = liveCopy( 'North site', true, [ helper ] );
		const { user } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...methods,
				listAccountSites: async ( provider ) => {
					const sites: object[] = await methods.listAccountSites( provider );
					return sites.flatMap( ( site ) => [
						site,
						{ ...site, id: 42, name: 'East site', url: 'http://east.example/', agents: [] },
						{ ...site, id: 43, name: 'South site', url: 'https://south.example', agents: [] },
					] ) as never;
				},
				getRemoteSites: async ( provider ) => {
					const connections: object[] = await methods.getRemoteSites( provider );
					return connections.map( ( connection ) => ( {
						...connection,
						id: 42,
						name: 'East site',
						url: 'http://east.example/',
						agents: [],
					} ) ) as never;
				},
				runSitesAction: async ( _provider, action, input ) =>
					action === 'getOrganization' && input?.site === '41'
						? { ...northOrganization, sites: [ 'https://east.example' ] }
						: null,
			},
		} );
		expect( await siteButton( 'South site' ) ).toBeVisible();
		await user.click( switcher( TEST_USER.displayName ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'North team' } ) );
		expect( switcher( 'North team' ) ).toHaveTextContent( 'North team' );
		expect( await siteButton( 'North site' ) ).toBeVisible();
		expect( await siteButton( 'East site' ) ).toBeVisible();
		expect( await siteButton( 'My site' ) ).toBeVisible();
		expect(
			group( 'Sites' ).queryByRole( 'button', { name: 'South site' } )
		).not.toBeInTheDocument();
	} );

	it( 'switches organizations without navigating, restores the choice and reveals an outside chat', async () => {
		const siteChat = ( id: string, ownerSiteId: string ) => ( {
			summary: makeSession( { id, ownerSiteId, firstPrompt: id, updatedAt: ago( 0 ) } ),
			entries: [],
		} );
		const options = {
			path: '/sites/one',
			user: TEST_USER,
			preferences: { multiplayer: true, sidebarPins: [ 'chat:Live pin', 'chat:Outside pin' ] },
			sessions: [
				siteChat( 'Live pin', 'wpcom:41' ),
				siteChat( 'Outside pin', 'two' ),
				siteChat( 'Local recent', 'one' ),
				siteChat( 'Outside recent', 'two' ),
			],
			methods: {
				...liveCopy( 'North site', true, [ helper ] ),
				runSitesAction: readNorthOrganization,
			},
		};
		const view = await setup( options );
		expect( await siteButton( 'Running site' ) ).toBeVisible();
		expect( group( 'Pinned' ).getByRole( 'button', { name: 'Outside pin' } ) ).toBeVisible();
		const trigger = switcher( TEST_USER.displayName );
		trigger.focus();
		await view.user.keyboard( '{Enter}' );
		const option = await screen.findByRole( 'menuitem', { name: 'North team' } );
		const members = screen.getByRole( 'menuitem', { name: 'Members' } );
		await waitFor( () => expect( members ).toHaveFocus() );
		await view.user.keyboard( '{End}' );
		await waitFor( () => expect( option ).toHaveFocus() );
		await view.user.keyboard( '{Enter}' );
		expect( view.history.location.pathname ).toBe( '/sites/one' );
		const expectLiveScope = async () => {
			expect( await siteButton( 'North site' ) ).toBeVisible();
			expect( await siteButton( 'My site' ) ).toBeVisible();
			expect(
				group( 'Sites' ).queryByRole( 'button', { name: 'Running site' } )
			).not.toBeInTheDocument();
			expect( group( 'Pinned' ).getByRole( 'button', { name: 'Live pin' } ) ).toBeVisible();
			expect(
				group( 'Pinned' ).queryByRole( 'button', { name: 'Outside pin' } )
			).not.toBeInTheDocument();
			expect( screen.queryByRole( 'group', { name: 'Recent' } ) ).not.toBeInTheDocument();
		};
		await expectLiveScope();
		view.unmount();
		const organization = deferred< typeof northOrganization >();
		const restarted = await setup( {
			...options,
			methods: {
				...options.methods,
				runSitesAction: async ( _provider, action ) =>
					action === 'getOrganization' ? organization.promise : null,
			},
		} );
		expect( await siteButton( 'North site' ) ).toBeVisible();
		expect( switcher( TEST_USER.displayName ) ).toBeVisible();
		organization.resolve( northOrganization );
		await waitFor( () => expect( switcher( 'North team' ) ).toBeVisible() );
		await expectLiveScope();
		await act( () => restarted.history.push( '/sessions/Outside%20recent' ) );
		await waitFor( () => expect( switcher( TEST_USER.displayName ) ).toBeVisible() );
		expect( await siteButton( 'Running site' ) ).toBeVisible();
		expect(
			await screen.findByRole( 'button', { name: 'Outside recent', current: 'page' } )
		).toBeVisible();
	} );

	it( 'falls back to the personal organization when the selected site disappears', async () => {
		const options = { user: TEST_USER, preferences: { multiplayer: true } };
		const view = await setup( {
			...options,
			methods: {
				...liveCopy( 'North site', true, [ helper ] ),
				runSitesAction: readNorthOrganization,
			},
		} );
		await view.user.click( switcher( TEST_USER.displayName ) );
		await view.user.click( await screen.findByRole( 'menuitem', { name: 'North team' } ) );
		expect( switcher( 'North team' ) ).toBeVisible();
		view.unmount();
		await setup( options );
		expect( switcher( TEST_USER.displayName ) ).toBeVisible();
		expect( await siteButton( 'Running site' ) ).toBeVisible();
	} );

	it( 'checks for mentions outside the selected organization', async () => {
		const { listAccountSites } = liveCopy( 'North site', true, [ helper ] );
		const { user, connector, queryClient } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North site', true, [ helper ] ),
				listAccountSites: async ( provider ) => {
					const sites: object[] = await listAccountSites( provider );
					return sites.flatMap( ( site ) => [
						site,
						{ ...site, id: 42, name: 'South site', url: 'https://south.example' },
					] ) as never;
				},
				runSitesAction: async ( provider, action, input ) =>
					action === 'listMentions' ? [] : readNorthOrganization( provider, action, input ),
			},
		} );
		await user.click( switcher( TEST_USER.displayName ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'North team' } ) );
		expect( screen.queryByRole( 'button', { name: 'South site' } ) ).not.toBeInTheDocument();
		connector.runSitesAction.mockClear();
		await act( () =>
			queryClient.refetchQueries( {
				predicate: ( { queryKey } ) => queryKey.includes( 'mentions' ),
				type: 'active',
			} )
		);
		expect(
			connector.runSitesAction.mock.calls
				.filter( ( [ , action ] ) => action === 'listMentions' )
				.map( ( [ , , input ] ) => input?.site )
		).toEqual( [ '41', '42' ] );
	} );

	it( 'forwards SSH bot replies to desktop alerts with the sidebar hidden', async () => {
		const ssh = {
			id: 'deploy@example.com:/srv/site',
			name: 'SSH site',
			url: 'https://example.com',
			contentDir: '/srv/site/wp-content',
			agents: [ helper ],
		};
		const notifySiteMentions = vi.fn( async () => {} );
		const { connector, queryClient } = await setup( {
			user: null,
			preferences: { multiplayer: true },
			methods: {
				listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ ssh ] : [] ),
				notifySiteMentions,
			},
		} );
		await waitFor( () =>
			expect( connector.listSiteConversations ).toHaveBeenCalledWith( 'ssh', ssh.id, helper.id )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide sidebar' } ) );
		const finishedReply = { messageId: 'reply', createdAt: ago( 0 ), preview: 'Build ready.' };
		connector.listSiteConversations.mockResolvedValue( [ { id: 'chat', finishedReply } ] );
		await act( () =>
			queryClient.refetchQueries( {
				predicate: ( { queryKey } ) =>
					queryKey.includes( `ssh:${ ssh.id }` ) && queryKey.includes( 'list' ),
				type: 'active',
			} )
		);
		expect( notifySiteMentions ).toHaveBeenCalledWith(
			expect.objectContaining( {
				siteId: `ssh:${ ssh.id }`,
				account: null,
				replies: [
					{
						...finishedReply,
						conversationId: 'chat',
						author: { displayName: helper.name, agentSlug: helper.id },
						unseen: true,
					},
				],
			} )
		);
	} );

	it( 'checks followed thread replies with the sidebar hidden, without fetching transcripts', async () => {
		const ssh = {
			id: 'deploy@example.com:/srv/site',
			name: 'SSH site',
			url: 'https://example.com',
			contentDir: '/srv/site/wp-content',
			hasChannels: true,
		};
		const siteId = `ssh:${ ssh.id }`;
		const notifySiteMentions = vi.fn< NonNullable< Connector[ 'notifySiteMentions' ] > >(
			async () => {}
		);
		const thread = ( id: string, minute: number, messageId?: string ) => {
			const updatedAt = `2026-12-22T21:${ minute }:00Z`;
			return {
				id,
				updatedAt,
				...( messageId && {
					finishedReply: { messageId, createdAt: updatedAt, preview: 'Done.', agentId: helper.id },
				} ),
			};
		};
		let threads = [ thread( 'history', 30, 'old' ), thread( 'working', 30 ) ];
		const queryClient = new QueryClient();
		const { connector } = await setup( {
			queryClient,
			user: null,
			preferences: { multiplayer: true },
			methods: {
				listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ ssh ] : [] ),
				runSitesAction: async ( _provider, action ) =>
					action === 'listChannels'
						? {
								channels: [ { id: '1', name: 'Builds', mainConversationId: null, threads } ],
								addedThreads: [],
						  }
						: null,
				notifySiteMentions,
			},
		} );
		const channelKey = [ ...SITE_CONVERSATIONS_QUERY_KEY, siteId, 'channels' ];
		await waitFor( () => expect( queryClient.getQueryData( channelKey ) ).toBeDefined() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide sidebar' } ) );
		const alerts = async ( ...next: typeof threads ) => {
			threads = next;
			notifySiteMentions.mockClear();
			await act( () =>
				queryClient.refetchQueries( { queryKey: channelKey, exact: true, type: 'active' } )
			);
			return notifySiteMentions.mock.calls.flatMap( ( [ batch ] ) =>
				( batch.threadReplies ?? [] ).map( ( { conversationId, messageId } ) => [
					conversationId,
					messageId,
				] )
			);
		};
		const history = thread( 'history', 30, 'old' );
		expect( await alerts( history, thread( 'working', 31 ) ) ).toEqual( [] );
		const done = thread( 'working', 32, 'new' );
		expect( await alerts( history, done ) ).toEqual( [ [ 'working', 'new' ] ] );
		// A thread started since the last list alerts, and an older one just followed doesn't.
		const started = thread( 'started', 33, 'first' );
		expect( await alerts( history, done, started, thread( 'older', 29, 'past' ) ) ).toEqual( [
			[ 'started', 'first' ],
		] );
		expect( await alerts( history, done, started ) ).toEqual( [] );
		expect(
			connector.runSitesAction.mock.calls.filter(
				( [ , action ] ) => action === 'readChannelConversation'
			)
		).toEqual( [] );
	} );

	it( 'drops a site reached only through channels when Multiplayer is turned off', async () => {
		const { user, history } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true, experimentalFeatures: { multiplayer: true } },
			methods: {
				listAccountSites: async ( provider ) =>
					( provider === 'wpcom'
						? [
								{
									id: 41,
									name: 'North site',
									url: 'https://north.example',
									syncSupport: 'missing-permissions',
									hasChannels: true,
								},
						  ]
						: [] ) as never,
			},
		} );
		await siteButton( 'North site' );
		await act( () => history.push( '?settings=general' ) );
		await user.click( await screen.findByRole( 'switch', { name: 'Multiplayer mode' } ) );
		await waitFor( () => expect( screen.queryByText( 'North site' ) ).not.toBeInTheDocument() );
	} );
} );

describe( 'Sites workspace', () => {
	const openSites = async ( user: Awaited< ReturnType< typeof setup > >[ 'user' ] ) => {
		await user.click( screen.getByRole( 'button', { name: 'Site list options' } ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Manage sites' } ) );
	};

	it( 'opens from the sidebar, follows the organization, and opens a connected site', async () => {
		const options = {
			user: TEST_USER,
			methods: {
				...liveCopy( 'North site', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: readNorthOrganization,
			},
			preferences: { multiplayer: true },
		};
		const view = await setup( options );
		await openSites( view.user );
		const sites = within( await screen.findByRole( 'region', { name: 'Sites' } ) );
		const pair = await sites.findByRole( 'button', {
			name: 'North site',
			description: 'Live and Local',
		} );
		expect( sites.getAllByRole( 'listitem' ) ).toHaveLength( 2 );
		expect(
			sites.getByRole( 'button', { name: 'Running site', description: 'Local' } )
		).toBeVisible();
		await view.user.click(
			screen.getByRole( 'button', { name: `Organization: ${ TEST_USER.displayName }` } )
		);
		await view.user.click( await screen.findByRole( 'menuitem', { name: 'North team' } ) );
		expect( sites.getAllByRole( 'listitem' ) ).toHaveLength( 1 );

		fireEvent.contextMenu( pair );
		expect( await screen.findByRole( 'menuitem', { name: 'Open in Browser' } ) ).toBeVisible();
		await view.user.keyboard( '{Escape}' );
		pair.focus();
		await view.user.tab();
		expect( sites.getByRole( 'button', { name: 'Actions for North site' } ) ).toHaveFocus();
		await view.user.keyboard( '{Enter}' );
		expect( await screen.findByRole( 'menuitem', { name: 'Rename' } ) ).toBeVisible();
		await view.user.keyboard( '{Escape}' );
		await view.user.click( pair );
		await waitFor( () =>
			expect( decodeURIComponent( view.history.location.pathname ) ).toBe( '/sites/wpcom:41' )
		);

		const navigation = () =>
			within( screen.getByRole( 'main' ) ).getByRole( 'group', { name: 'Workspace navigation' } );
		await view.user.click( within( navigation() ).getByRole( 'button', { name: 'Back' } ) );
		expect( await screen.findByRole( 'heading', { name: 'Sites' } ) ).toBeVisible();
		await view.user.click( within( navigation() ).getByRole( 'button', { name: 'Forward' } ) );
		await waitFor( () =>
			expect( decodeURIComponent( view.history.location.pathname ) ).toBe( '/sites/wpcom:41' )
		);
		await openSites( view.user );
		await screen.findByRole( 'heading', { name: 'Sites' } );
		view.unmount();
		renderApp( { connector: view.connector, path: '/' } );
		expect(
			await screen.findByRole( 'button', { name: 'North site', description: 'Live and Local' } )
		).toBeVisible();
	} );

	it( 'filters a long list and opens the existing Add site dialog', async () => {
		const { user } = await setup( {
			sites: [
				mySite,
				runningSite,
				...[ 'Alpha', 'Beta', 'Gamma' ].map( ( name ) => makeSite( { id: name, name } ) ),
			],
			preferences: { multiplayer: true },
		} );
		await openSites( user );
		const sites = within( await screen.findByRole( 'region', { name: 'Sites' } ) );
		await user.type( await sites.findByRole( 'searchbox', { name: 'Search sites' } ), 'alpha' );
		expect( sites.getAllByRole( 'listitem' ) ).toHaveLength( 1 );
		expect( sites.getByRole( 'button', { name: 'Alpha' } ) ).toBeVisible();
		await user.click( sites.getByRole( 'button', { name: 'Add site' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
	} );

	it( 'does not open the workspace directly with Multiplayer off', async () => {
		const connector = createFakeConnector( { sites: [ mySite ] } );
		const { history } = renderApp( { connector, path: '/workspace/sites' } );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sites/one/new' ) );
		expect( screen.queryByRole( 'link', { name: 'Sites' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'heading', { name: 'Sites' } ) ).not.toBeInTheDocument();
	} );
} );

describe( 'sidebar site list', () => {
	it.each( [
		{
			case: 'Multiplayer off',
			liveName: 'North Studio',
			connected: true,
			multiplayer: false,
			pinned: false,
			grouped: false,
		},
	] )(
		'lists the right rows for $case',
		async ( { liveName, connected, multiplayer, pinned, grouped } ) => {
			const { connector } = await setup( {
				user: TEST_USER,
				methods: liveCopy( liveName, connected ),
				preferences: { multiplayer, sidebarPins: pinned ? [ 'site:one' ] : [] },
			} );
			if ( grouped ) {
				expect( await siteButton( liveName ) ).toHaveAttribute( 'aria-expanded', 'false' );
				expect( screen.queryByRole( 'button', { name: 'My site' } ) ).not.toBeInTheDocument();
			} else if ( liveName === 'My site' ) {
				const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
				expect( await sites.findAllByRole( 'button', { name: 'My site' } ) ).toHaveLength( 2 );
			} else {
				expect( await siteButton( liveName ) ).not.toHaveAttribute( 'aria-expanded' );
				if ( pinned ) {
					const pins = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
					expect( pins.getByRole( 'button', { name: 'My site' } ) ).toBeVisible();
					expect( await pins.findByText( 'Local' ) ).toBeVisible();
				} else {
					expect( await siteButton( 'My site' ) ).toBeVisible();
				}
			}
			if ( multiplayer ) expect( connector.getRemoteSites ).toHaveBeenCalledWith( 'wpcom' );
			else
				expect(
					connector.getRemoteSites.mock.calls.filter( ( call ) => call.length === 1 )
				).toEqual( [] );
		}
	);

	it.each( [
		{ groupName: 'Sites', connected: true, preferences: {} },
		{ groupName: 'Sites', connected: false, preferences: {} },
		{
			groupName: 'Pinned',
			connected: true,
			preferences: { sidebarPins: [ 'site:one' ] },
		},
		{
			groupName: 'Clients',
			connected: true,
			preferences: { sidebarSections: [ { id: 'clients', name: 'Clients', siteIds: [ 'one' ] } ] },
		},
	] )(
		'lists Local in $groupName and Live in Sites (connected: $connected)',
		async ( { groupName, connected, preferences } ) => {
			const { connector } = await setup( {
				user: TEST_USER,
				methods: liveCopy( 'My site', connected ),
				preferences: { multiplayer: true, ...preferences },
			} );
			const group = within( await screen.findByRole( 'group', { name: groupName } ) );
			const sites = within( await screen.findByRole( 'group', { name: 'Sites' } ) );
			await waitFor( () => {
				expect(
					group
						.getAllByRole( 'button', { name: 'My site' } )
						.find( ( button ) => button.getAttribute( 'aria-description' ) === 'Local site' )
				).toBeVisible();
				expect(
					sites
						.getAllByRole( 'button', { name: 'My site' } )
						.find( ( button ) => button.getAttribute( 'aria-description' ) === 'Live' )
				).toBeVisible();
			} );
			expect( group.getByText( 'Local' ) ).toBeVisible();
			expect( sites.getByText( 'Live' ) ).toBeVisible();
			expect( connector.getRemoteSites ).toHaveBeenCalledWith( 'wpcom' );
		}
	);

	it( 'keeps separate rows while connections load and if refreshing fails', async () => {
		const methods = liveCopy();
		const connections = await methods.getRemoteSites( 'wpcom' );
		const pending = deferred< typeof connections >();
		const { connector, queryClient } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...methods,
				getRemoteSites: ( provider, siteId ) =>
					provider === 'wpcom' && ! siteId ? pending.promise : Promise.resolve( [] ),
			},
		} );
		expect( await siteButton( 'North Studio' ) ).toBeVisible();
		expect( await siteButton( 'My site' ) ).toBeVisible();
		pending.resolve( connections );
		const entry = await siteButton( 'North Studio' );
		connector.getRemoteSites.mockRejectedValue( new Error( 'Unavailable' ) );
		await act( () =>
			queryClient.invalidateQueries( { queryKey: remoteSitesQueryKey( 'wpcom' ), exact: true } )
		);
		expect( await siteButton( 'North Studio' ) ).toBe( entry );
		expect( await siteButton( 'My site' ) ).toBeVisible();
	} );

	it( 'reveals each copy on chat navigation and lets keyboard users fold it', async () => {
		const { user, history } = await setup( {
			user: TEST_USER,
			methods: liveCopy(),
			preferences: { multiplayer: true },
			sessions: [
				chat( 'latest', ago( 1 ) ),
				{
					summary: makeSession( {
						id: 'live-chat',
						firstPrompt: 'Live chat',
						ownerSiteId: 'wpcom:41',
						updatedAt: ago( 0 ),
					} ),
					entries: [],
				},
			],
		} );
		await act( () => history.push( '/sessions/latest' ) );
		const local = await siteButton( 'My site' );
		const chats = within( await screen.findByRole( 'group', { name: 'General threads' } ) );
		expect( local ).toHaveAttribute( 'aria-expanded', 'true' );
		expect(
			chats.getByRole( 'button', { name: 'Prompt of latest', current: 'page' } )
		).toBeVisible();
		local.focus();
		await user.keyboard( '{Enter}' );
		expect( local ).toHaveAttribute( 'aria-expanded', 'false' );
		await act( () => history.push( '/sessions/live-chat' ) );
		const live = await siteButton( 'North Studio' );
		await waitFor( () => expect( live ).toHaveAttribute( 'aria-expanded', 'true' ) );
		expect(
			await screen.findByRole( 'button', { name: 'Live chat', current: 'page' } )
		).toBeVisible();
	} );

	it( 'opens and reorders the Live copy independently of the Local copy', async () => {
		const { user, history, connector } = await setup( {
			user: TEST_USER,
			methods: liveCopy(),
			preferences: { multiplayer: true },
		} );
		await siteButton( 'North Studio' );
		const entry = await siteButton( 'North Studio' );
		const running = await siteButton( 'Running site' );
		expect(
			entry.compareDocumentPosition( running ) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		await user.click( entry );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		expect( await connector.getSessions() ).toEqual( [
			expect.objectContaining( { ownerSiteId: 'wpcom:41', isChannelMain: true } ),
		] );
		const channel = await siteButton( 'North Studio' );
		channel.focus();
		expect( channel ).toHaveFocus();
		await user.keyboard( '{ArrowDown}' );
		expect( connector.setUserPreferences.mock.calls ).not.toEqual( [] );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarSiteOrder ).toEqual( [ 'one', 'two', 'wpcom:41' ] )
		);
		expect(
			running.compareDocumentPosition( channel ) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	} );

	it( 'lists each copy’s chats separately and pages older local threads', async () => {
		const updatedAt = ago( 1 );
		const { user, history } = await setup( {
			path: '/sessions/quiet',
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				listSiteConversations: async () => [ { id: 'remote', title: 'On the site', updatedAt } ],
				getSiteConversation: async () => ( { id: 'remote', updatedAt, messages: [] } ),
			},
			sessions: [
				chat( 'quiet', ago( 9 ) ),
				chat( 'oldest', ago( 10 ) ),
				chat( 'newest', ago( 0 ) ),
				{
					summary: makeSession( {
						id: 'live-chat',
						firstPrompt: 'Live chat',
						ownerSiteId: 'wpcom:41',
						updatedAt: ago( 2 ),
					} ),
					entries: [],
				},
				...[ 3, 4, 5, 6 ].map( ( day ) => chat( String( day ), ago( day ) ) ),
			],
		} );
		const local = within( await screen.findByRole( 'group', { name: 'General threads' } ) );
		expect(
			local.getByRole( 'button', { name: 'Prompt of quiet', current: 'page' } )
		).toBeVisible();
		await user.click( local.getByRole( 'button', { name: 'Show more' } ) );
		expect( local.getByRole( 'button', { name: 'Prompt of oldest' } ) ).toBeVisible();
		await user.click( await siteButton( 'North Studio' ) );
		const live = within( await siteRow( 'North Studio' ) );
		await user.click(
			await live.findByRole( 'button', { name: 'Earlier chats', expanded: false } )
		);
		expect( await live.findByRole( 'button', { name: 'On the site' } ) ).toBeVisible();
		expect( live.getByRole( 'button', { name: 'Live chat' } ) ).toBeVisible();
		expect( live.queryByRole( 'button', { name: 'Prompt of quiet' } ) ).not.toBeInTheDocument();
		await user.click( live.getByRole( 'button', { name: 'On the site' } ) );
		expect(
			await live.findByRole( 'button', { name: 'On the site', current: 'page' } )
		).toBeVisible();
		expect( history.location.pathname ).toContain( '/conversations/remote' );
	} );

	it( 'archives private chats from the collapsed Earlier chats heading and restores them with Undo', async () => {
		const { connector, user } = await setup( {
			user: TEST_USER,
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) =>
					action === 'listChannels'
						? {
								channels: [ { id: '42', name: 'Kitchen', threads: [] } ],
								addedThreads: [],
						  }
						: null,
			},
			preferences: { multiplayer: true },
			sessions: [ 'first', 'second' ].map( ( id ) => ( {
				summary: makeSession( { id, firstPrompt: id, ownerSiteId: 'wpcom:41' } ),
				entries: [],
			} ) ),
		} );
		await user.click( await siteButton( 'North Studio' ) );
		const live = within( await siteRow( 'North Studio' ) );
		await live.findByRole( 'button', { name: 'Kitchen' } );
		fireEvent.contextMenu(
			await live.findByRole( 'button', { name: 'Earlier chats', expanded: false } )
		);
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Archive 2 chats' } ) );
		const dialog = await screen.findByRole( 'dialog', { name: 'Archive 2 chats?' } );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Archive' } ) );
		const undo = await screen.findByRole( 'button', { name: 'Undo' } );
		const archived = () => connector.state.sessions.map( ( { summary } ) => summary.archived );
		expect( archived() ).toEqual( [ true, true ] );
		await waitFor( () => expect( live.queryByText( 'Earlier chats' ) ).not.toBeInTheDocument() );
		fireEvent.click( undo );
		await waitFor( () => expect( archived() ).toEqual( [ false, false ] ) );
		expect( await live.findByRole( 'button', { name: 'Earlier chats' } ) ).toBeVisible();
	} );

	it.each( [ 'unavailable', 'failed' ] )(
		'keeps the right channel rows when discovery is %s',
		async ( outcome ) => {
			const queryClient = new QueryClient( { defaultOptions: { queries: { retry: false } } } );
			const updatedAt = ago( 1 );
			const threads = Array.from( { length: 7 }, ( _, index ) => ( {
				id: `thread-${ index }`,
				title: `Lunch ${ index }`,
				updatedAt,
			} ) );
			let refreshed = false;
			const { connector, user } = await setup( {
				queryClient,
				user: TEST_USER,
				preferences: { multiplayer: true },
				methods: {
					...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
					listSiteConversations: async () => [
						{ ...threads[ 0 ] },
						{ id: 'unfollowed', title: 'Unfollowed', updatedAt, channelId: '42' },
						{ id: 'direct', title: 'Direct chat', updatedAt },
					],
					runSitesAction: async ( _provider, action ) => {
						if ( action !== 'listChannels' ) return null;
						if ( outcome === 'unavailable' ) return null;
						if ( refreshed ) throw new Error( 'Offline' );
						return {
							channels: [
								{
									id: '42',
									name: 'Kitchen',
									mainConversationId: 'main',
									threads: [ ...threads, { id: 'old', title: 'Last week', updatedAt: ago( 8 ) } ],
								},
							],
							addedThreads: [],
						};
					},
				},
			} );
			await user.click( await siteButton( 'North Studio' ) );
			const direct = within( await siteRow( 'North Studio' ) );
			await user.click(
				await direct.findByRole( 'button', { name: 'Earlier chats', expanded: false } )
			);
			expect( await direct.findByRole( 'button', { name: 'Direct chat' } ) ).toBeVisible();
			expect(
				connector.runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'listChannels' )
			).toEqual( [ [ 'wpcom', 'listChannels', { site: '41' } ] ] );
			if ( outcome === 'unavailable' ) {
				expect( direct.getByRole( 'button', { name: 'Lunch 0' } ) ).toBeVisible();
				expect( screen.queryByRole( 'button', { name: 'Kitchen' } ) ).not.toBeInTheDocument();
				return;
			}
			await siteButton( 'Kitchen' );
			const toggle = screen.getByRole( 'button', { name: 'Threads for Kitchen' } );
			expect( toggle.parentElement ).toHaveAttribute( 'data-show-on-hover', 'true' );
			await user.click( toggle );
			const kitchen = within( screen.getByRole( 'group', { name: 'Kitchen threads' } ) );
			expect( screen.getAllByRole( 'button', { name: 'Lunch 0' } ) ).toHaveLength( 1 );
			expect( kitchen.getAllByRole( 'button', { name: /^Lunch/ } ) ).toHaveLength( 5 );
			await user.click( kitchen.getByRole( 'button', { name: 'Show more' } ) );
			expect( kitchen.getAllByRole( 'button', { name: /^Lunch/ } ) ).toHaveLength( 7 );
			expect(
				screen.queryByRole( 'button', { name: /Last week|Unfollowed/ } )
			).not.toBeInTheDocument();
			refreshed = true;
			await act( () =>
				queryClient.refetchQueries( {
					predicate: ( query ) => query.queryKey.at( -1 ) === 'channels',
				} )
			);
			expect( kitchen.getByRole( 'button', { name: 'Lunch 0' } ) ).toBeVisible();
		}
	);

	it( 'shows working and needs-you threads without marking waiting threads', async () => {
		const updatedAt = ago( 0 );
		const activeAgents = [ 'helper' ];
		const { user } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) =>
					action === 'listChannels'
						? {
								channels: [
									{
										id: '42',
										name: 'Kitchen',
										threads: [
											{ id: 'working', title: 'Prep', updatedAt, activeAgents },
											{
												id: 'needs',
												title: 'Menu',
												updatedAt,
												activeAgents,
												needsYouAgents: [ 'scout' ],
											},
											{
												id: 'waiting',
												title: 'Delivery',
												updatedAt,
												waitingAgents: [ { agent: 'helper', wait_id: 'wait', wake_at: ago( -1 ) } ],
											},
										],
									},
								],
								addedThreads: [],
						  }
						: null,
			},
		} );
		await user.click( await siteButton( 'North Studio' ) );
		await user.click( await screen.findByRole( 'button', { name: 'Threads for Kitchen' } ) );
		const threads = within( screen.getByRole( 'group', { name: 'Kitchen threads' } ) );
		const working = within( threads.getByRole( 'button', { name: /^Working… Prep/ } ) );
		expect( working.getByText( 'Prep' ) ).toHaveClass( 'studio-shimmer' );
		const needs = within( threads.getByRole( 'button', { name: /^Menu/ } ) );
		expect( needs.getByRole( 'status', { name: 'A bot needs you' } ) ).toBeVisible();
		expect( needs.getByText( 'Menu' ) ).not.toHaveClass( 'studio-shimmer' );
		const waiting = within( threads.getByRole( 'button', { name: 'Delivery' } ) );
		expect( waiting.getByText( 'Delivery' ) ).not.toHaveClass( 'studio-shimmer' );
		expect( waiting.queryByRole( 'status' ) ).not.toBeInTheDocument();
	} );

	it( 'nests a channel and its threads only inside the site they belong to', async () => {
		const { user, history } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) =>
					action === 'listChannels'
						? {
								channels: [
									{
										id: '42',
										name: 'Kitchen',
										mainConversationId: 'main',
										threads: [ { id: 'lunch', title: 'Lunch plans', updatedAt: ago( 0 ) } ],
									},
								],
								addedThreads: [ { id: 'added', title: 'Invited thread', updatedAt: ago( 0 ) } ],
						  }
						: action === 'readChannelConversation'
						? { id: 'lunch', channelId: '42', messages: [] }
						: null,
			},
		} );
		const live = await siteButton( 'North Studio' );
		await waitFor( () => expect( live ).toHaveAttribute( 'aria-expanded', 'false' ) );
		const site = within( await siteRow( 'North Studio' ) );
		await user.click( live );
		const channel = await site.findByRole( 'button', { name: 'Kitchen' } );
		const added = site.getByRole( 'button', { name: 'Invited thread' } );
		expect(
			channel.compareDocumentPosition( added ) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(
			within( await siteRow( 'My site' ) ).queryByRole( 'button', { name: 'Kitchen' } )
		).not.toBeInTheDocument();
		await waitFor( () => expect( live ).toHaveAttribute( 'aria-current', 'page' ) );
		await user.click( live );
		expect( channel ).not.toBeInTheDocument();
		expect( added ).not.toBeInTheDocument();
		await act( () => history.push( '/sites/wpcom%3A41/conversations/lunch' ) );
		const threads = within( await site.findByRole( 'group', { name: 'Kitchen threads' } ) );
		expect(
			await threads.findByRole( 'button', { name: 'Lunch plans', current: 'page' } )
		).toBeVisible();
	} );

	it( 'marks only what the channel lists, and lists the thread of a mention', async () => {
		let stage = 0;
		const { user, queryClient } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) => {
					if ( action === 'listChannels' )
						return {
							channels: [
								{
									id: '42',
									name: stage ? 'Pastry' : 'Kitchen',
									mainConversationId: 'main',
									mainActivityAt: ago( 10 ),
									threads: [
										...Array.from( { length: 7 }, ( _, index ) => ( {
											id: `lunch-${ index }`,
											title: `Lunch ${ index }`,
											updatedAt: ago( 20 ),
										} ) ),
										{ id: 'old', title: 'Old news', updatedAt: ago( stage ? 8 : 9 ) },
									],
								},
							],
							addedThreads: [],
						};
					if ( action === 'listMentions' )
						return stage < 2
							? []
							: [
									{
										conversationId: 'lunch-6',
										messageId: 'new',
										createdAt: ago( 0 ),
										channel: { id: '42', name: 'Pastry' },
									},
							  ];
					return null;
				},
			},
		} );
		const live = await siteButton( 'North Studio' );
		const site = within( await siteRow( 'North Studio' ) );
		await waitFor( () => expect( live ).toHaveAttribute( 'aria-expanded', 'false' ) );
		const refetch = async ( key: string ) => {
			stage++;
			await act( () =>
				queryClient.refetchQueries( { predicate: ( { queryKey } ) => queryKey.includes( key ) } )
			);
		};
		await refetch( 'channels' );
		expect( site.queryByLabelText( 'Unread' ) ).not.toBeInTheDocument();
		await refetch( 'mentions' );
		expect( await site.findByLabelText( 'You were mentioned' ) ).toBeVisible();
		await user.click( live );
		await user.click( await site.findByRole( 'button', { name: 'Threads for Pastry' } ) );
		const threads = within( site.getByRole( 'group', { name: 'Pastry threads' } ) );
		expect( threads.getByRole( 'button', { name: /^Lunch 6/ } ) ).toBeVisible();
		expect( threads.getByLabelText( 'You were mentioned' ) ).toBeVisible();
		expect( site.getAllByLabelText( 'You were mentioned' ) ).toHaveLength( 1 );
	} );

	it( 'opens a channel without pulling back someone who went elsewhere meanwhile', async () => {
		const opened = deferred< { id: string } >();
		const { user, history } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) => {
					if ( action === 'listChannels' )
						return { channels: [ { id: '42', name: 'Kitchen', threads: [] } ], addedThreads: [] };
					return action === 'openChannel' ? opened.promise : null;
				},
			},
		} );
		await user.click( await siteButton( 'North Studio' ) );
		const site = within( await siteRow( 'North Studio' ) );
		await user.click( await site.findByRole( 'button', { name: 'Kitchen' } ) );
		await act( () => history.push( '/sites/one/new' ) );
		await act( async () => opened.resolve( { id: 'main' } ) );
		expect( history.location.pathname ).toBe( '/sites/one/new' );
	} );

	it( 'keeps the Sites filter when opening a chat of a pinned site', async () => {
		const { user, history } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true, sidebarPins: [ 'site:one' ] },
			sessions: [ chat( 'pinned', ago( 0 ) ) ],
			methods: liveCopy(),
		} );
		await siteButton( 'North Studio' );
		await user.click( screen.getByRole( 'button', { name: 'Site list options' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Filter by' } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Live' } ) );
		const sites = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		await waitFor( () =>
			expect( sites.queryByRole( 'button', { name: 'Running site' } ) ).not.toBeInTheDocument()
		);
		await act( () => history.push( '/sessions/pinned' ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/pinned' ) );
		expect( sites.queryByRole( 'button', { name: 'Running site' } ) ).not.toBeInTheDocument();
	} );

	it( 'creates a channel from the site context menu without asking for an organization', async () => {
		const { user, connector } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) => {
					if ( action === 'listChannels' ) return { channels: [], addedThreads: [] };
					if ( action === 'createChannel' )
						return { id: '42', name: 'Kitchen', mainConversationId: 'main' };
					if ( action === 'readChannelConversation' )
						return { id: 'main', channelId: '42', isMain: true, messages: [] };
					return null;
				},
			},
		} );
		await waitFor( () =>
			expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'listChannels', {
				site: '41',
			} )
		);
		fireEvent.contextMenu( await siteButton( 'North Studio' ) );
		await user.click( await screen.findByRole( 'menuitem', { name: 'New channel' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'New channel' } ) );
		expect( dialog.queryByRole( 'combobox', { name: 'Organization' } ) ).not.toBeInTheDocument();
		await user.type( dialog.getByRole( 'textbox', { name: 'Channel name' } ), 'Kitchen' );
		await user.click( dialog.getByRole( 'button', { name: 'Create channel' } ) );
		expect(
			await within( await siteRow( 'North Studio' ) ).findByRole( 'button', {
				name: 'Kitchen',
				current: 'page',
			} )
		).toBeVisible();
		expect( connector.runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'createChannel', {
			site: '41',
			name: 'Kitchen',
			site_url: 'https://north.example',
		} );
	} );

	it( 'shows a mention instead of an unread dot on a folded site', async () => {
		let refreshed = false;
		const { connector, queryClient } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				...liveCopy( 'North Studio', true, [ { id: 'helper', name: 'Site helper' } ] ),
				runSitesAction: async ( _provider, action ) => {
					if ( action === 'listChannels' )
						return {
							channels: [
								{
									id: '42',
									name: 'Kitchen',
									mainConversationId: 'main',
									mainActivityAt: refreshed ? ago( 0 ) : ago( 1 ),
									threads: [],
								},
							],
							addedThreads: [],
						};
					if ( action === 'listMentions' )
						return refreshed
							? [
									{
										conversationId: 'main',
										messageId: 'new',
										createdAt: ago( 0 ),
										channel: { id: '42', name: 'Kitchen' },
									},
							  ]
							: [];
					return null;
				},
			},
		} );
		await waitFor( () =>
			expect( connector.runSitesAction ).toHaveBeenCalledWith(
				'wpcom',
				'listMentions',
				expect.objectContaining( { site: '41' } )
			)
		);
		const live = await siteButton( 'North Studio' );
		const site = within( await siteRow( 'North Studio' ) );
		expect( live ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( site.queryByLabelText( 'You were mentioned' ) ).not.toBeInTheDocument();
		refreshed = true;
		await act( () =>
			queryClient.refetchQueries( {
				predicate: ( { queryKey } ) => queryKey.includes( 'channels' ),
			} )
		);
		expect( await site.findByLabelText( 'Unread' ) ).toBeVisible();
		await act( () =>
			queryClient.refetchQueries( {
				predicate: ( { queryKey } ) => queryKey.includes( 'mentions' ),
			} )
		);
		expect( await site.findByLabelText( 'You were mentioned' ) ).toBeVisible();
		expect( site.queryByLabelText( 'Unread' ) ).not.toBeInTheDocument();
	} );

	it( 'shows a mention on a site behind “Show more” or in a folded section', async () => {
		const sites = Array.from( { length: 11 }, ( _, index ) => ( {
			id: index + 1,
			name: `Site ${ index + 1 }`,
			url: `https://site-${ index + 1 }.example`,
			syncSupport: 'syncable',
			agents: [ { id: 'helper', name: 'Site helper' } ],
		} ) );
		let refreshed = false;
		const { queryClient, user } = await setup( {
			user: TEST_USER,
			preferences: { multiplayer: true },
			methods: {
				listAccountSites: async ( provider ) => ( provider === 'wpcom' ? sites : [] ) as never,
				runSitesAction: async ( _provider, action, input ) => {
					if ( action === 'listChannels' )
						return {
							channels: [ { id: '42', name: 'Kitchen', mainConversationId: 'main', threads: [] } ],
							addedThreads: [],
						};
					if ( action === 'listMentions' )
						return refreshed && input?.site === '11'
							? [
									{
										conversationId: 'main',
										messageId: 'new',
										createdAt: ago( 0 ),
										channel: { id: '42', name: 'Kitchen' },
									},
							  ]
							: [];
					return null;
				},
			},
		} );
		await siteButton( 'Site 1' );
		const group = within( screen.getByRole( 'group', { name: 'Sites' } ) );
		expect( group.queryByRole( 'button', { name: 'Site 11' } ) ).not.toBeInTheDocument();
		await waitFor( () => expect( queryClient.isFetching() ).toBe( 0 ) );
		refreshed = true;
		await act( () =>
			queryClient.refetchQueries( {
				predicate: ( { queryKey } ) => queryKey.includes( 'mentions' ),
			} )
		);
		expect(
			await group.findByRole( 'button', { name: 'Show more You were mentioned' } )
		).toBeVisible();
		expect( group.getAllByLabelText( 'You were mentioned' ) ).toHaveLength( 1 );
		await user.click( group.getByRole( 'button', { name: 'Sites', expanded: true } ) );
		const header = group.getByRole( 'button', { name: 'Sites', expanded: false } ).parentElement!;
		expect( within( header ).getByLabelText( 'You were mentioned' ) ).toBeVisible();
	} );

	it.each( [ 'main', 'first', 'sixth' ] )(
		'shimmers the local channel for %s only when its activity is not shown on a thread row',
		async ( working ) => {
			const main = chat( 'main', ago( 0 ) );
			main.summary.isChannelMain = true;
			const { connector, user } = await setup( {
				preferences: { multiplayer: true },
				sessions: [
					main,
					...[ 'first', 'second', 'third', 'fourth', 'fifth', 'sixth' ].map( ( id, index ) =>
						chat( id, ago( index + 1 ) )
					),
				],
			} );
			const site = within( await siteRow( 'My site' ) );
			await user.click( site.getByRole( 'button', { name: 'My site' } ) );
			const channel = await site.findByRole( 'button', { name: 'General' } );
			const label = within( channel ).getByText( 'General' );
			const toggle = site.getByRole( 'button', { name: 'Threads for General' } );
			// Opening the site opens its chat, which expands the channel.
			await waitFor( () => expect( toggle ).toHaveAttribute( 'aria-expanded', 'true' ) );
			await user.click( toggle );
			act( () =>
				connector.emit( 'onAgentEvent', {
					sessionId: working,
					runId: 'working-run',
					event: { type: 'run.started', timestamp: ago( 0 ) },
				} )
			);
			expect( label ).toHaveClass( 'studio-shimmer' );
			await user.click( toggle );
			const threads = within( site.getByRole( 'group', { name: 'General threads' } ) );
			if ( working === 'sixth' ) {
				expect(
					threads.queryByRole( 'button', { name: /Prompt of sixth/ } )
				).not.toBeInTheDocument();
				expect( label ).toHaveClass( 'studio-shimmer' );
				await user.click( threads.getByRole( 'button', { name: 'Show more' } ) );
			}
			if ( working === 'main' ) {
				expect( label ).toHaveClass( 'studio-shimmer' );
			} else {
				expect(
					within(
						threads.getByRole( 'button', { name: `Working… Prompt of ${ working }` } )
					).getByText( `Prompt of ${ working }` )
				).toHaveClass( 'studio-shimmer' );
				expect( label ).not.toHaveClass( 'studio-shimmer' );
			}
			await user.click( toggle );
			expect( label ).toHaveClass( 'studio-shimmer' );
		}
	);

	it( 'shows unread and waiting marks on chats and their folded site', async () => {
		const unread = chat( 'unread', ago( 0 ) );
		unread.summary.unread = true;
		const { connector, user } = await setup( {
			preferences: { multiplayer: true },
			sessions: [ unread, chat( 'waiting', ago( 8 ) ) ],
		} );
		const site = await siteRow( 'My site' );
		act( () =>
			connector.emit( 'onAgentEvent', {
				sessionId: 'waiting',
				runId: 'waiting-run',
				event: {
					type: 'question.asked',
					timestamp: ago( 0 ),
					questions: [ { question: 'Continue?', options: [ { label: 'Yes', description: '' } ] } ],
				},
			} )
		);
		const waiting = { name: 'WordPress Studio needs an answer.' };
		expect( within( site ).getByLabelText( 'Unread' ) ).toBeVisible();
		expect( within( site ).getByRole( 'status', waiting ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'New chat for My site' } )
		).not.toBeInTheDocument();
		expect( within( site ).getByRole( 'button', { name: 'Start My site' } ) ).toBeVisible();
		await user.click( await siteButton( 'My site' ) );
		const threads = within( await screen.findByRole( 'group', { name: 'General threads' } ) );
		expect( threads.getByLabelText( 'Unread' ) ).toBeVisible();
		expect( threads.getByRole( 'status', waiting ) ).toBeVisible();
		expect( within( site ).getAllByLabelText( 'Unread' ) ).toHaveLength( 1 );
		expect(
			await within( site ).findByRole( 'button', { name: 'General', current: 'page' } )
		).toBeVisible();
	} );

	it( 'moves a custom section with its sites and preserves the hidden Pinned position', async () => {
		const { connector } = await setup( {
			sessions: [ chat( 'latest', '2026-06-20T12:00:00Z' ) ],
			preferences: { sidebarSections: [ { id: 'client', name: 'Client', siteIds: [ 'one' ] } ] },
		} );
		const client = await screen.findByRole( 'button', { name: 'Client' } );
		stackRows( [
			screen.getByRole( 'button', { name: 'Sites' } ),
			client,
			await screen.findByRole( 'button', { name: 'Recent' } ),
		] );
		fireEvent( client, pointer( 'pointerdown', 50 ) );
		fireEvent( window, pointer( 'pointermove', 5 ) );
		fireEvent( window, pointer( 'pointerup', 5 ) );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarGroupOrder ).toEqual( [
				'pinned',
				'custom-client',
				'sites',
				'recent',
			] )
		);
		expect(
			within( screen.getByRole( 'group', { name: 'Client' } ) ).getByRole( 'button', {
				name: 'My site',
			} )
		).toBeVisible();
	} );

	it( 'reorders even an empty section from its heading with the keyboard', async () => {
		const { user, connector } = await setup( {
			preferences: { sidebarSections: [ { id: 'client', name: 'Clients', siteIds: [] } ] },
		} );
		const clients = within( await screen.findByRole( 'group', { name: 'Clients' } ) );
		await user.click( clients.getByRole( 'button', { name: 'Options for Clients' } ) );
		const options = await screen.findAllByRole( 'menuitem' );
		expect( options.map( ( item ) => item.textContent ) ).toEqual( [
			'Sort sites by',
			'Sort chats by',
			'Filter by',
			'New section',
			'Rename',
			'Delete section',
		] );
		await user.keyboard( '{Escape}' );
		await user.tab( { shift: true } );
		const heading = document.activeElement;
		expect( heading ).toHaveAttribute( 'aria-keyshortcuts', 'ArrowUp ArrowDown' );
		await user.keyboard( '{ArrowUp}' );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarGroupOrder ).toEqual( [
				'pinned',
				'custom-client',
				'sites',
				'recent',
			] )
		);
		await waitFor( () => expect( heading ).toHaveFocus() );
		await user.keyboard( '{ArrowDown}' );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarGroupOrder ).toEqual( [
				'pinned',
				'sites',
				'custom-client',
				'recent',
			] )
		);
	} );

	it( 'reorders sidebar sites from the focused row with the keyboard', async () => {
		const { user, connector } = await setup();
		const first = await siteButton( 'My site' );
		expect( first ).toHaveAttribute( 'aria-keyshortcuts', 'ArrowUp ArrowDown' );
		first.focus();
		await user.keyboard( '{ArrowDown}' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{
					sidebarSectionChange: {
						type: 'reorderSite',
						sectionId: undefined,
						siteId: 'one',
						order: [ 'two', 'one' ],
					},
				},
				undefined
			)
		);
		await waitFor( () => expect( first ).toHaveFocus() );
		expect(
			within( screen.getByRole( 'group', { name: 'Sites' } ) )
				.getAllByRole( 'button', { name: /^(My site|Running site)$/ } )
				.map( ( button ) => button.textContent )
		).toEqual( [ 'Running site', 'My site' ] );
		expect( screen.getByText( 'My site moved to position 2 of 2' ) ).toBeInTheDocument();

		await user.keyboard( '{ArrowUp}' );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenLastCalledWith(
				{
					sidebarSectionChange: {
						type: 'reorderSite',
						sectionId: undefined,
						siteId: 'one',
						order: [ 'one', 'two' ],
					},
				},
				undefined
			)
		);
		await waitFor( () => expect( first ).toHaveFocus() );
	} );

	it( 'reorders pinned rows from the keyboard and leaves Shift+Arrow for selection', async () => {
		const { user, connector } = await setup( {
			preferences: { sidebarPins: [ 'site:one', 'site:two' ], sidebarPinnedSort: 'manual' },
		} );
		const pinned = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
		const mySite = pinned.getByRole( 'button', { name: 'My site' } );
		mySite.focus();
		await user.keyboard( '{ArrowDown}' );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarPins ).toEqual( [ 'site:two', 'site:one' ] )
		);
		await waitFor( () => expect( mySite ).toHaveFocus() );

		fireEvent.keyDown( mySite, { key: 'ArrowUp', shiftKey: true } );
		expect( connector.state.preferences.sidebarPins ).toEqual( [ 'site:two', 'site:one' ] );
		expect( mySite.closest( '[data-select-key]' ) ).toHaveAttribute( 'data-selected' );
	} );

	it( 'does not reorder a site from its actions button or while rows are selected', async () => {
		const { user, connector } = await setup();
		const actions = await screen.findByRole( 'button', { name: 'New chat for My site' } );
		actions.focus();
		await user.keyboard( '{ArrowDown}' );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();

		const first = await siteButton( 'My site' );
		fireEvent.click( first, { metaKey: true } );
		first.focus();
		await user.keyboard( '{ArrowDown}' );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'returns Pinned to the top after its last item is unpinned', async () => {
		const { connector } = await setup( {
			preferences: {
				sidebarPins: [ 'site:two' ],
				sidebarGroupOrder: [ 'recent', 'sites', 'pinned' ],
			},
		} );
		const pinned = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
		fireEvent.contextMenu( pinned.getByRole( 'button', { name: 'Running site' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Unpin/ } ) );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarGroupOrder ).toEqual( [
				'pinned',
				'recent',
				'sites',
			] )
		);
		fireEvent.contextMenu( await siteButton( 'Running site' ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Pin/ } ) );
		const group = await screen.findByRole( 'group', { name: 'Pinned' } );
		expect( group.closest( '[data-reorder-id]' )?.previousElementSibling ).toBeNull();
	} );
	it( 'loads a site preview on hover and dismisses it when its menu opens', async () => {
		const queryClient = new QueryClient( {
			defaultOptions: { queries: { retry: false, gcTime: 50, networkMode: 'always' } },
		} );
		const { user, connector } = await setup( { queryClient } );
		connector.getSiteThumbnail.mockResolvedValue( 'data:image/png;base64,preview' );
		const row = await siteButton( 'My site' );
		expect( connector.getSiteThumbnail ).not.toHaveBeenCalledWith( 'one' );
		await user.hover( row );
		const preview = await screen.findByRole( 'img', { name: 'Saved site preview' } );
		expect( preview ).toBeVisible();
		expect( screen.queryByText( 'Local · Stopped' ) ).not.toBeInTheDocument();
		expect( connector.getSiteThumbnail ).toHaveBeenCalledWith( 'one' );
		fireEvent.contextMenu( row );
		await screen.findByRole( 'menu' );
		await waitFor( () => expect( preview ).not.toBeInTheDocument() );
		await waitFor( () =>
			expect( queryClient.getQueryData( siteThumbnailQueryKey( 'one' ) ) ).toBeUndefined()
		);
	} );

	it( 'keeps the preview visible while the next thumbnail loads', async () => {
		const { user, connector } = await setup();
		const nextThumbnail = deferred< string >();
		connector.getSiteThumbnail.mockImplementation( async ( id ) =>
			id === 'two' ? nextThumbnail.promise : 'data:image/png;base64,one'
		);
		const first = await siteButton( 'My site' );
		const next = await siteButton( 'Running site' );
		await user.hover( first );
		const image = await screen.findByRole( 'img', { name: 'Saved site preview' } );
		const popup = image.closest( '[data-open]' );
		expect( popup ).toBeVisible();
		expect( image ).toHaveAttribute( 'src', 'data:image/png;base64,one' );

		await user.hover( next );
		expect( next.closest( '[data-popup-open]' ) ).not.toBeNull();
		expect( popup ).toHaveAttribute( 'data-open' );
		expect( popup ).toContainElement(
			screen.getByRole( 'status', { name: 'Loading site preview' } )
		);
		expect( popup ).toBeVisible();
		expect( screen.queryByRole( 'img', { name: 'Saved site preview' } ) ).not.toBeInTheDocument();
		await act( async () => nextThumbnail.resolve( 'data:image/png;base64,two' ) );
		const updated = await screen.findByRole( 'img', { name: 'Saved site preview' } );
		expect( updated ).toHaveAttribute( 'src', 'data:image/png;base64,two' );
		expect( popup ).toContainElement( updated );
	} );

	it( 'keeps the hovered site preview when focus leaves a different row', async () => {
		const { user, connector } = await setup();
		connector.getSiteThumbnail.mockImplementation(
			async ( id ) => `data:image/png;base64,${ id }`
		);
		const first = await siteButton( 'My site' );
		const next = await siteButton( 'Running site' );
		act( () => first.focus() );
		await user.hover( first );
		await screen.findByRole( 'img', { name: 'Saved site preview' } );
		await user.hover( next );
		const preview = await screen.findByRole( 'img', { name: 'Saved site preview' } );
		expect( preview ).toHaveAttribute( 'src', 'data:image/png;base64,two' );
		expect( first ).toHaveFocus();

		await act( async () => {
			screen.getByRole( 'button', { name: 'Site menu' } ).focus();
			await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
		} );
		expect( next.closest( '[data-popup-open]' ) ).not.toBeNull();
		expect( preview ).toBeVisible();
	} );

	it( 'keeps the site preview visible over both row actions until the menu opens', async () => {
		const { user, connector } = await setup();
		connector.getSiteThumbnail.mockResolvedValue( 'data:image/png;base64,preview' );
		await user.hover( await siteButton( 'Running site' ) );
		const preview = await screen.findByRole( 'img', { name: 'Saved site preview' } );

		const menu = screen.getByRole( 'button', { name: 'Actions for Running site' } );
		for ( const [ button, label ] of [
			[
				screen.getByRole( 'button', { name: 'New chat for Running site' } ),
				'New chat for Running site',
			],
			[ menu, 'Actions for Running site' ],
		] as const ) {
			await user.hover( button );
			expect(
				await screen.findByText( label, { selector: '[data-slot=tooltip-content]' } )
			).toBeVisible();
			expect( preview ).toBeVisible();
		}

		await user.click( menu );
		expect( await screen.findByRole( 'menu' ) ).toBeVisible();
		await waitFor( () => expect( preview ).not.toBeInTheDocument() );
	} );

	it( 'opens external Open in destinations and internal project tools separately', async () => {
		const { connector } = await setup();
		await openIn( 'My site' );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Finder' } ) );
		await waitFor( () => expect( connector.openSiteFolder ).toHaveBeenCalledWith( 'one' ) );

		await openIn( 'Running site' );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'phpMyAdmin' } ) );
		fireEvent.contextMenu( await siteButton( 'Running site' ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Database' } ) );
		expect( connector.openSiteUrl ).toHaveBeenCalledWith(
			'two',
			'/phpmyadmin/index.php?route=/database/structure&db=wordpress'
		);
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
		expect( connector.openSiteUrl ).not.toHaveBeenCalledWith( 'two', '/wp-admin/' );
		expect( await screen.findByRole( 'tab', { name: 'Database' } ) ).toHaveAttribute(
			'aria-selected',
			'true'
		);
	} );

	it( 'names the configured editor and terminal in Open in', async () => {
		const { connector } = await setup( { preferences: { editor: 'zed', terminal: 'terminal' } } );
		await openIn( 'My site' );
		expect( await screen.findByRole( 'menuitem', { name: 'Terminal' } ) ).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Zed' } ) );
		await waitFor( () => expect( connector.openSiteInEditor ).toHaveBeenCalledWith( 'one' ) );
	} );

	it( 'opens site settings from the row menu', async () => {
		const { history } = await setup();
		fireEvent.contextMenu( await siteButton( 'My site' ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Settings' } ) );
		await waitFor( () => expect( history.location.search ).toContain( 'settingsSite=one' ) );
	} );

	it( 'opens Publish for the site selected from the sidebar menu', async () => {
		const { history } = await setup();
		fireEvent.contextMenu( await siteButton( 'My site' ) );
		expect( await screen.findByRole( 'menuitem', { name: 'Share' } ) ).toBeVisible();
		expect( screen.getByRole( 'menuitem', { name: 'Export' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Publish' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish' } ) ).toBeVisible();
		expect( history.location.pathname ).toMatch( /^\/sites\/one(?:\/|$)/ );
	} );

	it.each( [ true, false ] )(
		'opens a new chat for a site without chats (signed in: %s)',
		async ( signedIn ) => {
			const { history } = await setup( {
				user: signedIn ? TEST_USER : null,
				sessions: [ chat( 'archived', '2026-06-01T00:00:00.000Z', true ) ],
			} );
			fireEvent.click( await siteButton( 'My site' ) );
			await waitFor( () => expect( history.location.pathname ).not.toBe( '/sites/two' ) );
			expect( history.location.pathname ).not.toBe( '/sessions/archived' );
		}
	);

	it( 'resumes the most recent chat or the previously visited chat when selecting a site', async () => {
		const sessions = [
			chat( 'latest', '2026-06-20T12:00:00.000Z' ),
			chat( 'older', '2026-06-01T12:00:00.000Z' ),
		];
		const { history, unmount } = await setup( {
			sessions,
			sites: [ { ...mySite, running: true }, runningSite ],
			path: '/sites/two',
		} );
		fireEvent.click( await siteButton( 'My site' ) );
		await waitFor( () => expect( history.location.pathname ).toBe( '/sessions/latest' ) );
		unmount();

		rememberVisit( 'one', 'older' );
		const view = await setup( {
			sessions,
			sites: [ { ...mySite, running: true }, runningSite ],
			path: '/sites/two',
		} );
		fireEvent.click( await siteButton( 'My site' ) );
		await waitFor( () => expect( view.history.location.pathname ).toBe( '/sessions/older' ) );
	} );

	it( 'lists sites while chats load within an open workspace', async () => {
		const connector = createFakeConnector( { sites: [ mySite ] } );
		connector.getSessions.mockReturnValue( new Promise( () => {} ) );
		renderApp( { connector, path: '/sites/one' } );
		expect( await siteButton( 'My site' ) ).toBeVisible();
	} );

	it( 'offers to retry when chats fail to reload', async () => {
		const { connector, queryClient } = await setup( {
			sessions: [ chat( 'latest', '2026-06-20T12:00:00.000Z' ) ],
			path: '/sites/one',
		} );
		await screen.findAllByRole( 'button', { name: /Prompt of latest/ } );
		const getSessions = connector.getSessions.getMockImplementation()!;
		connector.getSessions.mockRejectedValue( new Error( 'Unavailable' ) );
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'sessions' ], exact: true } ) );
		const [ retry ] = await screen.findAllByRole( 'button', { name: 'Retry loading chats' } );
		connector.getSessions.mockImplementation( getSessions );
		fireEvent.click( retry );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'button', { name: 'Retry loading chats' } )
			).not.toBeInTheDocument()
		);
		expect( screen.getAllByRole( 'button', { name: /Prompt of latest/ } )[ 0 ] ).toBeVisible();
	} );

	it( 'folds a dragged site, and moves nothing when it is dropped outside its group', async () => {
		const { connector } = await setup( {
			sessions: [ chat( 'latest', '2026-06-20T12:00:00.000Z' ) ],
			path: '/sites/one',
		} );
		const site = await siteButton( 'My site' );
		await waitFor( () => expect( site ).toHaveAttribute( 'aria-expanded', 'true' ) );
		const [ row, running ] = stackRows( [ site, await siteButton( 'Running site' ) ] );

		drag( row, 200 );
		expect( site ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( running ).not.toHaveAttribute( 'data-drop-position' );
		fireEvent( window, pointer( 'pointerup', 200 ) );

		expect( connector.updateSitesSortOrder ).not.toHaveBeenCalled();
		expect( site ).toHaveAttribute( 'aria-expanded', 'false' );
	} );

	it( 'drags a Local row past a Live row and saves the mixed order', async () => {
		const connector = createFakeConnector(
			{ sites: [ mySite, runningSite ], user: TEST_USER },
			{
				listAccountSites: async ( provider ) =>
					provider === 'wpcom'
						? ( [
								{
									id: 41,
									name: 'North Studio',
									url: 'https://north.example',
									syncSupport: 'syncable',
								},
						  ] as never )
						: [],
			}
		);
		renderApp( { connector, path: '/sites/one' } );
		const [ local ] = stackRows( [
			await siteButton( 'My site' ),
			await siteButton( 'North Studio' ),
			await siteButton( 'Running site' ),
		] );
		drag( local, 60 );
		fireEvent( window, pointer( 'pointerup', 60 ) );
		await waitFor( () =>
			expect( connector.state.preferences.sidebarSiteOrder ).toEqual( [ 'wpcom:41', 'one', 'two' ] )
		);
		expect( connector.updateSitesSortOrder ).not.toHaveBeenCalled();
	} );

	it( 'says which of two sites with one name is local and which is live', async () => {
		const connector = createFakeConnector(
			{ sites: [ mySite, runningSite ], user: TEST_USER },
			{
				listAccountSites: async ( provider ) =>
					provider === 'wpcom'
						? ( [
								{ id: 41, name: 'My site', url: 'https://my.example', syncSupport: 'syncable' },
						  ] as never )
						: [],
			}
		);
		renderApp( { connector, path: '/sites/one' } );
		expect( await screen.findByText( 'Live' ) ).toBeVisible();
		// Only the copy, and not the site with a name of its own.
		expect( screen.getAllByText( 'Local' ) ).toHaveLength( 1 );
	} );

	it( 'shows a dropped chat in its new slot before the order is saved', async () => {
		const { connector } = await setup( {
			sessions: [
				chat( 'older', '2026-06-01T12:00:00.000Z' ),
				chat( 'latest', '2026-06-20T12:00:00.000Z' ),
			],
			path: '/sites/one',
		} );
		const chats = await screen.findByRole( 'group', { name: 'My site chats' } );
		const titles = () =>
			within( chats )
				.getAllByRole( 'button', { name: /^Prompt of / } )
				.map( ( button ) => button.textContent );
		await waitFor( () => expect( titles() ).toEqual( [ 'Prompt of latest', 'Prompt of older' ] ) );
		const [ latest, older ] = stackRows(
			within( chats ).getAllByRole( 'button', { name: /^Prompt of / } )
		);

		drag( latest, 60 );
		expect( older.nextElementSibling ).toBe( latest );
		fireEvent( window, pointer( 'pointerup', 60 ) );

		expect( titles() ).toEqual( [ 'Prompt of older', 'Prompt of latest' ] );
		await waitFor( () =>
			expect( connector.setUserPreferences ).toHaveBeenCalledWith(
				{
					sidebarSectionChange: {
						type: 'reorderChats',
						siteId: 'one',
						chatIds: [ 'latest', 'older' ],
						order: [ 'older', 'latest' ],
					},
				},
				undefined
			)
		);
	} );

	it.each( [
		[ 'pulling', 'Pull in progress. Finish the pull to start this site' ],
		[ 'pull-failed', 'Last pull failed. Pull again to start this site' ],
	] as const )( 'won’t start a site whose pull is %s', async ( status, label ) => {
		const { connector } = await setup( { sites: [ { ...mySite, status }, runningSite ] } );
		const button = await within( await siteRow( 'My site' ) ).findByRole( 'button', {
			name: label,
		} );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( button );
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it( 'shows the Xdebug glyph in place of the site icon', async () => {
		await setup( { sites: [ { ...mySite, enableXdebug: true }, runningSite ] } );
		expect(
			within( await siteRow( 'My site' ) ).getByRole( 'img', { name: 'Xdebug enabled' } )
		).toBeInTheDocument();
		expect(
			within( await siteRow( 'Running site' ) ).queryByRole( 'img', { name: 'Xdebug enabled' } )
		).not.toBeInTheDocument();
	} );

	it.each( [
		[ { kind: 'pending', direction: 'import' }, 'Importing backup' ],
		[ { kind: 'pending', direction: 'push', phase: 'uploading' }, 'Syncing live site' ],
		[ { kind: 'pending', direction: 'pull' }, 'Syncing live site' ],
	] as [ SyncActivity, string ][] )(
		'shows %o in the affected site row’s trailing action',
		async ( activity, label ) => {
			const { connector } = await setup( { path: '/sites/one' } );
			await siteButton( 'My site' );
			act( () => connector.emit( 'onSyncActivity', { siteId: 'two', activity } ) );
			const row = await siteRow( 'Running site' );
			const indicator = await within( row ).findByRole( 'button', { name: label } );
			expect( indicator ).toHaveAttribute( 'aria-busy', 'true' );
			expect( indicator ).toHaveAttribute( 'aria-disabled', 'true' );
			expect( indicator.parentElement ).toHaveAttribute( 'data-show-on-hover', 'true' );
			expect(
				( await siteButton( 'Running site' ) ).compareDocumentPosition( indicator ) &
					Node.DOCUMENT_POSITION_FOLLOWING
			).toBeTruthy();
			expect(
				within( await siteRow( 'My site' ) ).queryByRole( 'button', { name: label } )
			).not.toBeInTheDocument();
		}
	);
} );

it( 'switches a status-sorted site drag to manual order and retains pinned site positions', async () => {
	const pinnedSite = makeSite( { id: 'hidden', name: 'Pinned site', sortOrder: 2000 } );
	const { connector } = await setup( {
		sites: [ { ...mySite, sortOrder: 1000 }, pinnedSite, { ...runningSite, sortOrder: 3000 } ],
		preferences: { sidebarPins: [ 'site:hidden' ], sidebarSiteSort: 'status' },
	} );
	const [ running, stopped ] = stackRows( [
		await siteButton( 'Running site' ),
		await siteButton( 'My site' ),
	] );
	drag( running, 60 );
	expect( running.nextElementSibling ).toBe( stopped );
	expect( stopped ).toHaveAttribute( 'data-drop-position', 'after' );
	fireEvent( window, pointer( 'pointerup', 60 ) );
	await waitFor( () => expect( connector.state.preferences.sidebarSiteSort ).toBe( 'manual' ) );
	expect( connector.state.sites.map( ( { id, sortOrder } ) => [ id, sortOrder ] ) ).toEqual( [
		[ 'one', 1000 ],
		[ 'hidden', 2000 ],
		[ 'two', 3000 ],
	] );
} );

it( 'switches a type-sorted pin drag to manual order without dropping hidden pins', async () => {
	const { connector } = await setup( {
		sessions: [
			chat( 'old', '2026-01-01T00:00:00Z' ),
			chat( 'hidden', '2026-01-02T00:00:00Z', true ),
		],
		preferences: { sidebarPins: [ 'chat:old', 'chat:hidden', 'site:two' ] },
		path: '/sites/one',
	} );
	const pinned = within( await screen.findByRole( 'group', { name: 'Pinned' } ) );
	const [ site, chatRow ] = stackRows( [
		pinned.getByRole( 'button', { name: 'Running site' } ),
		pinned.getByRole( 'button', { name: 'Prompt of old' } ),
	] );
	drag( site, 60 );
	expect( site.nextElementSibling ).toBe( chatRow );
	expect( chatRow ).toHaveAttribute( 'data-drop-position', 'after' );
	fireEvent( window, pointer( 'pointerup', 60 ) );
	await waitFor( () => expect( connector.state.preferences.sidebarPinnedSort ).toBe( 'manual' ) );
	expect( connector.state.preferences.sidebarPins ).toEqual( [
		'chat:old',
		'chat:hidden',
		'site:two',
	] );
} );

it( 'retains pinned, archived, and paginated chats when dragging nested chats', async () => {
	const ids = [ 'one', 'two', 'three', 'four', 'five', 'six' ];
	const saved = [ 'pinned', 'archived', ...ids ];
	const { connector } = await setup( {
		sessions: [
			chat( 'pinned', '2026-06-10T00:00:00Z' ),
			chat( 'archived', '2026-06-09T00:00:00Z', true ),
			...ids.map( ( id, index ) => chat( id, `2026-06-0${ 6 - index }T00:00:00Z` ) ),
		],
		preferences: {
			sidebarPins: [ 'chat:pinned' ],
			sidebarChatOrder: { one: saved },
			sidebarChatSort: 'updated',
		},
		path: '/sites/one',
	} );
	const chats = within( await screen.findByRole( 'group', { name: 'My site chats' } ) );
	await waitFor( () =>
		expect( chats.getAllByRole( 'button', { name: /^Prompt of / } ) ).toHaveLength( 5 )
	);
	const [ first, second ] = stackRows( chats.getAllByRole( 'button', { name: /^Prompt of / } ) );
	drag( first, 60 );
	expect( second.nextElementSibling ).toBe( first );
	fireEvent( window, pointer( 'pointerup', 60 ) );
	fireEvent.click( first );
	await waitFor( () => expect( connector.state.preferences.sidebarChatSort ).toBe( 'manual' ) );
	expect( connector.state.preferences.sidebarChatOrder?.one ).toEqual( [
		'pinned',
		'archived',
		'two',
		'one',
		'three',
		'four',
		'five',
		'six',
	] );
	fireEvent.click( chats.getByRole( 'button', { name: 'Show more' } ) );
	expect( await chats.findByRole( 'button', { name: 'Prompt of six' } ) ).toBeVisible();
} );

it( 'accepts drops on the empty hint in both custom sections and Sites', async () => {
	await setup( {
		sites: [ runningSite ],
		preferences: { sidebarSections: [ { id: 'clients', name: 'Clients', siteIds: [] } ] },
	} );
	const sites = within( screen.getByRole( 'group', { name: 'Sites' } ) );
	const clients = within( screen.getByRole( 'group', { name: 'Clients' } ) );
	for ( const [ from, to ] of [
		[ sites, clients ],
		[ clients, sites ],
	] ) {
		const [ row ] = stackRows( [ await from.findByRole( 'button', { name: 'Running site' } ) ] );
		const hint = to.getByText( 'Drop sites here' );
		const restore = pointAt( hint );
		try {
			drag( row, 60 );
			expect( hint.closest( '[data-site-section]' ) ).toHaveAttribute( 'data-reorder-target' );
			fireEvent( window, pointer( 'pointerup', 60 ) );
			expect( await to.findByRole( 'button', { name: 'Running site' } ) ).toBeVisible();
			expect( hint ).not.toBeInTheDocument();
			expect( from.getByText( 'Drop sites here' ) ).toBeVisible();
		} finally {
			restore();
		}
	}
} );

it( 'omits the drop instruction when the only site is pinned', async () => {
	await setup( { sites: [ runningSite ], preferences: { sidebarPins: [ 'site:two' ] } } );
	const sites = within( screen.getByRole( 'group', { name: 'Sites' } ) );
	expect( await sites.findByText( 'No sites yet' ) ).toBeVisible();
} );

it( 'moves a site onto an empty or populated section header without changing the sort', async () => {
	const sections = [
		{ id: 'clients', name: 'Clients', siteIds: [] },
		{ id: 'personal', name: 'Personal', siteIds: [ 'three' ] },
	];
	const { connector } = await setup( {
		sites: [ mySite, runningSite, makeSite( { id: 'three', name: 'Blog' } ) ],
		preferences: { sidebarSiteSort: 'status', sidebarSections: sections },
	} );
	let source = await siteButton( 'Running site' );
	const clients = within( screen.getByRole( 'group', { name: 'Clients' } ) );
	const personal = within( screen.getByRole( 'group', { name: 'Personal' } ) );
	for ( const [ group, target ] of [
		[ clients, clients.getByText( 'Clients' ) ],
		[ personal, personal.getByRole( 'button', { name: 'Personal' } ) ],
	] as const ) {
		const [ row ] = stackRows( [ source ] );
		const restore = pointAt( target );
		try {
			drag( row, 60 );
			expect( target.closest( '[data-site-section]' ) ).toHaveAttribute( 'data-reorder-target' );
			expect( document.querySelector( '[data-reorder-preview]' ) ).toBeVisible();
			fireEvent( window, pointer( 'pointerup', 60 ) );
			source = await group.findByRole( 'button', { name: 'Running site' } );
			expect( source ).toBeVisible();
		} finally {
			restore();
		}
	}
	expect( connector.updateSitesSortOrder ).not.toHaveBeenCalled();
	expect( connector.state.preferences.sidebarSiteSort ).toBe( 'status' );
} );

it.each( [ 'a settings edit', 'a second reorder' ] )(
	'keeps the drop in place through %s while site ranks load',
	async ( change ) => {
		const { connector, queryClient } = await setup( {
			sites: [
				mySite,
				runningSite,
				makeSite( { id: 'three', name: 'Blog' } ),
				makeSite( { id: 'four', name: 'Portfolio' } ),
				makeSite( { id: 'five', name: 'Journal' } ),
				makeSite( { id: 'six', name: 'Microsite' } ),
			],
			preferences: {
				sidebarSiteSort: 'status',
				batchAnnotations: true,
				sidebarSections: [
					{ id: 'personal', name: 'Personal', siteIds: [ 'three', 'four' ] },
					{ id: 'work', name: 'Work', siteIds: [ 'five', 'six' ] },
				],
			},
		} );
		const [ source ] = stackRows( [ await siteButton( 'Running site' ) ] );
		const group = screen.getByRole( 'group', { name: 'Personal' } );
		const header = within( group ).getByRole( 'button', { name: 'Personal' } );
		const blog = within( group ).getByRole( 'button', { name: 'Blog' } );
		const reads = [ deferred< void >(), deferred< void >() ];
		let refreshReads = 0;
		const releaseSites = deferred< void >();
		const getPreferences = connector.getUserPreferences.getMockImplementation()!;
		const getSites = connector.getSites.getMockImplementation()!;
		connector.getUserPreferences.mockImplementation( async () => {
			const preferences = await getPreferences();
			if ( preferences.sidebarSections?.some( ( section ) => section.siteSort === 'manual' ) ) {
				reads[ refreshReads++ ]?.resolve();
			}
			return preferences;
		} );
		connector.getSites.mockImplementation( async () => {
			await releaseSites.promise;
			return getSites();
		} );
		const [ anchor ] = stackRows( [ blog ] );
		vi.mocked( anchor.getBoundingClientRect ).mockReturnValue( new DOMRect( 8, 60, 272, 34 ) );
		const section = group.closest( '[data-site-section]' );
		const restoreHeader = pointAt( header );
		try {
			drag( source, 45 );
			expect( section ).toHaveAttribute( 'data-reorder-target' );
		} finally {
			restoreHeader();
		}
		const restoreRow = pointAt( blog );
		try {
			fireEvent( window, pointer( 'pointermove', 85 ) );
			expect( section ).not.toHaveAttribute( 'data-reorder-target' );
			expect( anchor ).toHaveAttribute( 'data-drop-position', 'after' );
			fireEvent( window, pointer( 'pointerup', 85 ) );
			expect( anchor ).not.toHaveAttribute( 'data-drop-position' );
		} finally {
			restoreRow();
		}
		const publishedSettings: ( boolean | undefined )[] = [];
		const unsubscribe = queryClient.getQueryCache().subscribe( ( event ) => {
			if ( event.type !== 'updated' || event.action.type !== 'success' ) return;
			if ( event.query.queryKey[ 0 ] !== USER_PREFERENCES_QUERY_KEY[ 0 ] ) return;
			const updated = event.query.state.data as UserPreferences;
			if ( updated.sidebarSections?.some( ( section ) => section.siteSort === 'manual' ) )
				publishedSettings.push( updated.batchAnnotations );
		} );
		try {
			await act( async () => {
				await reads[ 0 ].promise;
			} );
			expect( queryClient.getQueryData( USER_PREFERENCES_QUERY_KEY ) ).toMatchObject( {
				sidebarSiteSort: 'status',
			} );
			if ( change === 'a settings edit' ) {
				await act( async () => {
					await connector.setUserPreferences( { batchAnnotations: false } );
					queryClient.setQueryData< UserPreferences >(
						USER_PREFERENCES_QUERY_KEY,
						( current ) => current && { ...current, batchAnnotations: false }
					);
				} );
			} else {
				const work = within( screen.getByRole( 'group', { name: 'Work' } ) );
				const [ journal ] = stackRows( [
					work.getByRole( 'button', { name: 'Journal' } ),
					work.getByRole( 'button', { name: 'Microsite' } ),
				] );
				drag( journal, 60 );
				fireEvent( window, pointer( 'pointerup', 60 ) );
				await act( async () => {
					await reads[ 1 ].promise;
				} );
			}
			expect( source ).toHaveAttribute( 'data-drag-source', 'hidden' );
			expect( source ).toHaveAttribute( 'inert' );
			expect( document.querySelector( '[data-reorder-preview]' ) ).toBeVisible();
			expect(
				within( group ).queryByRole( 'button', { name: 'Running site' } )
			).not.toBeInTheDocument();
		} finally {
			releaseSites.resolve();
		}
		const moved = await within( group ).findByRole( 'button', { name: 'Running site' } );
		await waitFor( () =>
			expect( anchor.nextElementSibling ).toBe( moved.closest( '[data-reorder-id]' ) )
		);
		unsubscribe();
		expect( publishedSettings.length ).toBeGreaterThan( 0 );
		expect( new Set( publishedSettings ) ).toEqual( new Set( [ change === 'a second reorder' ] ) );
		expect( document.querySelector( '[data-reorder-preview]' ) ).not.toBeInTheDocument();
		expect( queryClient.getQueryData( USER_PREFERENCES_QUERY_KEY ) ).toMatchObject( {
			sidebarSiteSort: 'status',
			sidebarSections: [
				{ id: 'personal', siteSort: 'manual' },
				{ id: 'work', siteSort: change === 'a second reorder' ? 'manual' : 'status' },
			],
			batchAnnotations: change === 'a second reorder',
		} );
	}
);

it( 'restores the source row when a cross-section drop fails', async () => {
	const { connector } = await setup( {
		preferences: { sidebarSections: [ { id: 'personal', name: 'Personal', siteIds: [ 'one' ] } ] },
	} );
	const failedSave = deferred< void >();
	connector.setUserPreferences.mockImplementationOnce( () => failedSave.promise );
	const [ source ] = stackRows( [ await siteButton( 'Running site' ) ] );
	const target = screen.getByRole( 'button', { name: 'Personal' } );
	const restore = pointAt( target );
	try {
		drag( source, 60 );
		fireEvent( window, pointer( 'pointerup', 60 ) );
		expect( source ).toHaveAttribute( 'data-drag-source', 'hidden' );
		expect( document.querySelector( '[data-reorder-preview]' ) ).toBeVisible();
	} finally {
		restore();
		failedSave.reject( new Error( 'Save failed' ) );
	}
	await waitFor( () => expect( source ).not.toHaveAttribute( 'data-drag-source' ) );
	expect( source ).not.toHaveAttribute( 'inert' );
	expect( document.querySelector( '[data-reorder-preview]' ) ).not.toBeInTheDocument();
} );

it( 'restores the order within a section when saving a reorder fails', async () => {
	const { connector } = await setup( { preferences: { sidebarSiteSort: 'status' } } );
	connector.setUserPreferences.mockRejectedValueOnce( new Error( 'Save failed' ) );
	const [ source, neighbor ] = stackRows( [
		await siteButton( 'Running site' ),
		await siteButton( 'My site' ),
	] );
	drag( source, 60 );
	expect( source.nextElementSibling ).toBe( neighbor );
	expect( neighbor ).toHaveAttribute( 'data-drop-position', 'after' );
	fireEvent( window, pointer( 'pointerup', 60 ) );
	await waitFor( () => expect( source.nextElementSibling ).toBe( neighbor ) );
	expect( connector.setUserPreferences ).toHaveBeenCalledTimes( 1 );
	expect( connector.state.preferences.sidebarSiteSort ).toBe( 'status' );
} );

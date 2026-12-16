import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalConnector } from './index';

describe( 'createLocalConnector Connect contracts', () => {
	const fetchMock = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'fetch', fetchMock );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	} );

	it( 'keeps a walkthrough abandonment request alive during page exit', async () => {
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await connector.trackEvent( 'studio_walkthrough_action', { outcome: 'abandoned' } );
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/analytics/event',
			expect.objectContaining( { keepalive: true } )
		);
	} );

	it.each( [ false, true ] )( 'detects remote tour support: %s', async ( supported ) => {
		fetchMock.mockResolvedValue(
			Response.json( {
				version: '2.3.1',
				...( supported ? { features: { walkthroughEnrollment: true } } : {} ),
			} )
		);
		vi.stubGlobal(
			'EventSource',
			class {
				close() {}
			}
		);
		vi.spyOn( window, 'setInterval' ).mockReturnValue( 0 as never );
		const connector = createLocalConnector( {
			apiBaseUrl: 'http://localhost:8081',
			remote: { signIn: vi.fn(), signOut: vi.fn(), getBilling: vi.fn() },
		} );
		await connector.init?.();
		expect( connector.capabilities.interactiveTour ).toBe( supported );
	} );

	it.each( [ true, false ] )(
		'persists effort when switching providers (combined write supported: %s)',
		async ( supported ) => {
			const base = 'http://localhost:8081';
			const provider = 'github-copilot';
			const model = 'claude-sonnet-5-5';
			const thinking = 'default';
			fetchMock
				.mockResolvedValueOnce(
					Response.json( {
						version: '2.3.1',
						...( supported && { capabilities: { sessionProviderThinking: true } } ),
					} )
				)
				.mockResolvedValue( new Response( null, { status: 204 } ) );
			vi.stubGlobal( 'EventSource', class {} );
			const connector = createLocalConnector( { apiBaseUrl: base } );
			await connector.init?.();
			await connector.setSessionProvider( 'one', provider, model, thinking );
			const writes = fetchMock.mock.calls
				.slice( 1 )
				.map( ( [ url, request ] ) => [ url, JSON.parse( request.body ) ] );
			expect( writes ).toEqual(
				supported
					? [ [ base + '/api/sessions/one/provider', { provider, model, thinking } ] ]
					: [
							[ base + '/api/sessions/one/provider', { provider, model } ],
							[ base + '/api/sessions/one/thinking', { model, thinking } ],
					  ]
			);
			fetchMock.mockClear();
			await connector.setSessionProvider( 'one', provider, model );
			expect( fetchMock ).toHaveBeenCalledTimes( 1 );
		}
	);

	it( 'reads saved tour progress and clears only the requested field', async () => {
		fetchMock
			.mockResolvedValueOnce(
				Response.json( {
					walkthroughStep: 'create',
					walkthroughPause: { blueprint: 'substrata' },
					walkthroughGallery: 'design',
					annotateHintDismissed: true,
				} )
			)
			.mockResolvedValueOnce( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await expect( connector.getTourProgress() ).resolves.toEqual( {
			step: 'create',
			pause: { blueprint: 'substrata' },
			gallery: 'design',
		} );
		await connector.updateTourProgress( { pause: null } );
		expect( fetchMock ).toHaveBeenLastCalledWith(
			'http://localhost:8081/api/onboarding-hints',
			expect.objectContaining( {
				method: 'PATCH',
				body: JSON.stringify( { walkthroughPause: null } ),
			} )
		);
	} );

	it( 'uploads a picked Blueprint and reads it back for the preview', async () => {
		const file = new File( [ 'zip fixture' ], 'blueprint.zip', { type: 'application/zip' } );
		fetchMock
			.mockResolvedValueOnce( Response.json( { path: '/tmp/upload/blueprint.zip' } ) )
			.mockResolvedValueOnce( Response.json( { landingPage: '/shop' } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await expect( connector.readBlueprint( file ) ).resolves.toEqual( { landingPage: '/shop' } );
		expect( fetchMock ).toHaveBeenLastCalledWith(
			'http://localhost:8081/api/blueprints/read',
			expect.objectContaining( {
				method: 'POST',
				body: JSON.stringify( { path: '/tmp/upload/blueprint.zip' } ),
			} )
		);
	} );

	it( 'uploads the selected library bundle before creating the site', async () => {
		const bundleUrl = 'https://example.test/blueprint.zip';
		const uploadedPath = '/tmp/upload/blueprint.zip';
		fetchMock
			.mockResolvedValueOnce( new Response( 'zip fixture' ) )
			.mockResolvedValueOnce( Response.json( { path: uploadedPath } ) )
			.mockResolvedValueOnce( Response.json( { id: 'site-1' } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await connector.createSite( {
			name: 'Substrata',
			path: '/sites/substrata',
			blueprint: { librarySlug: 'substrata', blueprint: { steps: [] }, bundleUrl },
		} );

		expect( fetchMock ).toHaveBeenCalledTimes( 3 );
		expect( fetchMock ).toHaveBeenNthCalledWith( 1, bundleUrl );
		expect( fetchMock ).toHaveBeenNthCalledWith(
			2,
			'http://localhost:8081/api/uploads?name=blueprint.zip',
			expect.objectContaining( { method: 'POST', body: expect.any( File ) } )
		);
		expect( fetchMock ).toHaveBeenNthCalledWith(
			3,
			'http://localhost:8081/api/sites',
			expect.objectContaining( {
				method: 'POST',
				body: JSON.stringify( {
					name: 'Substrata',
					path: '/sites/substrata',
					blueprint: uploadedPath,
				} ),
			} )
		);
	} );

	it( 'delegates browser selection and site URL opening to the local host', async () => {
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await connector.openSiteUrl( 'site-1', '/wp-admin/', { autoLogin: true } );
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/sites/site-1/open-in-browser',
			expect.objectContaining( {
				method: 'POST',
				body: JSON.stringify( { relativeUrl: '/wp-admin/', autoLogin: true } ),
			} )
		);
	} );

	it( 'forwards skipStart and requests site and connection sets', async () => {
		fetchMock.mockImplementation( async ( input: string | URL | Request ) => {
			const url = String( input );
			if ( url.endsWith( '/api/sites' ) ) {
				return new Response( JSON.stringify( { id: 'site-1' } ) );
			}
			if ( url.includes( '/api/site-defaults/name?base=' ) ) {
				return new Response( JSON.stringify( { name: 'Remote site 2' } ) );
			}
			return new Response( JSON.stringify( [] ) );
		} );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await connector.createSite( {
			name: 'Remote site',
			path: '/sites/remote-site',
			skipStart: true,
		} );
		await connector.listAccountSites( 'wpcom' );
		await connector.getRemoteSites( 'wpcom' );
		await expect( connector.generateNumberedSiteName( 'Remote site', [] ) ).resolves.toBe(
			'Remote site 2'
		);

		const createCall = fetchMock.mock.calls[ 0 ];
		expect( JSON.parse( String( createCall[ 1 ]?.body ) ) ).toMatchObject( { skipStart: true } );
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/remote-sites/wpcom/account',
			expect.any( Object )
		);
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/remote-sites/wpcom',
			expect.any( Object )
		);
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/site-defaults/name?base=Remote%20site',
			expect.any( Object )
		);
	} );

	it( 'keeps a remote site id with slashes in one path segment', async () => {
		fetchMock.mockImplementation( async () => Response.json( null ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		const id = 'deploy@acme.com:/srv/www';

		await connector.getSitePublishStatus( 'site-1', id, 'ssh' );
		await connector.getSiteVisibility( 'ssh', id );

		expect( fetchMock.mock.calls.map( ( [ url ] ) => String( url ) ) ).toEqual( [
			'http://localhost:8081/api/sites/site-1/publish-status/deploy%40acme.com%3A%2Fsrv%2Fwww?provider=ssh',
			'http://localhost:8081/api/remote-sites/ssh/deploy%40acme.com%3A%2Fsrv%2Fwww/visibility',
		] );
	} );

	it( 'preserves the dispatched turn ID in the message request', async () => {
		fetchMock.mockResolvedValue( new Response( JSON.stringify( { runId: 'run-a' } ) ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		const turnId = crypto.randomUUID();
		await connector.continueSession( 'session-a', 'hello', { turnId } );
		expect( JSON.parse( String( fetchMock.mock.calls[ 0 ][ 1 ]?.body ) ) ).toMatchObject( {
			prompt: 'hello',
			turnId,
		} );
	} );

	it.each( [ false, true ] )(
		'only offers remote steering when the server advertises support: %s',
		async ( supported ) => {
			fetchMock.mockResolvedValue(
				Response.json( { version: '2.5.0', capabilities: { agentSteering: supported } } )
			);
			vi.stubGlobal(
				'EventSource',
				class extends EventTarget {
					close() {}
				}
			);
			const connector = createLocalConnector( {
				apiBaseUrl: 'http://localhost:8081',
				remote: {
					signIn: vi.fn(),
					signOut: vi.fn().mockResolvedValue( undefined ),
					getBilling: vi.fn(),
				},
			} );
			expect( connector.steerAgentRun ).toBeUndefined();
			await connector.init?.();
			if ( ! supported ) {
				expect( connector.steerAgentRun ).toBeUndefined();
				return;
			}
			fetchMock.mockResolvedValue( Response.json( true ) );
			await expect(
				connector.steerAgentRun!( 'run/a', 'input-1', { prompt: 'Shorter' } )
			).resolves.toBe( true );
			expect( fetchMock ).toHaveBeenLastCalledWith(
				'http://localhost:8081/api/runs/run%2Fa/steer',
				expect.objectContaining( {
					method: 'POST',
					body: JSON.stringify( { id: 'input-1', payload: { prompt: 'Shorter' } } ),
				} )
			);
		}
	);

	it( 'requests the signup-aware login URL', async () => {
		fetchMock.mockResolvedValue(
			new Response( JSON.stringify( { url: 'https://wordpress.com/start' } ) )
		);
		const popup = {
			closed: false,
			close: vi.fn(),
			location: { href: '' },
		};
		vi.spyOn( window, 'open' ).mockReturnValue( popup as unknown as Window );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		const authenticating = connector.authenticate( true, 'settings', {
			placement: 'settings_ai',
			intent: 'build',
			journey_started_at: 1234,
		} );
		await vi.waitFor( () => expect( popup.location.href ).toBe( 'https://wordpress.com/start' ) );
		window.dispatchEvent(
			new MessageEvent( 'message', {
				origin: window.location.origin,
				data: { type: 'studio-auth-success' },
			} )
		);
		await authenticating;

		expect( String( fetchMock.mock.calls[ 0 ][ 0 ] ) ).toContain( '&signup=1' );
		expect(
			new URL( String( fetchMock.mock.calls[ 0 ][ 0 ] ) ).searchParams.get( 'journey_started_at' )
		).toBe( '1234' );
		expect( popup.location.href ).toBe( 'https://wordpress.com/start' );
	} );

	it( 'does not resolve another browser attempt when a callback arrives', async () => {
		const firstId = crypto.randomUUID();
		const secondId = crypto.randomUUID();
		const popups = [
			{ closed: false, close: vi.fn(), location: { href: '' } },
			{ closed: false, close: vi.fn(), location: { href: '' } },
		];
		const open = vi.spyOn( window, 'open' );
		open
			.mockReturnValueOnce( popups[ 0 ] as unknown as Window )
			.mockReturnValueOnce( popups[ 1 ] as unknown as Window );
		fetchMock
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify( { url: 'https://wordpress.com/first', authAttemptId: firstId } )
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify( { url: 'https://wordpress.com/second', authAttemptId: secondId } )
				)
			);
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		let firstDone = false;
		let secondDone = false;
		const first = connector.authenticate( false, 'settings' ).then( () => {
			firstDone = true;
		} );
		const second = connector.authenticate( true, 'add_site' ).then( () => {
			secondDone = true;
		} );
		await vi.waitFor( () =>
			expect( popups[ 1 ].location.href ).toBe( 'https://wordpress.com/second' )
		);
		window.dispatchEvent(
			new MessageEvent( 'message', {
				origin: window.location.origin,
				data: { type: 'studio-auth-success', auth_attempt_id: firstId },
			} )
		);
		await first;
		expect( firstDone ).toBe( true );
		expect( secondDone ).toBe( false );
		window.dispatchEvent(
			new MessageEvent( 'message', {
				origin: window.location.origin,
				data: { type: 'studio-auth-success', auth_attempt_id: secondId },
			} )
		);
		await second;
		expect( secondDone ).toBe( true );
		expect( open.mock.calls[ 0 ][ 1 ] ).not.toBe( open.mock.calls[ 1 ][ 1 ] );
	} );

	it( 'reads global preferences from the server, not the browser', async () => {
		fetchMock.mockResolvedValue( new Response( JSON.stringify( { editor: 'vscode' } ) ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		// The CLI-install fields are desktop-only, so the connector supplies them.
		await expect( connector.getUserPreferences() ).resolves.toEqual( {
			editor: 'vscode',
			studioCliInstalled: false,
			studioCliExternallyManaged: false,
		} );
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/user-preferences',
			expect.any( Object )
		);
	} );

	it( 'sends cleared preferences as null so the server can unset them', async () => {
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await connector.setUserPreferences( { editor: null, quitSitesBehavior: undefined } );

		const [ url, init ] = fetchMock.mock.calls[ 0 ];
		expect( String( url ) ).toBe( 'http://localhost:8081/api/user-preferences' );
		expect( init?.method ).toBe( 'PATCH' );
		expect( JSON.parse( String( init?.body ) ) ).toEqual( {
			editor: null,
			quitSitesBehavior: null,
		} );
	} );

	it( 'persists the manual site order on the server', async () => {
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await connector.updateSitesSortOrder( [ { siteId: 'site-1', sortOrder: 1000 } ] );

		const [ url, init ] = fetchMock.mock.calls[ 0 ];
		expect( String( url ) ).toBe( 'http://localhost:8081/api/sites/sort-order' );
		expect( JSON.parse( String( init?.body ) ) ).toEqual( {
			updates: [ { siteId: 'site-1', sortOrder: 1000 } ],
		} );
	} );

	it.each( [ undefined, { branchSession: true } ] )(
		'negotiates branching on newer hosts (%j)',
		async ( capabilities ) => {
			vi.stubGlobal(
				'EventSource',
				class {
					close() {}
				}
			);
			fetchMock.mockResolvedValueOnce( Response.json( { version: '2.4.0', capabilities } ) );
			const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
			await connector.init?.();
			if ( ! capabilities ) {
				expect( connector.branchSession ).toBeUndefined();
				return;
			}
			fetchMock.mockResolvedValueOnce( Response.json( { id: 'branched' } ) );
			await expect( connector.branchSession?.( 'source', 'message' ) ).resolves.toMatchObject( {
				id: 'branched',
			} );
			expect( fetchMock ).toHaveBeenLastCalledWith(
				'http://localhost:8081/api/sessions/source/branch',
				expect.objectContaining( {
					method: 'POST',
					body: JSON.stringify( { entryId: 'message' } ),
				} )
			);
		}
	);
	it.each( [ undefined, false, true ] )(
		'enables atomic site reordering and section sorting only when the server advertises them (%s)',
		async ( capability ) => {
			vi.stubGlobal(
				'EventSource',
				class {
					close() {}
				}
			);
			fetchMock.mockResolvedValueOnce(
				Response.json( {
					version: '2.4.0',
					capabilities: { sidebarSiteReorder: capability, sidebarSectionSort: capability },
				} )
			);
			const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
			await connector.init?.();
			expect( connector.capabilities.sidebarSiteReorder ).toBe( capability === true );
			expect( connector.capabilities.sidebarSectionSort ).toBe( capability === true );
		}
	);

	it.each( [ undefined, true ] )(
		'offers checkpoints only when the server reports them (%s)',
		async ( checkpoints ) => {
			vi.stubGlobal(
				'EventSource',
				class {
					close() {}
				}
			);
			fetchMock.mockResolvedValueOnce(
				Response.json( { version: '2.4.0', capabilities: { checkpoints } } )
			);
			const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
			await connector.init?.();
			expect( connector.capabilities.checkpoints ).toBe( checkpoints === true );
		}
	);

	it( 'reaches a site’s checkpoints through the server’s routes', async () => {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );

		await connector.restoreCheckpoint( 'site 1', 'a1b2' );
		await connector.deleteCheckpoint( 'site 1', 'a1b2' );
		await connector.deleteAllCheckpoints( 'site 1' );
		fetchMock.mockResolvedValueOnce( Response.json( { bytes: 2048 } ) );
		expect( await connector.getCheckpointStorage( 'site 1' ) ).toBe( 2048 );

		expect(
			fetchMock.mock.calls.map( ( [ url, init ] ) => [ String( url ), init?.method ?? 'GET' ] )
		).toEqual( [
			[ 'http://localhost:8081/api/sites/site%201/checkpoints/a1b2/restore', 'POST' ],
			[ 'http://localhost:8081/api/sites/site%201/checkpoints/a1b2', 'DELETE' ],
			[ 'http://localhost:8081/api/sites/site%201/checkpoints', 'DELETE' ],
			[ 'http://localhost:8081/api/sites/site%201/checkpoints/storage', 'GET' ],
		] );
	} );

	it( 'preserves the reply reference on send', async () => {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		expect( connector.capabilities.messageReplies ).toBe( true );
		const reply = { sessionId: 'source', entryId: 'message', excerpt: 'Earlier message' };
		fetchMock.mockResolvedValueOnce( Response.json( { runId: 'reply-run' } ) );
		await connector.continueSession( 'chat', 'Which part?', { reply } );
		const body = JSON.parse( String( fetchMock.mock.calls.at( -1 )![ 1 ]?.body ) );
		expect( body ).toMatchObject( { prompt: 'Which part?', reply } );
	} );

	it( 'relays the sync activity on the local server event stream', async () => {
		fetchMock.mockResolvedValueOnce( Response.json( { version: '2.4.0' } ) );
		const stream: { onMessage?: ( event: MessageEvent ) => void } = {};
		class MockEventSource {
			set onmessage( listener: ( event: MessageEvent ) => void ) {
				stream.onMessage = listener;
			}

			close() {}
		}
		vi.stubGlobal( 'EventSource', MockEventSource );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		const listener = vi.fn();
		await connector.init?.();
		connector.onSyncActivity( listener );

		const event = { siteId: 'site-1', activity: { kind: 'pending', direction: 'pull' } };
		stream.onMessage?.(
			new MessageEvent( 'message', {
				data: JSON.stringify( { channel: 'sync-activity', payload: event } ),
			} )
		);

		expect( listener ).toHaveBeenCalledWith( event );
	} );
} );

// Missing routes make `api()` throw and the button silently never appear, so
// pin the exact URLs.
describe( 'createLocalConnector debug log', () => {
	const fetchMock = vi.fn();

	beforeEach( () => {
		vi.clearAllMocks();
		vi.stubGlobal( 'fetch', fetchMock );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	} );

	it( 'unwraps the existence check', async () => {
		fetchMock.mockResolvedValue( new Response( JSON.stringify( { exists: true } ) ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await expect( connector.siteDebugLogExists( 'site-1' ) ).resolves.toBe( true );
		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/sites/site-1/debug-log',
			expect.any( Object )
		);
	} );

	it( 'asks the server to open the log', async () => {
		fetchMock.mockResolvedValue( new Response( null, { status: 204 } ) );
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );

		await connector.openSiteDebugLog( 'site-1' );

		expect( fetchMock ).toHaveBeenCalledWith(
			'http://localhost:8081/api/sites/site-1/debug-log/open',
			expect.objectContaining( { method: 'POST' } )
		);
	} );
} );

describe( 'createLocalConnector menu shortcuts', () => {
	it( 'binds the application menu’s accelerators in the page', () => {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		const toggleSidebar = vi.fn();
		const togglePanel = vi.fn();
		const openSettings = vi.fn();
		const addSite = vi.fn();
		const newChat = vi.fn();
		const unsubscribe = [
			connector.onToggleSidebar( toggleSidebar ),
			connector.onTogglePanel( togglePanel ),
			connector.onOpenSettings( openSettings ),
			connector.onAddSite( addSite ),
			connector.onNewChat( newChat ),
		];

		const press = ( init: KeyboardEventInit ) =>
			document.body.dispatchEvent(
				new KeyboardEvent( 'keydown', { ctrlKey: true, bubbles: true, cancelable: true, ...init } )
			);
		expect( press( { key: 'b', code: 'KeyB' } ) ).toBe( false );
		press( { key: 'B', code: 'KeyB', shiftKey: true } );
		press( { key: ',', code: 'Comma' } );
		press( { key: 'n', code: 'KeyN' } );
		press( { key: 'N', code: 'KeyN', shiftKey: true } );
		unsubscribe.forEach( ( stop ) => stop() );
		press( { key: 'b', code: 'KeyB' } );

		expect( toggleSidebar ).toHaveBeenCalledTimes( 1 );
		expect( togglePanel ).toHaveBeenCalledTimes( 1 );
		expect( openSettings ).toHaveBeenCalledTimes( 1 );
		expect( addSite ).toHaveBeenCalledTimes( 1 );
		expect( newChat ).toHaveBeenCalledTimes( 1 );
	} );
} );

it( 'passes telemetry site lookup context outside the event properties', async () => {
	const send = vi.fn().mockResolvedValue( new Response( null, { status: 204 } ) );
	vi.stubGlobal( 'fetch', send );
	try {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await connector.trackEvent( 'studio_sync_connect', { success: true }, 'operational-id' );
		expect( send ).toHaveBeenCalledWith(
			'http://localhost:8081/api/analytics/event',
			expect.objectContaining( {
				body: JSON.stringify( {
					eventName: 'studio_sync_connect',
					props: { success: true },
					siteId: 'operational-id',
				} ),
			} )
		);
	} finally {
		vi.unstubAllGlobals();
	}
} );

it.each( [
	[ 'exportFullSite', 'full' ],
	[ 'exportDatabase', 'database' ],
] as const )( 'announces %s before preparing the browser download', async ( method, mode ) => {
	const onStarted = vi.fn();
	const fetchMock = vi.fn( async () => {
		expect( onStarted ).toHaveBeenCalledOnce();
		return new Response( 'backup', {
			headers: { 'Content-Disposition': 'attachment; filename="ocean.zip"' },
		} );
	} );
	vi.stubGlobal( 'fetch', fetchMock );
	vi.stubGlobal(
		'URL',
		class extends URL {
			static createObjectURL = vi.fn().mockReturnValue( 'blob:export' );
			static revokeObjectURL = vi.fn();
		}
	);
	const click = vi.spyOn( HTMLAnchorElement.prototype, 'click' ).mockImplementation( () => {} );
	try {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await expect( connector[ method ]( 'site-1', { onStarted } ) ).resolves.toBe( 'ocean.zip' );
		expect( fetchMock ).toHaveBeenCalledWith(
			`http://localhost:8081/api/sites/site-1/export?mode=${ mode }`
		);
		expect( click ).toHaveBeenCalledOnce();
	} finally {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
} );

describe( 'createLocalConnector for a remote server', () => {
	const FIVE_MINUTES = 5 * 60_000;
	let fetchMock: ReturnType< typeof vi.fn >;
	let streams: { url: string; closed: boolean }[];
	let focused: ReturnType< typeof vi.spyOn >;
	let visibility: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.useFakeTimers( { toFake: [ 'setInterval', 'setTimeout', 'Date' ] } );
		streams = [];
		class MockEventSource {
			static CLOSED = 2;
			closed = false;
			get readyState() {
				return this.closed ? 2 : 1;
			}
			constructor( readonly url: string ) {
				streams.push( this );
			}
			close() {
				this.closed = true;
			}
		}
		vi.stubGlobal( 'EventSource', MockEventSource );
		fetchMock = vi.fn( async () => Response.json( { version: '9.0.0' } ) );
		vi.stubGlobal( 'fetch', fetchMock );
		focused = vi.spyOn( document, 'hasFocus' ).mockReturnValue( true );
		visibility = vi.spyOn( document, 'visibilityState', 'get' ).mockReturnValue( 'visible' );
	} );

	afterEach( () => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	} );

	// Each test uses its own origin: connectors from earlier tests keep listening to the page.
	async function start( origin: string ) {
		const connector = createLocalConnector( {
			apiBaseUrl: origin,
			remote: { signIn: vi.fn(), signOut: vi.fn(), getBilling: vi.fn() },
		} );
		await connector.init?.();
		return connector;
	}
	const streamsOf = ( origin: string ) =>
		streams.filter( ( { url } ) => url === `${ origin }/api/events` );
	const checkIns = ( origin: string ) =>
		fetchMock.mock.calls.filter( ( [ url ] ) => url === `${ origin }/api/health` ).length;

	it( 'only enables chat mentions on servers that advertise the search tool', async () => {
		expect( ( await start( 'https://no-mentions.cloud.test' ) ).capabilities.chatMentions ).toBe(
			false
		);
		fetchMock.mockImplementation( async () =>
			Response.json( { version: '9.0.0', capabilities: { chatMentions: true } } )
		);
		expect( ( await start( 'https://mentions.cloud.test' ) ).capabilities.chatMentions ).toBe(
			true
		);
	} );
	it( 'gates newer features on the server version', async () => {
		expect( ( await start( 'https://new.cloud.test' ) ).capabilities ).toMatchObject( {
			globalSkills: true,
			skillEditing: true,
			messageReplies: true,
		} );
		fetchMock.mockImplementation( async () => Response.json( { version: '2.4.0' } ) );
		expect( ( await start( 'https://old.cloud.test' ) ).capabilities ).toMatchObject( {
			globalSkills: false,
			skillEditing: false,
			messageReplies: false,
		} );
	} );

	it( 'keeps the event stream open only while the page has focus', async () => {
		await start( 'https://m1.cloud.test' );
		const opened = streamsOf( 'https://m1.cloud.test' );
		expect( opened ).toHaveLength( 1 );

		focused.mockReturnValue( false );
		window.dispatchEvent( new Event( 'blur' ) );
		vi.advanceTimersByTime( 0 );
		expect( opened[ 0 ].closed ).toBe( true );

		focused.mockReturnValue( true );
		window.dispatchEvent( new Event( 'focus' ) );
		expect( streamsOf( 'https://m1.cloud.test' ) ).toHaveLength( 2 );
		expect( streamsOf( 'https://m1.cloud.test' )[ 1 ].closed ).toBe( false );
	} );

	it( 'checks in after five minutes without a request while the page has focus, and on focus', async () => {
		const connector = await start( 'https://m2.cloud.test' );
		vi.advanceTimersByTime( FIVE_MINUTES - 60_000 );
		void connector.getSites().catch( () => undefined );
		vi.advanceTimersByTime( FIVE_MINUTES - 30_000 );
		expect( checkIns( 'https://m2.cloud.test' ) ).toBe( 0 );
		vi.advanceTimersByTime( 30_000 );
		expect( checkIns( 'https://m2.cloud.test' ) ).toBe( 1 );

		focused.mockReturnValue( false );
		window.dispatchEvent( new Event( 'blur' ) );
		vi.advanceTimersByTime( FIVE_MINUTES * 2 );
		expect( checkIns( 'https://m2.cloud.test' ) ).toBe( 1 );

		focused.mockReturnValue( true );
		window.dispatchEvent( new Event( 'focus' ) );
		expect( checkIns( 'https://m2.cloud.test' ) ).toBe( 2 );
	} );

	it( 'closes the event stream and stops checking in while the page is hidden', async () => {
		await start( 'https://m3.cloud.test' );

		visibility.mockReturnValue( 'hidden' );
		document.dispatchEvent( new Event( 'visibilitychange' ) );
		expect( streamsOf( 'https://m3.cloud.test' )[ 0 ].closed ).toBe( true );
		vi.advanceTimersByTime( FIVE_MINUTES * 2 );
		expect( checkIns( 'https://m3.cloud.test' ) ).toBe( 0 );

		visibility.mockReturnValue( 'visible' );
		document.dispatchEvent( new Event( 'visibilitychange' ) );
		expect( streamsOf( 'https://m3.cloud.test' ) ).toHaveLength( 2 );
		expect( checkIns( 'https://m3.cloud.test' ) ).toBe( 1 );
	} );

	it( 'never checks in with a local server', async () => {
		const connector = createLocalConnector( { apiBaseUrl: 'http://localhost:8081' } );
		await connector.init?.();
		focused.mockReturnValue( false );
		window.dispatchEvent( new Event( 'blur' ) );
		vi.advanceTimersByTime( FIVE_MINUTES * 2 );
		focused.mockReturnValue( true );
		window.dispatchEvent( new Event( 'focus' ) );

		expect( checkIns( 'http://localhost:8081' ) ).toBe( 0 );
	} );
} );

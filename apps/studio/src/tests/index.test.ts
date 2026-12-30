/**
 * @vitest-environment node
 */
import fs from 'fs';
import { normalize } from 'path';
import { vol } from 'memfs';
import { vi, beforeAll, afterAll } from 'vitest';
import { createMainWindow, getMainWindow } from 'src/main-window';

// Each test loads the whole main process again, which takes seconds on a busy machine.
vi.setConfig( { testTimeout: 20_000 } );

vi.mock( 'fs' );
vi.mock( 'src/logging' );
vi.mock( '@studio/providers/ssh-owner' );
vi.mock( 'src/main-window' );
vi.mock( 'src/updates' );
vi.mock( '@sentry/electron/main', () => ( {
	init: vi.fn(),
	captureException: vi.fn(),
	captureMessage: vi.fn(),
	setUser: vi.fn(),
	setTag: vi.fn(),
} ) );
vi.mock( import( 'src/lib/bump-stats' ), async ( importOriginal ) => {
	const actual = await importOriginal();
	return {
		...actual,
		bumpStat: vi.fn(),
		bumpAggregatedUniqueStat: vi.fn().mockResolvedValue( undefined ),
	};
} );
vi.mock( 'atomically', () => ( {
	readFile: vi.fn().mockResolvedValue( Buffer.from( JSON.stringify( { sites: [] } ) ) ),
	writeFile: vi.fn(),
} ) );
vi.mock( 'src/modules/cli/lib/execute-command', () => {
	const mockEventEmitter = {
		on: vi.fn().mockImplementation( ( event: string, callback: ( ...args: any[] ) => void ) => {
			if ( event === 'started' ) {
				setTimeout( () => callback(), 0 );
			}
			if ( event === 'success' ) {
				setTimeout( () => callback( { result: { stdout: '[]', stderr: '' } } ), 0 );
			}
			return mockEventEmitter;
		} ),
		emit: vi.fn(),
		removeAllListeners: vi.fn(),
	};
	const mockChildProcess = {
		on: vi.fn(),
		removeAllListeners: vi.fn(),
		kill: vi.fn(),
	};
	return {
		executeCliCommand: vi.fn().mockReturnValue( [ mockEventEmitter, mockChildProcess ] ),
		getTracksOriginEnv: vi.fn( () => 'studio-ui:v1' ),
		stopCliCommands: vi.fn(),
	};
} );
vi.mock( 'src/modules/cli/lib/windows-installation-manager', () => ( {
	autoInstallWindowsCliIfNeeded: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( 'src/modules/cli/lib/macos-installation-manager', () => ( {
	autoInstallMacOSCliIfNeeded: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( 'src/modules/cli/lib/linux-installation-manager', () => ( {
	autoInstallLinuxCliIfNeeded: vi.fn().mockResolvedValue( undefined ),
} ) );
vi.mock( 'electron-squirrel-startup', () => ( { default: false } ) );
vi.mock( 'electron-devtools-installer', () => ( {
	installExtension: vi.fn().mockResolvedValue( { id: 'test-extension' } ),
	REACT_DEVELOPER_TOOLS: { id: 'fmkadmapgofadopljbjfkapdkoienihi' },
} ) );

vol.mkdirSync( normalize( '/path/to/app/temp/com.wordpress.studio' ), { recursive: true } );

const mockWatcher = {
	close: vi.fn(),
};
vi.mocked( fs.watch, { partial: true } ).mockReturnValue( mockWatcher );

type OnBeforeSendHeadersListener = (
	details: { requestHeaders: Record< string, string > },
	callback: ( response: { requestHeaders: Record< string, string > } ) => void
) => void;

function mockElectron() {
	const mockedEvents: Record< string, ( ...args: any[] ) => Promise< void > > = {};

	vi.doMock( 'electron', () => {
		return {
			app: {
				on: vi.fn().mockImplementation( ( event, callback ) => {
					mockedEvents[ event ] = callback;
				} ),
				off: vi.fn(),
				getVersion: vi.fn().mockReturnValue( '1.0.0' ),
				getPath: vi.fn().mockImplementation( ( name: string ) => {
					switch ( name ) {
						case 'home':
							return '/mock/home/path';
						case 'appData':
							return process.platform === 'win32'
								? 'C:\\Users\\TestUser\\AppData\\Roaming'
								: '/mock/home/path/.config';
						case 'userData':
							return '/mock/user/data';
						default:
							return '/mock/path';
					}
				} ),
				requestSingleInstanceLock: vi.fn().mockReturnValue( true ),
				quit: vi.fn(),
				exit: vi.fn(),
				relaunch: vi.fn(),
				setName: vi.fn(),
				setAsDefaultProtocolClient: vi.fn(),
				enableSandbox: vi.fn(),
				commandLine: { hasSwitch: vi.fn().mockReturnValue( false ) },
				setAppLogsPath: vi.fn(),
				getLocale: vi.fn().mockReturnValue( 'en-US' ),
				getSystemLocale: vi.fn().mockReturnValue( 'en-US' ),
				isPackaged: false,
			},
			session: {
				defaultSession: {
					extensions: {
						getAllExtensions: vi.fn().mockReturnValue( [] ),
						loadExtension: vi.fn().mockResolvedValue( { id: 'test-extension' } ),
					},
					serviceWorkers: {
						startWorkerForScope: vi.fn().mockResolvedValue( undefined ),
					},
					setPermissionRequestHandler: vi.fn(),
					webRequest: {
						onBeforeSendHeaders: vi.fn(),
						onHeadersReceived: vi.fn(),
					},
				},
			},
			BrowserWindow: Object.assign( vi.fn(), {
				getAllWindows: vi.fn().mockReturnValue( [] ),
				fromWebContents: vi.fn().mockReturnValue( { getContentBounds: () => ( { width: 960 } ) } ),
				getFocusedWindow: vi.fn().mockReturnValue( null ),
			} ),
			ipcMain: {
				on: vi.fn(),
				handle: vi.fn(),
			},
			Menu: {
				setApplicationMenu: vi.fn(),
				buildFromTemplate: vi.fn().mockReturnValue( { popup: vi.fn() } ),
			},
			globalShortcut: {
				register: vi.fn(),
				unregister: vi.fn(),
				unregisterAll: vi.fn(),
			},
			dialog: {
				showMessageBox: vi.fn(),
				showMessageBoxSync: vi.fn(),
			},
			shell: {
				openExternal: vi.fn().mockResolvedValue( undefined ),
			},
			clipboard: { writeText: vi.fn() },
		};
	} );

	return { mockedEvents };
}

// Silence `console.log`, `console.warn`, and `console.error` output
beforeAll( () => {
	vi.spyOn( console, 'log' ).mockImplementation( () => {} );
	vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
	vi.spyOn( console, 'error' ).mockImplementation( () => {} );
} );

afterAll( () => {
	vi.spyOn( console, 'log' ).mockRestore();
	vi.spyOn( console, 'warn' ).mockRestore();
	vi.spyOn( console, 'error' ).mockRestore();
} );

// `process.getuid` does not exist on Windows, so it is set rather than spied on.
function stubUid( uid: number ) {
	const original = process.getuid;
	process.getuid = () => uid;
	return () => {
		process.getuid = original;
	};
}

describe( 'App initialization', () => {
	it( 'keeps starting when a startup task fails', async () => {
		const { mockedEvents } = mockElectron();
		vi.resetModules();
		const { app } = await import( 'electron' );
		const startupTasks = await import( '@studio/common/lib/startup-tasks' );
		vi.spyOn( startupTasks, 'runStartupTasks' ).mockRejectedValueOnce( new Error( 'EACCES' ) );

		await import( '../index' );
		await mockedEvents.ready();

		expect( createMainWindow ).toHaveBeenCalledOnce();
		expect( app.exit ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'saved by a newer Studio CLI', 'too-new', 'Update WordPress Studio' ],
		[ 'unreadable', 'unreadable', 'Could not read your settings' ],
	] )( 'quits when the config file is %s', async ( _label, failure, message ) => {
		const { mockedEvents } = mockElectron();
		vi.resetModules();
		const { app, dialog } = await import( 'electron' );
		const store = await import( '@studio/common/lib/config/store' );
		const error =
			failure === 'too-new'
				? new store.ConfigTooNewError( 2 )
				: new Error( 'EACCES: permission denied' );
		const readSpy = vi.spyOn( store, 'readConfig' ).mockRejectedValue( error );
		try {
			await import( '../index' );
			await mockedEvents.ready();

			expect( createMainWindow ).not.toHaveBeenCalled();
			expect( app.exit ).toHaveBeenCalledWith( 1 );
			expect( dialog.showMessageBox ).toHaveBeenCalledWith(
				expect.objectContaining( { type: 'error', message } )
			);
		} finally {
			readSpy.mockRestore();
		}
	} );
	it( 'still sandboxes when started with --no-sandbox as a regular user', async () => {
		mockElectron();
		vi.resetModules();
		const { app } = await import( 'electron' );
		vi.mocked( app.commandLine.hasSwitch ).mockImplementation(
			( name: string ) => name === 'no-sandbox'
		);
		const restoreUid = stubUid( 1000 );
		await import( '../index' );
		restoreUid();

		expect( app.enableSandbox ).toHaveBeenCalled();
	} );

	it( 'leaves the sandbox off when started with --no-sandbox as root on Linux, as in a container', async () => {
		mockElectron();
		vi.resetModules();
		const { app } = await import( 'electron' );
		vi.mocked( app.commandLine.hasSwitch ).mockImplementation(
			( name: string ) => name === 'no-sandbox'
		);
		const originalProcessPlatform = process.platform;
		Object.defineProperty( process, 'platform', { value: 'linux' } );
		const restoreUid = stubUid( 0 );
		await import( '../index' );
		restoreUid();
		Object.defineProperty( process, 'platform', { value: originalProcessPlatform } );

		expect( app.enableSandbox ).not.toHaveBeenCalled();
	} );

	it( 'should identify YouTube embed requests with the Studio referrer', async () => {
		const { mockedEvents } = mockElectron();
		vi.resetModules();
		const { session } = await import( 'electron' );
		await import( '../index' );

		await mockedEvents.ready();
		const onBeforeSendHeaders = session.defaultSession.webRequest
			.onBeforeSendHeaders as unknown as ReturnType< typeof vi.fn >;

		expect( onBeforeSendHeaders ).toHaveBeenCalledWith(
			{
				urls: [
					'https://*.youtube.com/embed/*',
					'https://youtube.com/embed/*',
					'https://*.youtube-nocookie.com/embed/*',
					'https://youtube-nocookie.com/embed/*',
				],
			},
			expect.any( Function )
		);

		const listener = onBeforeSendHeaders.mock.calls[ 0 ][ 1 ] as OnBeforeSendHeadersListener;
		const callback = vi.fn();
		listener(
			{
				requestHeaders: {
					Accept: 'text/html',
					referer: 'http://localhost:5173/',
				},
			},
			callback
		);

		expect( callback ).toHaveBeenCalledWith( {
			requestHeaders: {
				Accept: 'text/html',
				Referer: 'https://wordpress.studio/',
			},
		} );
	} );

	describe( 'app zoom in the site preview', () => {
		async function captureWebContents( contentsType: string ) {
			const { mockedEvents } = mockElectron();
			vi.resetModules();
			await import( '../index' );
			await mockedEvents.ready();

			const contents = {
				getType: () => contentsType,
				on: vi.fn(),
				setWindowOpenHandler: vi.fn(),
				isDestroyed: vi.fn().mockReturnValue( false ),
				getZoomLevel: vi.fn().mockReturnValue( 0.5 ),
				setZoomLevel: vi.fn(),
			};
			await mockedEvents[ 'web-contents-created' ]( {}, contents );

			const onNavigate = contents.on.mock.calls.find(
				( [ event ] ) => event === 'did-navigate'
			)?.[ 1 ] as ( () => void ) | undefined;

			return { contents, onNavigate };
		}

		it( 'pins a site preview back to 1:1 after Electron re-applies the app zoom on navigation', async () => {
			const { contents, onNavigate } = await captureWebContents( 'webview' );

			onNavigate?.();
			// Electron's own zoom observer runs after `did-navigate`, so the reset is deferred a tick.
			expect( contents.setZoomLevel ).not.toHaveBeenCalled();
			await new Promise( ( resolve ) => setImmediate( resolve ) );

			expect( contents.setZoomLevel ).toHaveBeenCalledWith( 0 );
		} );

		it( 'leaves web contents outside the site preview alone', async () => {
			const { onNavigate } = await captureWebContents( 'window' );

			expect( onNavigate ).toBeUndefined();
		} );
	} );

	describe( 'find in the site preview', () => {
		it( 'asks the window to open find when the preview guest receives the find shortcut', async () => {
			const { mockedEvents } = mockElectron();
			vi.resetModules();
			await import( '../index' );
			await mockedEvents.ready();

			const host = { isDestroyed: () => false, send: vi.fn() };
			const contents = {
				id: 7,
				getType: () => 'webview',
				hostWebContents: host,
				on: vi.fn(),
				setWindowOpenHandler: vi.fn(),
				isDestroyed: vi.fn().mockReturnValue( false ),
			};
			await mockedEvents[ 'web-contents-created' ]( {}, contents );
			const onInput = contents.on.mock.calls.find(
				( [ event ] ) => event === 'before-input-event'
			)?.[ 1 ] as ( event: { preventDefault: () => void }, input: Electron.Input ) => void;
			const event = { preventDefault: vi.fn() };
			onInput( event, {
				type: 'keyDown',
				key: 'f',
				code: 'KeyF',
				isAutoRepeat: false,
				isComposing: false,
				shift: false,
				control: process.platform !== 'darwin',
				alt: false,
				meta: process.platform === 'darwin',
				location: 0,
				modifiers: [],
			} as Electron.Input );

			expect( event.preventDefault ).toHaveBeenCalled();
			expect( host.send ).toHaveBeenCalledWith( 'preview-find', { guestId: 7 } );
		} );
	} );

	describe( 'unsaved changes in the site preview', () => {
		// Electron inverts the usual contract here: `preventDefault()` on
		// `will-prevent-unload` *allows* the page to be unloaded, and doing
		// nothing keeps the user on the page.
		async function captureUnloadListener( contentsType: string ) {
			const { mockedEvents } = mockElectron();
			vi.resetModules();
			const electron = await import( 'electron' );
			await import( '../index' );
			await mockedEvents.ready();

			const contents = {
				getType: () => contentsType,
				on: vi.fn(),
				setWindowOpenHandler: vi.fn(),
			};
			await mockedEvents[ 'web-contents-created' ]( {}, contents );

			const listener = contents.on.mock.calls.find(
				( [ event ] ) => event === 'will-prevent-unload'
			)?.[ 1 ] as ( ( event: { preventDefault: () => void } ) => void ) | undefined;

			return { listener, dialog: electron.dialog };
		}

		it( 'should unload the page when the user chooses to leave', async () => {
			const { listener, dialog } = await captureUnloadListener( 'webview' );
			vi.mocked( dialog.showMessageBoxSync ).mockReturnValue( 0 );
			const event = { preventDefault: vi.fn() };

			listener?.( event );

			expect( dialog.showMessageBoxSync ).toHaveBeenCalledWith(
				expect.objectContaining( {
					message: 'Leave page with unsaved changes?',
					buttons: [ 'Leave', 'Stay' ],
				} )
			);
			expect( event.preventDefault ).toHaveBeenCalled();
		} );

		it( 'should keep the page when the user chooses to stay', async () => {
			const { listener, dialog } = await captureUnloadListener( 'webview' );
			vi.mocked( dialog.showMessageBoxSync ).mockReturnValue( 1 );
			const event = { preventDefault: vi.fn() };

			listener?.( event );

			expect( dialog.showMessageBoxSync ).toHaveBeenCalled();
			expect( event.preventDefault ).not.toHaveBeenCalled();
		} );

		it( 'should not prompt for web contents outside the site preview', async () => {
			const { listener, dialog } = await captureUnloadListener( 'window' );
			const event = { preventDefault: vi.fn() };

			expect( listener ).toBeDefined();
			listener?.( event );

			expect( dialog.showMessageBoxSync ).not.toHaveBeenCalled();
			expect( event.preventDefault ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'popups from the site preview', () => {
		type Listener = ( ...args: any[] ) => void;
		type WindowOpenHandler = ( details: { url: string; disposition?: string } ) => unknown;

		function findListener( on: ReturnType< typeof vi.fn >, eventName: string ) {
			return on.mock.calls.find( ( [ event ] ) => event === eventName )?.[ 1 ] as
				| Listener
				| undefined;
		}

		async function capturePopupHandling( contentsType: string ) {
			const { mockedEvents } = mockElectron();
			vi.resetModules();
			await import( '../index' );
			await mockedEvents.ready();
			const { shell } = await import( 'electron' );

			const contents = {
				id: 7,
				downloadURL: vi.fn(),
				copyImageAt: vi.fn(),
				inspectElement: vi.fn(),
				navigationHistory: { canGoBack: () => true, canGoForward: () => false },
				hostWebContents: {
					isDestroyed: () => false,
					send: vi.fn(),
					getZoomFactor: () => 1,
				},
				getType: () => contentsType,
				getURL: () => 'http://localhost:8881/wp-admin/post.php?post=1&action=edit',
				on: vi.fn(),
				once: vi.fn(),
				setWindowOpenHandler: vi.fn(),
				isDestroyed: vi.fn().mockReturnValue( false ),
				loadURL: vi.fn().mockResolvedValue( undefined ),
			};
			await mockedEvents[ 'web-contents-created' ]( {}, contents );

			const windowOpenHandler = contents.setWindowOpenHandler.mock
				.calls[ 0 ]?.[ 0 ] as WindowOpenHandler;

			function createPopup() {
				const popup = {
					isDestroyed: vi.fn().mockReturnValue( false ),
					destroy: vi.fn(),
					webContents: { on: vi.fn() },
				};
				findListener( contents.on, 'did-create-window' )?.( popup );
				return popup;
			}

			return { contents, shell, windowOpenHandler, createPopup };
		}

		it( 'loads popup links in the site preview', async () => {
			const { contents, windowOpenHandler } = await capturePopupHandling( 'webview' );

			const result = windowOpenHandler( { url: 'http://localhost:8881/hello-world/' } );

			expect( result ).toEqual( { action: 'deny' } );
			expect( contents.loadURL ).toHaveBeenCalledWith( 'http://localhost:8881/hello-world/' );
		} );

		it( 'opens popup links to other sites in the system browser', async () => {
			const { contents, shell, windowOpenHandler } = await capturePopupHandling( 'webview' );

			const result = windowOpenHandler( { url: 'https://wordpress.org/' } );

			expect( result ).toEqual( { action: 'deny' } );
			expect( shell.openExternal ).toHaveBeenCalledWith( 'https://wordpress.org/' );
			expect( contents.loadURL ).not.toHaveBeenCalled();
		} );

		it( 'requests a Studio tab when a same-site link is opened in the background', async () => {
			const { contents, shell, windowOpenHandler } = await capturePopupHandling( 'webview' );
			const url = 'http://localhost:8881/hello-world/';

			expect( windowOpenHandler( { url, disposition: 'background-tab' } ) ).toEqual( {
				action: 'deny',
			} );
			expect( contents.hostWebContents.send ).toHaveBeenCalledWith( 'preview-action', {
				action: 'open-link',
				guestId: 7,
				url,
			} );
			expect( contents.loadURL ).not.toHaveBeenCalled();
			expect( shell.openExternal ).not.toHaveBeenCalled();
		} );

		it( 'offers Annotate only on enabled guests and sends the clicked position', async () => {
			const { contents } = await capturePopupHandling( 'webview' );
			const { Menu } = await import( 'electron' );
			const browser = await import( 'src/lib/preview-browser' );
			const enabled = vi.spyOn( browser, 'canAnnotateWebview' ).mockReturnValue( true );
			const open = () => {
				findListener( contents.on, 'context-menu' )?.( {}, { x: 17, y: 42 } );
				return vi
					.mocked( Menu.buildFromTemplate )
					.mock.lastCall![ 0 ].find( ( item ) => item.label === 'Annotate' );
			};
			const item = open();
			item?.click?.( item as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent );
			expect( contents.hostWebContents.send ).toHaveBeenCalledWith( 'preview-action', {
				guestId: 7,
				action: 'annotate',
				x: 17,
				y: 42,
			} );
			enabled.mockRestore();
			expect( open() ).toBeUndefined();
		} );

		it.each( [ true, false ] )(
			'groups image actions (chat accepts images: %s)',
			async ( acceptsImages ) => {
				const { contents } = await capturePopupHandling( 'webview' );
				const { Menu } = await import( 'electron' );
				const browser = await import( 'src/lib/preview-browser' );
				const enabled = vi.spyOn( browser, 'canAnnotateWebview' ).mockReturnValue( true );
				const canAttach = vi
					.spyOn( browser, 'canAttachWebviewImage' )
					.mockReturnValue( acceptsImages );
				const srcURL = 'https://example.org/photo.png';
				findListener( contents.on, 'context-menu' )?.(
					{},
					{ mediaType: 'image', srcURL, x: 12, y: 25, hasImageContents: true }
				);
				const items = vi.mocked( Menu.buildFromTemplate ).mock.lastCall![ 0 ];
				expect( items.map( ( item ) => item.label ?? item.type ) ).toEqual( [
					'Annotate',
					'separator',
					...( acceptsImages ? [ 'Attach image to chat' ] : [] ),
					'Save image as…',
					'Copy image',
					'separator',
					'Inspect',
				] );
				enabled.mockRestore();
				canAttach.mockRestore();
				for ( const item of items.slice( acceptsImages ? 3 : 2 ) )
					item.click?.( item as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent );
				expect( contents.downloadURL ).toHaveBeenCalledWith( srcURL );
				expect( contents.copyImageAt ).toHaveBeenCalledWith( 12, 25 );
				expect( contents.inspectElement ).toHaveBeenCalledWith( 12, 25 );
			}
		);
		it.each( [
			[ {}, [ 'Back', 'Forward', 'Reload', 'Inspect' ] ],
			[ { selectionText: 'Selected' }, [ 'Copy', 'Inspect' ] ],
			[
				{ isEditable: true, editFlags: { canPaste: true } },
				[ 'Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all', 'Inspect' ],
			],
		] as const )( 'offers actions for %j', async ( params, labels ) => {
			const { contents } = await capturePopupHandling( 'webview' );
			const { Menu } = await import( 'electron' );
			findListener( contents.on, 'context-menu' )?.( {}, params );
			const items = vi.mocked( Menu.buildFromTemplate ).mock.lastCall![ 0 ];
			expect( items.map( ( item ) => item.label ).filter( Boolean ) ).toEqual( labels );
		} );

		it.each( [ '', 'https://example.org/' ] )(
			'attaches the image independently of its link %s',
			async ( linkURL ) => {
				const { contents } = await capturePopupHandling( 'webview' );
				const { Menu } = await import( 'electron' );
				const srcURL = 'https://example.org/photo.png';
				findListener( contents.on, 'context-menu' )?.(
					{},
					{ linkURL, mediaType: 'image', srcURL }
				);
				const items = vi.mocked( Menu.buildFromTemplate ).mock.lastCall![ 0 ];
				expect( items.slice( 0, 3 ).map( ( item ) => item.label ) ).toEqual( [
					'Attach image to chat',
					'Save image as…',
					'Copy image',
				] );
				expect( items.some( ( item ) => item.label === 'Copy link' ) ).toBe( !! linkURL );
				items[ 0 ].click?.(
					items[ 0 ] as Electron.MenuItem,
					undefined,
					{} as Electron.KeyboardEvent
				);
				expect( contents.hostWebContents.send ).toHaveBeenCalledWith( 'preview-action', {
					guestId: 7,
					action: 'attach-image',
					url: srcURL,
				} );
			}
		);

		it.each( [
			[ 1, 'Open link in new tab' ],
			[ 1.5, 'Open link' ],
		] as const )(
			'uses the workspace width for same-site links at zoom %s',
			async ( zoom, label ) => {
				const { contents } = await capturePopupHandling( 'webview' );
				const { Menu } = await import( 'electron' );
				const url = 'http://localhost:8881/hello-world/';
				contents.hostWebContents.getZoomFactor = () => zoom;
				findListener( contents.on, 'context-menu' )?.( {}, { linkURL: url } );
				const [ item ] = vi.mocked( Menu.buildFromTemplate ).mock.lastCall![ 0 ];
				expect( item.label ).toBe( label );
				item.click?.( item as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent );
				expect( contents.hostWebContents.send ).toHaveBeenCalledWith( 'preview-action', {
					action: 'open-link',
					guestId: 7,
					url,
				} );
			}
		);

		it.each( [ 'http://localhost:8881/hello-world/', 'https://wordpress.org/' ] )(
			'offers to copy %s from the guest context menu',
			async ( url ) => {
				const { contents } = await capturePopupHandling( 'webview' );
				const { clipboard, Menu } = await import( 'electron' );
				findListener( contents.on, 'context-menu' )?.( {}, { linkURL: url } );
				const template = vi.mocked( Menu.buildFromTemplate ).mock.lastCall![ 0 ];
				const item = template.find( ( entry ) => entry.label === 'Copy link' )!;
				expect( item.label ).toBe( 'Copy link' );
				item.click?.( item as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent );
				expect( clipboard.writeText ).toHaveBeenCalledWith( url );
			}
		);

		it.each( [ '/log-in', '/log-in/jetpack' ] )(
			'opens WordPress.com sign-in redirects at %s in the browser with the return address',
			async ( path ) => {
				const { contents, shell } = await capturePopupHandling( 'webview' );
				contents.getURL = () => 'https://private.wpcomstaging.com/';
				const url = `https://wordpress.com${ path }?redirect_to=https%3A%2F%2Fprivate.wpcomstaging.com%2F`;
				const event = { preventDefault: vi.fn(), url, isMainFrame: true };
				findListener( contents.on, 'will-redirect' )?.( event );
				expect( event.preventDefault ).toHaveBeenCalledOnce();
				expect( shell.openExternal ).toHaveBeenCalledExactlyOnceWith( url );
			}
		);

		it( 'leaves subframes and unrelated redirects in the preview', async () => {
			const { contents, shell } = await capturePopupHandling( 'webview' );
			const redirect = findListener( contents.on, 'will-redirect' )!;
			const preventDefault = vi.fn();
			redirect( { preventDefault, url: 'https://wordpress.com/log-in', isMainFrame: false } );
			for ( const url of [
				'https://wordpress.com/log-in-extra',
				'https://wordpress.com/posts',
				'http://wordpress.com/log-in',
				'https://wordpress.com.example.org/log-in',
				'https://user@wordpress.com/log-in',
				'https://private.wpcomstaging.com/wp-login.php',
				'http://localhost:8881/wp-admin/',
				'invalid',
			] ) {
				redirect( { preventDefault, url, isMainFrame: true } );
			}
			expect( preventDefault ).not.toHaveBeenCalled();
			expect( shell.openExternal ).not.toHaveBeenCalled();
		} );

		it( 'does not open the browser when the preview initially loads', async () => {
			const { contents, shell } = await capturePopupHandling( 'webview' );
			contents.getURL = () => 'about:blank';
			const event = {
				preventDefault: vi.fn(),
				url: 'https://wordpress.com/log-in',
				isMainFrame: true,
			};
			findListener( contents.on, 'will-redirect' )?.( event );
			expect( event.preventDefault ).not.toHaveBeenCalled();
			expect( shell.openExternal ).not.toHaveBeenCalled();
		} );

		it( 'opens plain links to other sites in the system browser', async () => {
			const { contents, shell } = await capturePopupHandling( 'webview' );
			const event = { preventDefault: vi.fn() };

			findListener( contents.on, 'will-navigate' )?.( event, 'https://wordpress.org/' );

			expect( event.preventDefault ).toHaveBeenCalled();
			expect( shell.openExternal ).toHaveBeenCalledWith( 'https://wordpress.org/' );
		} );

		it( 'follows plain links within the site in the site preview', async () => {
			const { contents, shell } = await capturePopupHandling( 'webview' );
			const event = { preventDefault: vi.fn() };

			findListener( contents.on, 'will-navigate' )?.( event, 'http://localhost:8881/hello-world/' );

			expect( event.preventDefault ).not.toHaveBeenCalled();
			expect( shell.openExternal ).not.toHaveBeenCalled();
		} );

		it( 'ignores popups that are not web pages', async () => {
			const { contents, windowOpenHandler } = await capturePopupHandling( 'webview' );

			const result = windowOpenHandler( { url: 'file:///etc/passwd' } );

			expect( result ).toEqual( { action: 'deny' } );
			expect( contents.loadURL ).not.toHaveBeenCalled();
		} );

		it( 'follows a blank popup to its first web page in the site preview', async () => {
			const { contents, windowOpenHandler, createPopup } = await capturePopupHandling( 'webview' );

			expect( windowOpenHandler( { url: 'about:blank' } ) ).toEqual( {
				action: 'allow',
				overrideBrowserWindowOptions: { show: false },
			} );

			const popup = createPopup();
			const onStartNavigation = findListener( popup.webContents.on, 'did-start-navigation' );
			onStartNavigation?.( { url: 'about:blank', isMainFrame: true } );
			expect( popup.destroy ).not.toHaveBeenCalled();

			onStartNavigation?.( { url: 'http://localhost:8881/?p=1&preview=true', isMainFrame: true } );

			expect( popup.destroy ).toHaveBeenCalled();
			expect( contents.loadURL ).toHaveBeenCalledWith( 'http://localhost:8881/?p=1&preview=true' );
		} );

		it( 'follows a blank popup to another site in the system browser', async () => {
			const { contents, shell, windowOpenHandler, createPopup } =
				await capturePopupHandling( 'webview' );

			windowOpenHandler( { url: '' } );
			const popup = createPopup();
			findListener(
				popup.webContents.on,
				'did-start-navigation'
			)?.( {
				url: 'https://wordpress.org/',
				isMainFrame: true,
			} );

			expect( popup.destroy ).toHaveBeenCalled();
			expect( shell.openExternal ).toHaveBeenCalledWith( 'https://wordpress.org/' );
			expect( contents.loadURL ).not.toHaveBeenCalled();
		} );

		it( 'blocks popups outside the site preview', async () => {
			const { contents, windowOpenHandler } = await capturePopupHandling( 'window' );

			expect( windowOpenHandler( { url: 'https://wordpress.org/' } ) ).toEqual( {
				action: 'deny',
			} );
			expect( windowOpenHandler( { url: 'about:blank' } ) ).toEqual( { action: 'deny' } );
			expect( contents.loadURL ).not.toHaveBeenCalled();
		} );
	} );

	it( 'should handle authentication deep links', async () => {
		const originalProcessPlatform = process.platform;
		Object.defineProperty( process, 'platform', { value: 'darwin' } );

		const { mockedEvents } = mockElectron();
		const mockOpenDeeplink = vi.fn();
		vi.doMock( '../lib/deeplink', () => ( {
			openDeeplink: mockOpenDeeplink,
			markStudioStarted: vi.fn(),
		} ) );

		vi.resetModules();
		await import( '../index' );
		const { 'open-url': openUrl } = mockedEvents;

		const testUrl = 'wp-studio://auth#test-hash';
		await openUrl( {}, testUrl );
		expect( mockOpenDeeplink ).toHaveBeenCalledWith( testUrl );

		Object.defineProperty( process, 'platform', { value: originalProcessPlatform } );
	} );

	it( 'should wait for app initialization before handling window events', async () => {
		const { mockedEvents } = mockElectron();
		vi.resetModules();
		await import( '../index' );

		// Before ready
		await mockedEvents.activate();
		expect( createMainWindow ).not.toHaveBeenCalled();

		// After ready
		await mockedEvents.ready();
		await mockedEvents.activate();
		expect( createMainWindow ).toHaveBeenCalled();

		await mockedEvents[ 'will-quit' ]( { preventDefault: vi.fn() } );
	} );

	// Windows ends a sync with Studio's process, while elsewhere it outlives Studio.
	it.each( [
		[ 'win32', 'Sync is finishing', false ],
		[ 'darwin', 'Sync will continue', true ],
	] )(
		'on %s, a sync past the safe point shows "%s" and quits: %s',
		async ( platform, message, quits ) => {
			const originalProcessPlatform = process.platform;
			Object.defineProperty( process, 'platform', { value: platform } );
			const { mockedEvents } = mockElectron();
			vi.resetModules();
			await import( '../index' );
			const { app, dialog } = await import( 'electron' );
			const { trackSyncActivity } = await import( 'src/lib/active-sync-operations' );
			trackSyncActivity( {
				siteId: 'site-1',
				activity: { kind: 'pending', direction: 'pull', action: 'importDatabase' },
			} );
			vi.mocked( dialog.showMessageBoxSync ).mockReturnValue( 0 );
			const event = { preventDefault: vi.fn() };

			void mockedEvents[ 'before-quit' ]( event );
			Object.defineProperty( process, 'platform', { value: originalProcessPlatform } );

			expect( dialog.showMessageBoxSync ).toHaveBeenCalledWith(
				expect.objectContaining( { message } )
			);
			if ( quits ) {
				await vi.waitFor( () => expect( app.quit ).toHaveBeenCalled() );
			} else {
				await new Promise( ( resolve ) => setTimeout( resolve ) );
				expect( app.quit ).not.toHaveBeenCalled();
			}
		}
	);

	async function quitWithRunningSite( dialogResponse: number ) {
		vi.doMock( 'src/lib/sites', () => ( {
			getSites: vi.fn().mockResolvedValue( [
				{ id: 'running-site', running: true },
				{ id: 'stopped-site', running: false },
			] ),
			stopAllServers: vi.fn().mockResolvedValue( undefined ),
		} ) );
		vi.doMock( '@studio/common/sites/metadata', () => ( {
			updateSiteMetadata: vi.fn().mockResolvedValue( undefined ),
		} ) );
		const { mockedEvents } = mockElectron();

		vi.resetModules();
		await import( '../index' );
		const { app, dialog } = await import( 'electron' );
		vi.mocked( dialog.showMessageBox ).mockResolvedValue( {
			response: dialogResponse,
			checkboxChecked: false,
		} );
		const event = { preventDefault: vi.fn() };

		void mockedEvents[ 'before-quit' ]( event );
		await vi.waitFor( () => expect( app.quit ).toHaveBeenCalled() );
		expect( event.preventDefault ).toHaveBeenCalled();
		await mockedEvents[ 'will-quit' ]( { preventDefault: vi.fn() } );
		await vi.waitFor( () => expect( app.quit ).toHaveBeenCalledTimes( 2 ) );

		return {
			dialog,
			updateSiteMetadata: vi.mocked(
				( await import( '@studio/common/sites/metadata' ) ).updateSiteMetadata
			),
			stopAllServers: vi.mocked( ( await import( 'src/lib/sites' ) ).stopAllServers ),
		};
	}

	it( 'asks whether to keep running sites, and "Stop site" keeps them stopped next launch', async () => {
		const { dialog, updateSiteMetadata, stopAllServers } = await quitWithRunningSite( 0 );

		expect( dialog.showMessageBox ).toHaveBeenCalledWith( {
			type: 'question',
			message: 'Keep the site running?',
			detail: 'Your site can stay available in the background after WordPress Studio quits.',
			buttons: [ 'Stop site', 'Keep site running', 'Cancel' ],
			checkboxLabel: 'Remember my choice',
			cancelId: 2,
			defaultId: 0,
		} );
		expect( updateSiteMetadata ).toHaveBeenCalledWith( {
			'running-site': { autoStart: false },
			'stopped-site': { autoStart: false },
		} );
		expect( stopAllServers ).toHaveBeenCalled();
	} );

	it( 'leaves sites running on "Keep site running", flagging them to start next launch', async () => {
		const { updateSiteMetadata, stopAllServers } = await quitWithRunningSite( 1 );

		expect( updateSiteMetadata ).toHaveBeenCalledWith( {
			'running-site': { autoStart: true },
			'stopped-site': { autoStart: false },
		} );
		expect( stopAllServers ).not.toHaveBeenCalled();
	} );

	it( 'runs the quit cleanup once, then lets the quit through', async () => {
		let finishStop = () => {};
		vi.doMock( 'src/lib/sites', () => ( {
			getSites: vi.fn().mockResolvedValue( [ { id: 'running-site', running: true } ] ),
			stopAllServers: vi.fn( () => new Promise< void >( ( resolve ) => ( finishStop = resolve ) ) ),
		} ) );
		vi.doMock( '@studio/common/sites/metadata', () => ( {
			updateSiteMetadata: vi.fn().mockResolvedValue( undefined ),
		} ) );
		const { mockedEvents } = mockElectron();
		vi.resetModules();
		await import( '../index' );
		const { app } = await import( 'electron' );
		const { stopAllServers } = await import( 'src/lib/sites' );
		const { stopCliCommands } = await import( 'src/modules/cli/lib/execute-command' );

		await mockedEvents[ 'will-quit' ]( { preventDefault: vi.fn() } );
		await vi.waitFor( () => expect( stopAllServers ).toHaveBeenCalled() );
		const secondEvent = { preventDefault: vi.fn() };
		await mockedEvents[ 'will-quit' ]( secondEvent );

		expect( secondEvent.preventDefault ).toHaveBeenCalled();
		expect( stopCliCommands ).toHaveBeenCalledTimes( 1 );
		expect( stopAllServers ).toHaveBeenCalledTimes( 1 );
		expect( app.quit ).not.toHaveBeenCalled();

		finishStop();
		await vi.waitFor( () => expect( app.quit ).toHaveBeenCalledTimes( 1 ) );
		// So Sentry's own `will-quit` handler ends the session.
		const finalEvent = { preventDefault: vi.fn() };
		await mockedEvents[ 'will-quit' ]( finalEvent );
		expect( finalEvent.preventDefault ).not.toHaveBeenCalled();
	} );

	it( 'should wait app initialization before creating main window via second-instance event', async () => {
		vi.mocked( getMainWindow, { partial: true } ).mockResolvedValue( {
			focus: vi.fn(),
			isMinimized: vi.fn().mockReturnValue( false ),
		} );

		const { mockedEvents } = mockElectron();

		// The "second-instance" event is only invoked on Windows/Linux platforms.
		// Therefore, we ensure the initialization is performed on one of those
		// platforms.
		const originalProcessPlatform = process.platform;
		Object.defineProperty( process, 'platform', { value: 'win32' } );

		vi.resetModules();
		await import( '../index' );
		const { ready, 'second-instance': secondInstance } = mockedEvents;

		await secondInstance();
		// "getMainWindow" creates the main window if it doesn't exist
		expect( vi.mocked( getMainWindow ) ).not.toHaveBeenCalled();

		await ready();

		await secondInstance();
		expect( vi.mocked( getMainWindow ) ).toHaveBeenCalled();

		Object.defineProperty( process, 'platform', { value: originalProcessPlatform } );

		await mockedEvents[ 'will-quit' ]( { preventDefault: vi.fn() } );
	} );

	it( 'opens Studio again after the quit when it is launched while quitting', async () => {
		const { mockedEvents } = mockElectron();
		const originalProcessPlatform = process.platform;
		Object.defineProperty( process, 'platform', { value: 'win32' } );
		vi.resetModules();
		await import( '../index' );
		Object.defineProperty( process, 'platform', { value: originalProcessPlatform } );
		const { app } = await import( 'electron' );
		await mockedEvents.ready();
		vi.mocked( createMainWindow ).mockClear();

		await mockedEvents[ 'will-quit' ]( { preventDefault: vi.fn() } );
		await mockedEvents[ 'second-instance' ]( {}, [ 'Studio.exe', 'wp-studio://auth#token' ] );
		await mockedEvents.activate();

		expect( app.relaunch ).toHaveBeenNthCalledWith( 1, {
			execPath: process.execPath,
			args: [ 'wp-studio://auth#token' ],
		} );
		expect( app.relaunch ).toHaveBeenNthCalledWith( 2, { execPath: process.execPath, args: [] } );
		expect( getMainWindow ).not.toHaveBeenCalled();
		expect( createMainWindow ).not.toHaveBeenCalled();
	} );
} );

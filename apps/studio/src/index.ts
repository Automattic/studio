import {
	app,
	BrowserWindow,
	clipboard,
	ipcMain,
	session,
	type IpcMainInvokeEvent,
	globalShortcut,
	Menu,
	dialog,
	MessageBoxSyncOptions,
	shell,
	type WebContents,
} from 'electron';
import fs from 'fs';
import path from 'path';
import * as Sentry from '@sentry/electron/main';
import { moveAiSessionsToStudioDir } from '@studio/agent/node/sessions/root-migration';
import {
	PANEL_SPLIT_MIN_WIDTH,
	PROTOCOL_PREFIX,
	SENTRY_DSN,
	SITE_FILE_SCHEME,
} from '@studio/common/constants';
import { getCurrentUserId } from '@studio/common/lib/auth-token';
import { ConfigTooNewError, getConfigPath, readConfig } from '@studio/common/lib/config/store';
import { refreshAgentPlugins } from '@studio/common/lib/connect-agent-app';
import { prepareErrorEvent, setErrorReporter } from '@studio/common/lib/error-reporting';
import { getOrCreateSentryUserId, readSentryUserId } from '@studio/common/lib/install';
import { startAutomations } from 'src/modules/ai-agent/run-manager';
import { getSentryReleaseInfo } from '@studio/common/lib/sentry-release';
import { runStartupTasks } from '@studio/common/lib/startup-tasks';
import { suppressPunycodeWarning } from '@studio/common/lib/suppress-punycode-warning';
import { initializeTour } from '@studio/common/lib/user-settings/tour';
import {
	readQuitSitesBehavior,
	writeQuitSitesBehavior,
} from '@studio/common/lib/user-settings/user-preferences';
import { isVoiceInputEnabled } from '@studio/common/lib/voice-input';
import { updateSiteMetadata } from '@studio/common/sites/metadata';
import { closeKeptSshConnections, ownKeptSshConnections } from '@studio/providers/ssh-owner';
import { __, _n, sprintf } from '@wordpress/i18n';
import { installExtension, REACT_DEVELOPER_TOOLS } from 'electron-devtools-installer';
import { IPC_VOID_HANDLERS } from 'src/constants';
import * as ipcHandlers from 'src/ipc-handlers';
import { markAppQuitting } from 'src/ipc-utils';
import {
	hasActiveSyncOperations,
	hasCancellableSyncOperations,
	hasUncancellableSyncOperations,
} from 'src/lib/active-sync-operations';
import { applyAppZoomCommand, getAppZoomCommand, resetPreviewZoom } from 'src/lib/app-zoom';
import {
	bumpStat,
	bumpAggregatedUniqueStat,
	getPlatformMetric,
	StatsGroup,
} from 'src/lib/bump-stats';
import { markStudioStarted, openDeeplink } from 'src/lib/deeplink';
import {
	getSavedLocale,
	getSupportedLocale,
	loadLocaleData,
	setMacAppLanguage,
} from 'src/lib/locale-node';
import { handOffToRunningUpdateInstall } from 'src/lib/macos-update-install';
import { setSentryWpcomUserIdMain } from 'src/lib/main-sentry-utils';
import { maybePromptNightlySwitch, startNightlyPromptPoller } from 'src/lib/nightly-prompt';
import { canAnnotateWebview, canAttachWebviewImage } from 'src/lib/preview-browser';
import { limitPagePermissions } from 'src/lib/page-permissions';
import { forwardPreviewShortcut, isPreviewFindShortcut } from 'src/lib/preview-shortcuts';
import { parseWebUrl } from 'src/lib/shell-open-external-wrapper';
import { getSites, stopAllServers } from 'src/lib/sites';
import { prepareSpareWordPress } from 'src/lib/spare-wordpress';
import { refreshSpotlightIndex, setupSpotlight } from 'src/lib/spotlight';
import { setupSystemSpeech } from 'src/lib/system-speech';
import { recordTracksEvent, TRACKS_EVENTS } from 'src/lib/tracks';
import { getDefenderPromptAnswer } from 'src/lib/windows-helpers';
import { setupLogging } from 'src/logging';
import {
	createMainWindow,
	getCurrentRendererUrl,
	getExistingMainWindow,
	getMainWindow,
} from 'src/main-window';
import {
	startCliEventsSubscriber,
	stopCliEventsSubscriber,
} from 'src/modules/cli/lib/cli-events-subscriber';
import { stopCliCommands } from 'src/modules/cli/lib/execute-command';
import { autoInstallLinuxCliIfNeeded } from 'src/modules/cli/lib/linux-installation-manager';
import { autoInstallMacOSCliIfNeeded } from 'src/modules/cli/lib/macos-installation-manager';
import { autoInstallWindowsCliIfNeeded } from 'src/modules/cli/lib/windows-installation-manager';
import { handleSiteFiles, registerSiteFileScheme } from 'src/modules/sync/lib/site-file-protocol';
import { closeAllTerminals } from 'src/modules/terminal/terminals';
import { getBundledNodeBinaryPath, getCliPath, getWpCliPharPath } from 'src/storage/paths';
import { setupMenu } from 'src/menu';
import { getAutoUpdaterState, setupUpdates } from 'src/updates';
import type { QuitSitesBehavior } from '@studio/common/lib/user-settings/preferences';
// eslint-disable-next-line import-x/order
import packageJson from '../package.json';

const STOP_ALL_SERVERS_ON_QUIT_TIMEOUT_MS = process.env.E2E ? 20_000 : 6_000;

function previewLinkLabel( contents: WebContents ) {
	const host = contents.hostWebContents;
	const owner = host && ! host.isDestroyed() && BrowserWindow.fromWebContents( host );
	return owner && owner.getContentBounds().width / host.getZoomFactor() < PANEL_SPLIT_MIN_WIDTH
		? __( 'Open link' )
		: __( 'Open link in new tab' );
}

function isOtherSiteThanPreview( contents: WebContents, url: string ) {
	const currentUrl = parseWebUrl( contents.getURL() );
	return ! currentUrl || new URL( url ).origin !== new URL( currentUrl ).origin;
}

// Links to the site shown in the pane open in the pane; others open in the
// user's browser.
function openSitePreviewPopupUrl( contents: WebContents, url: string ) {
	if ( contents.isDestroyed() ) {
		return;
	}
	if ( isOtherSiteThanPreview( contents, url ) ) {
		void shell.openExternal( url ).catch( () => undefined );
	} else {
		void contents.loadURL( url ).catch( () => undefined );
	}
}

// Scripts like the block editor's Preview open a blank window and point it at
// the real URL later, so those get a hidden window that is followed instead.
function handleSitePreviewPopups( contents: WebContents ) {
	const sendPreviewAction = (
		request:
			| { action: 'open-link' | 'attach-image'; url: string }
			| { action: 'annotate'; x: number; y: number }
	) => {
		if ( contents.isDestroyed() ) return false;
		const host = contents.hostWebContents;
		if ( host && ! host.isDestroyed() ) {
			host.send( 'preview-action', { guestId: contents.id, ...request } );
			return true;
		}
		return false;
	};
	contents.on(
		'context-menu',
		(
			_event,
			{ linkURL, mediaType, srcURL, x, y, isEditable, editFlags, selectionText, hasImageContents }
		) => {
			const items: Electron.MenuItemConstructorOptions[] = [];
			const group = ( ...actions: Electron.MenuItemConstructorOptions[] ) => {
				if ( items.length ) items.push( { type: 'separator' } );
				items.push( ...actions );
			};
			const image = mediaType === 'image' && /^(https?:\/\/|data:image\/)/i.test( srcURL );
			const url = parseWebUrl( linkURL );
			if ( canAnnotateWebview( contents ) )
				items.push( {
					label: __( 'Annotate' ),
					click: () => sendPreviewAction( { action: 'annotate', x, y } ),
				} );
			if ( image )
				group(
					...( canAttachWebviewImage( contents )
						? [
								{
									label: __( 'Attach image to chat' ),
									click: () => sendPreviewAction( { action: 'attach-image', url: srcURL } ),
								},
						  ]
						: [] ),
					{ label: __( 'Save image as…' ), click: () => contents.downloadURL( srcURL ) },
					{
						label: __( 'Copy image' ),
						enabled: hasImageContents,
						click: () => contents.copyImageAt( x, y ),
					}
				);
			if ( isEditable ) {
				group(
					{ label: __( 'Undo' ), enabled: editFlags.canUndo, click: () => contents.undo() },
					{ label: __( 'Redo' ), enabled: editFlags.canRedo, click: () => contents.redo() }
				);
				group(
					{ label: __( 'Cut' ), enabled: editFlags.canCut, click: () => contents.cut() },
					{ label: __( 'Copy' ), enabled: editFlags.canCopy, click: () => contents.copy() },
					{ label: __( 'Paste' ), enabled: editFlags.canPaste, click: () => contents.paste() },
					{
						label: __( 'Select all' ),
						enabled: editFlags.canSelectAll,
						click: () => contents.selectAll(),
					}
				);
			} else if ( selectionText ) group( { label: __( 'Copy' ), click: () => contents.copy() } );
			if ( url )
				group(
					isOtherSiteThanPreview( contents, url )
						? {
								label: __( 'Open link in browser' ),
								click: () => void shell.openExternal( url ).catch( () => undefined ),
						  }
						: {
								label: previewLinkLabel( contents ),
								click: () => sendPreviewAction( { action: 'open-link', url } ),
						  },
					{ label: __( 'Copy link' ), click: () => clipboard.writeText( url ) }
				);
			if ( ! image && ! url && ! selectionText && ! isEditable )
				group(
					{
						label: __( 'Back' ),
						enabled: contents.navigationHistory.canGoBack(),
						click: () => contents.navigationHistory.goBack(),
					},
					{
						label: __( 'Forward' ),
						enabled: contents.navigationHistory.canGoForward(),
						click: () => contents.navigationHistory.goForward(),
					},
					{ label: __( 'Reload' ), click: () => contents.reload() }
				);
			group( { label: __( 'Inspect' ), click: () => contents.inspectElement( x, y ) } );
			Menu.buildFromTemplate( items ).popup();
		}
	);
	contents.setWindowOpenHandler( ( details ) => {
		const url = parseWebUrl( details.url );
		if ( url ) {
			if (
				details.disposition === 'background-tab' &&
				! details.postBody &&
				! isOtherSiteThanPreview( contents, url ) &&
				sendPreviewAction( { action: 'open-link', url } )
			)
				return { action: 'deny' };
			openSitePreviewPopupUrl( contents, url );
			return { action: 'deny' };
		}
		if ( details.url === '' || details.url === 'about:blank' ) {
			return { action: 'allow', overrideBrowserWindowOptions: { show: false } };
		}
		return { action: 'deny' };
	} );

	contents.on( 'did-create-window', ( popup ) => {
		const closePopup = () => {
			if ( ! popup.isDestroyed() ) {
				popup.destroy();
			}
		};
		const followPopup = ( targetUrl: string ) => {
			const url = parseWebUrl( targetUrl );
			if ( ! url ) {
				return false;
			}
			closePopup();
			openSitePreviewPopupUrl( contents, url );
			return true;
		};
		popup.webContents.on( 'will-navigate', ( event ) => {
			if ( followPopup( event.url ) ) {
				event.preventDefault();
			}
		} );
		popup.webContents.on( 'did-start-navigation', ( event ) => {
			if ( event.isMainFrame ) {
				followPopup( event.url );
			}
		} );
		contents.once( 'did-navigate', closePopup );
		contents.once( 'destroyed', closePopup );
	} );
}

if ( ! process.env.IS_DEV_BUILD ) {
	const { sentryRelease, isDevEnvironment } = getSentryReleaseInfo( app.getVersion() );

	const sentryUserId = readSentryUserId();
	Sentry.init( {
		dsn: SENTRY_DSN,
		// A run from source reports as the release it's built from, so only packaged builds report.
		// e2e runs launch packaged builds too, and their sessions would count in release health.
		enabled: app.isPackaged && ! isDevEnvironment && ! process.env.E2E,
		release: sentryRelease,
		environment: isDevEnvironment ? 'development' : 'production',
		initialScope: {
			tags: { surface: 'desktop' },
			user: sentryUserId ? { id: sentryUserId } : undefined,
		},
		beforeSend: prepareErrorEvent,
	} );
	setErrorReporter( Sentry.captureException );
}

suppressPunycodeWarning();

const isInInstaller = require( 'electron-squirrel-startup' );

registerSiteFileScheme();

const gotTheLock = app.requestSingleInstanceLock();

let finishedInitialization = false;

const YOUTUBE_EMBED_REFERRER = 'https://wordpress.studio/';
const YOUTUBE_EMBED_URL_PATTERNS = [
	'https://*.youtube.com/embed/*',
	'https://youtube.com/embed/*',
	'https://*.youtube-nocookie.com/embed/*',
	'https://youtube-nocookie.com/embed/*',
];

function getYouTubeEmbedRequestHeaders( requestHeaders: Record< string, string > ) {
	const headers = { ...requestHeaders };
	for ( const key of Object.keys( headers ) ) {
		if ( key.toLowerCase() === 'referer' ) {
			delete headers[ key ];
		}
	}
	headers.Referer = YOUTUBE_EMBED_REFERRER;
	return headers;
}

if ( gotTheLock && ! isInInstaller && ! handOffToRunningUpdateInstall() ) {
	void appBoot();
} else if ( ! gotTheLock ) {
	app.quit();
}

async function setupSentryUserId() {
	const sentryUserId = await getOrCreateSentryUserId();
	console.log( 'Setting Sentry user ID:', sentryUserId );
	Sentry.setUser( { id: sentryUserId } );

	const wpcomUserId = await getCurrentUserId();
	setSentryWpcomUserIdMain( wpcomUserId ?? undefined );
}

// This is a workaround to ensure that the extension background workers are started
// If you are updating Electron, confirm if this is still needed
// https://github.com/electron/electron/issues/41613
function launchExtensionBackgroundWorkers( appSession = session.defaultSession ) {
	const extensionApi = ( appSession.extensions as Electron.Extensions | undefined ) || appSession;
	return Promise.all(
		extensionApi.getAllExtensions().map( async ( extension ) => {
			const manifest = extension.manifest;
			if ( manifest.manifest_version === 3 && manifest?.background?.service_worker ) {
				await appSession.serviceWorkers.startWorkerForScope( extension.url );
			}
		} )
	);
}

async function appBoot() {
	app.setName( packageJson.productName );

	Menu.setApplicationMenu( null );

	setupCustomProtocolHandler();

	setupLogging();

	setupUpdates( { onUpdateReady: () => void setupMenu() } );

	// The WP-CLI the SSH sites provider runs on the servers it reaches, when it connects a site here.
	process.env.STUDIO_WP_CLI_PHAR = getWpCliPharPath();
	setupSystemSpeech();
	// The SSH connections the chats keep between turns close when the app quits.
	ownKeptSshConnections();

	if ( process.defaultApp ) {
		if ( process.argv.length >= 2 ) {
			app.setAsDefaultProtocolClient( PROTOCOL_PREFIX, process.execPath, [
				path.resolve( process.argv[ 1 ] ),
			] );
		}
	} else {
		app.setAsDefaultProtocolClient( PROTOCOL_PREFIX );
	}

	// Forces all renderers to be sandboxed. IPC is the only way render processes will
	// be able to perform privileged operations. Not as root on Linux with an explicit
	// --no-sandbox (containers, CI): Chromium cannot sandbox there, and enableSandbox would
	// override the switch.
	const cannotSandbox =
		process.platform === 'linux' &&
		process.getuid?.() === 0 &&
		app.commandLine.hasSwitch( 'no-sandbox' );
	if ( ! cannotSandbox ) {
		app.enableSandbox();
	}

	// The app's own windows use the default session, whose permissions are set once it's ready. Every
	// other one shows web pages, such as the browser panel.
	app.on( 'session-created', ( created ) => {
		if ( created !== session.defaultSession ) {
			limitPagePermissions( created );
		}
	} );

	// Prevent navigation to anywhere other than known locations.
	// The site-preview `<webview>` is a separate webContents that intentionally
	// loads local WordPress pages — it's identified by `getType() === 'webview'`
	// and exempted from the renderer-origin restriction below.
	app.on( 'web-contents-created', ( _event, contents ) => {
		const isSitePreviewWebview = contents.getType() === 'webview';
		if ( isSitePreviewWebview ) {
			// A same-site wp-login.php link can redirect to WordPress.com without
			// another will-navigate. Passkey sign-in needs the system browser.
			contents.on( 'will-redirect', ( event ) => {
				if ( ! event.isMainFrame || ! parseWebUrl( contents.getURL() ) ) return;
				const target = parseWebUrl( event.url );
				if ( ! target ) return;
				const { origin, pathname, username, password } = new URL( target );
				if (
					origin === 'https://wordpress.com' &&
					! username &&
					! password &&
					/^\/log-in(?:\/|$)/.test( pathname )
				) {
					event.preventDefault();
					void shell.openExternal( target ).catch( () => undefined );
				}
			} );
			contents.on( 'before-input-event', ( event, input ) => {
				if ( isPreviewFindShortcut( input ) ) {
					event.preventDefault();
					const host = contents.hostWebContents;
					if ( host && ! host.isDestroyed() ) {
						host.send( 'preview-find', { guestId: contents.id } );
					}
					return;
				}
				if ( forwardPreviewShortcut( contents, input ) ) {
					event.preventDefault();
					return;
				}
				const zoomCommand = getAppZoomCommand( input );
				if ( ! zoomCommand ) {
					return;
				}
				event.preventDefault();
				void getMainWindow().then( ( window ) => {
					if ( ! window.isDestroyed() && ! window.webContents.isDestroyed() ) {
						applyAppZoomCommand( window.webContents, zoomCommand );
					}
				} );
			} );
			// Electron re-applies the embedder's zoom to a guest after each of its
			// navigations, from an observer that runs after this event — so the
			// reset waits a tick.
			contents.on( 'did-navigate', () => {
				setImmediate( () => resetPreviewZoom( contents ) );
			} );
		}

		contents.on( 'will-navigate', ( event, navigationUrl ) => {
			if ( isSitePreviewWebview ) {
				const url = parseWebUrl( navigationUrl );
				if ( url && parseWebUrl( contents.getURL() ) && isOtherSiteThanPreview( contents, url ) ) {
					event.preventDefault();
					void shell.openExternal( url ).catch( () => undefined );
				}
				return;
			}
			const { origin } = new URL( navigationUrl );
			const allowedOrigins = [ new URL( getCurrentRendererUrl() ).origin ];
			if ( ! allowedOrigins.includes( origin ) ) {
				event.preventDefault();
			}
		} );
		// Electron never renders Chromium's `beforeunload` dialog — it emits this
		// event instead, and cancels the unload unless we call `preventDefault()`.
		// Without it, unsaved-changes guards (the block editor's, most visibly)
		// block navigation in the preview with no way for the user to respond.
		contents.on( 'will-prevent-unload', ( event ) => {
			if ( ! isSitePreviewWebview ) {
				return;
			}

			const LEAVE_BUTTON_INDEX = 0;
			const STAY_BUTTON_INDEX = 1;
			const options: MessageBoxSyncOptions = {
				type: 'question',
				message: __( 'Leave page with unsaved changes?' ),
				detail: __( 'Changes you made may not be saved.' ),
				buttons: [ __( 'Leave' ), __( 'Stay' ) ],
				cancelId: STAY_BUTTON_INDEX,
				defaultId: STAY_BUTTON_INDEX,
			};
			const parentWindow = BrowserWindow.getFocusedWindow();
			const clickedButtonIndex = parentWindow
				? dialog.showMessageBoxSync( parentWindow, options )
				: dialog.showMessageBoxSync( options );

			if ( clickedButtonIndex === LEAVE_BUTTON_INDEX ) {
				event.preventDefault();
			}
		} );
		if ( isSitePreviewWebview ) {
			handleSitePreviewPopups( contents );
		} else {
			contents.setWindowOpenHandler( () => ( { action: 'deny' } ) );
		}
	} );

	function validateIpcSender( event: IpcMainInvokeEvent ) {
		if ( ! event.senderFrame ) {
			throw new Error(
				'Failed IPC sender validation check: the frame has either navigated or been destroyed'
			);
		}

		if ( new URL( event.senderFrame.url ).origin === new URL( getCurrentRendererUrl() ).origin ) {
			return true;
		}

		throw new Error( 'Failed IPC sender validation check: ' + event.senderFrame.url );
	}

	function setupIpc() {
		const ipcHandlerEntries = Object.entries( ipcHandlers ) as [
			keyof typeof ipcHandlers,
			( ...args: unknown[] ) => unknown,
		][];

		for ( const [ key, handler ] of ipcHandlerEntries ) {
			if ( IPC_VOID_HANDLERS.find( ( handler ) => handler === key ) ) {
				ipcMain.on( key, function ( event, ...args: unknown[] ) {
					try {
						validateIpcSender( event );
						handler( event, ...args );
					} catch ( error ) {
						console.error( error );
						throw error;
					}
				} );
			} else {
				ipcMain.handle( key, function ( event, ...args: unknown[] ) {
					try {
						validateIpcSender( event );
						return handler( event, ...args );
					} catch ( error ) {
						console.error( error );
						throw error;
					}
				} );
			}
		}
	}

	function setupCustomProtocolHandler() {
		if ( process.platform === 'darwin' ) {
			setupSpotlight();
			app.on( 'open-url', ( _event, url ) => {
				openDeeplink( url );
			} );
		} else {
			// Handle custom protocol links on Windows and Linux
			// A link that launches Studio arrives in its own arguments.
			const launchLink = process.argv.find( ( arg ) => arg.startsWith( PROTOCOL_PREFIX ) );
			if ( launchLink ) {
				openDeeplink( launchLink );
			}
			app.on( 'second-instance', async ( _event, argv ) => {
				const customProtocolParameter = argv?.find( ( arg ) => arg.startsWith( PROTOCOL_PREFIX ) );
				if ( ! finishedInitialization ) {
					if ( customProtocolParameter ) {
						openDeeplink( customProtocolParameter );
					}
					return;
				}

				if ( isQuittingConfirmed ) {
					relaunchAfterQuit( customProtocolParameter ? [ customProtocolParameter ] : [] );
					return;
				}

				const mainWindow = await getMainWindow();
				// CLI commands are likely invoked from other apps, so we need to avoid changing app focus.
				const isCLI = argv?.find( ( arg ) => arg.startsWith( '--cli=' ) );
				if ( ! isCLI ) {
					if ( mainWindow.isMinimized() ) mainWindow.restore();
					mainWindow.focus();
				}

				if ( customProtocolParameter ) {
					openDeeplink( customProtocolParameter );
				}
			} );
		}
	}

	app.on( 'ready', async () => {
		const savedLocale = await getSavedLocale();
		const locale = savedLocale ?? getSupportedLocale();
		loadLocaleData( locale );
		// The locale may have been changed outside the app (e.g. from `studio ui`).
		if ( savedLocale ) {
			setMacAppLanguage( savedLocale );
		}
		if ( process.env.NODE_ENV === 'development' ) {
			try {
				await installExtension( REACT_DEVELOPER_TOOLS );
				await launchExtensionBackgroundWorkers();
			} catch ( error ) {
				console.warn( 'Failed to set up React Developer Tools', error );
			}
		}

		console.log( `App version: ${ app.getVersion() }` );
		console.log( `Environment: ${ process.env.NODE_ENV ?? 'undefined' }` );
		console.log( `Built from commit: ${ COMMIT_HASH ?? 'undefined' }` );
		console.log( `Local timezone: ${ Intl.DateTimeFormat().resolvedOptions().timeZone }` );
		console.log( `App locale: ${ app.getLocale() }` );
		console.log( `System locale: ${ app.getSystemLocale() }` );
		console.log( `Used language: ${ locale }` );

		void refreshAgentPlugins( {
			nodeBinary: getBundledNodeBinaryPath(),
			cliBinary: getCliPath(),
		} ).catch( ( error ) => console.error( 'Failed to refresh the agent app plugins', error ) );

		// By default Electron automatically approves all permissions requests (e.g. notifications, webcam)
		// We'll opt-in to permissions we specifically need instead.
		session.defaultSession.setPermissionRequestHandler(
			( webContents, permission, callback, details ) => {
				// The microphone, for voice input in the app's own window. Never the camera.
				callback(
					permission === 'media' &&
						'mediaTypes' in details &&
						details.mediaTypes?.length === 1 &&
						details.mediaTypes[ 0 ] === 'audio' &&
						new URL( details.requestingUrl ).origin === new URL( getCurrentRendererUrl() ).origin &&
						isVoiceInputEnabled()
				);
			}
		);

		session.defaultSession.webRequest.onBeforeSendHeaders(
			{ urls: YOUTUBE_EMBED_URL_PATTERNS },
			( details, callback ) => {
				callback( {
					requestHeaders: getYouTubeEmbedRequestHeaders( details.requestHeaders ),
				} );
			}
		);

		handleSiteFiles();

		session.defaultSession.webRequest.onHeadersReceived( ( details, callback ) => {
			// Only set a custom CSP header the main window UI. For other pages (like login) we should
			// use the CSP provided by the server, which is more likely to be up-to-date and complete.
			if ( details.url !== getCurrentRendererUrl() ) {
				callback( details );
				return;
			}

			const basePolicies = [
				"default-src 'self'",
				"script-src-attr 'none'",
				// The email view's frame inherits this policy, and the email a site
				// sends loads images from the site: a localhost port or a custom domain.
				`img-src 'self' https://*.gravatar.com https://*.wp.com https://blueprintlibrary.wordpress.com https://blueprintslibraryv2.wpcomstaging.com http://localhost:* http://*.local https://*.local data: ${ SITE_FILE_SCHEME }:`,
				"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // unsafe-inline: components inject their styles at runtime
				// The agentic UI's design system view loads DESIGN.md fonts.
				"font-src 'self' https://fonts.gstatic.com",
				process.env.NODE_ENV === 'development'
					? "script-src 'self' 'unsafe-eval' 'unsafe-inline' data: http://localhost:*"
					: // wasm-unsafe-eval: the terminal's engine is WebAssembly. It doesn't allow eval().
					  "script-src 'self' 'wasm-unsafe-eval'",
				// Site preview uses `<webview>` to host local WordPress sites
				// served from arbitrary localhost ports and (optionally) HTTPS
				// custom domains.
				'frame-src http: https:',
			];
			const prodPolicies = [
				`connect-src 'self' https://public-api.wordpress.com https://api.wordpress.org ${ SITE_FILE_SCHEME }:`,
			];
			const devPolicies = [
				// react-devtools uses localhost
				`connect-src 'self' https://public-api.wordpress.com https://api.wordpress.org ws://localhost:* ${ SITE_FILE_SCHEME }:`,
			];
			const policies = [
				...basePolicies,
				...( process.env.NODE_ENV === 'development' ? devPolicies : prodPolicies ),
			];

			callback( {
				...details,
				responseHeaders: {
					...details.responseHeaders,
					'Content-Security-Policy': [ policies.filter( Boolean ).join( '; ' ) ],
				},
			} );
		} );

		setupIpc();

		try {
			await runStartupTasks( [ moveAiSessionsToStudioDir ] );
		} catch ( error ) {
			Sentry.captureException( error );
		}

		// Brings the config file up to date before anything reads it. A file from a newer Studio CLI,
		// or one that can't be imported, would show the user no sites, so Studio stops instead.
		try {
			await readConfig();
		} catch ( error ) {
			Sentry.captureException( error );
			const tooNew = error instanceof ConfigTooNewError;
			const heading = tooNew
				? __( 'Update WordPress Studio' )
				: __( 'Could not read your settings' );
			await dialog.showMessageBox( {
				type: 'error',
				title: heading,
				message: heading,
				detail: tooNew
					? __(
							'Your settings were saved by a newer version of the Studio CLI. Update WordPress Studio to keep using them.'
					  )
					: `${ sprintf(
							// translators: %s is the path of the configuration file.
							__(
								'WordPress Studio could not read its settings in %s. Restart WordPress Studio to try again. If this keeps happening, contact support with the details below.'
							),
							getConfigPath()
					  ) }\n\n${ error instanceof Error ? error.message : String( error ) }`,
				buttons: [ __( 'Quit' ) ],
			} );
			app.exit( 1 );
			return;
		}

		await startCliEventsSubscriber();
		void refreshSpotlightIndex();

		await initializeTour();

		await createMainWindow();
		startAutomations();

		void setupSentryUserId().catch( Sentry.captureException );

		void maybePromptNightlySwitch().catch( Sentry.captureException );
		startNightlyPromptPoller();
		prepareSpareWordPress();

		// The app's first run is when no stat was ever bumped.
		const isFirstLaunch = ! Object.keys( ( await readConfig() ).stats.lastBump ).length;
		if ( isFirstLaunch ) {
			bumpStat( StatsGroup.STUDIO_APP_LAUNCH, getPlatformMetric() );
		}

		// Bump a stat on each app launch, approximates total app launches
		bumpStat( StatsGroup.STUDIO_APP_LAUNCH_TOTAL, getPlatformMetric() );
		// Bump stat for unique weekly app launch, approximates weekly active users
		bumpAggregatedUniqueStat(
			StatsGroup.STUDIO_APP_LAUNCH_UNIQUE,
			getPlatformMetric(),
			'weekly'
		).catch( ( err ) => Sentry.captureException( err ) );
		// Bump stat for unique monthly app launch, approximates monthly active users
		bumpAggregatedUniqueStat(
			StatsGroup.STUDIO_APP_LAUNCH_UNIQUE_MONTHLY,
			getPlatformMetric(),
			'monthly'
		).catch( ( err ) => Sentry.captureException( err ) );

		// Tracks: structured launch event, runs in parallel with the MC Stats bumps above.
		// `is_first_launch` intentionally reuses the bump stats — they're a durable pre-existing marker,
		// so existing users read false and fresh installs read true. If the MC Stats launch bumps are
		// ever removed, migrate this to another durable per-install marker (e.g. `sentryUserId`) or a
		// dedicated flag, or it will silently report true on every launch. See the analytics design doc.
		void recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH, {
			is_first_launch: isFirstLaunch,
			defender_prompt_answer: await getDefenderPromptAnswer(),
		} ).catch( ( err ) => Sentry.captureException( err ) );

		await autoInstallWindowsCliIfNeeded();
		await autoInstallMacOSCliIfNeeded();
		await autoInstallLinuxCliIfNeeded();

		finishedInitialization = true;
		markStudioStarted();
	} );

	// Quit when all windows are closed, except on macOS. There, it's common
	// for applications and their menu bar to stay active until the user quits
	// explicitly with Cmd + Q.
	app.on( 'window-all-closed', () => {
		if ( process.platform !== 'darwin' ) {
			app.quit();
		}
	} );

	/**
	 * We want to stop all running sites (including the process daemon) in any of these cases:
	 * - There's a pending auto-update
	 * - There are no running sites (in which case we kill just the daemon)
	 * - There are running sites, and the user has confirmed they want to stop them upon closing the app
	 */
	let shouldStopSitesOnQuit = true;
	let isQuittingConfirmed = false;
	let restartSitesOnLaunch = true;

	// Opening Studio while it quits would show a window the quit then closes, so the new launch waits
	// for this instance to exit. On Windows, Squirrel's launcher next to the version folders starts the
	// newest one, which is the update when one was installed meanwhile.
	function relaunchAfterQuit( links: string[] ) {
		console.log( 'Studio was opened while quitting, it opens again once it has quit' );
		const squirrelLauncher = path.resolve(
			process.execPath,
			'..',
			'..',
			path.basename( process.execPath )
		);
		const isSquirrelInstall =
			process.platform === 'win32' &&
			fs.existsSync( path.resolve( squirrelLauncher, '..', 'Update.exe' ) );
		// A run from source passes Electron the app's path first.
		const appPath = process.argv.slice( 1, process.defaultApp ? 2 : 1 );
		app.relaunch( {
			execPath: isSquirrelInstall ? squirrelLauncher : process.execPath,
			args: [ ...appPath, ...links ],
		} );
	}

	const applyQuitSitesBehavior = ( behavior: QuitSitesBehavior ) => {
		shouldStopSitesOnQuit = behavior !== 'leave-running';
		restartSitesOnLaunch = behavior !== 'stop';
	};

	app.on( 'before-quit', ( event ) => {
		if ( isQuittingConfirmed ) {
			return;
		}

		// Windows ends a sync with Studio's process, so quitting would cut off one that has to finish,
		// like a pull halfway through rewriting the local site.
		if ( process.platform === 'win32' && hasUncancellableSyncOperations() ) {
			event.preventDefault();
			dialog.showMessageBoxSync( {
				message: __( 'Sync is finishing' ),
				detail: __(
					'WordPress Studio can quit once the sync is done. Quitting now would interrupt it and could leave your site incomplete.'
				),
				type: 'info',
				buttons: [ __( 'OK' ) ],
			} );
			return;
		}

		if ( hasActiveSyncOperations() ) {
			const QUIT_APP_BUTTON_INDEX = 0;
			const CANCEL_BUTTON_INDEX = 1;

			const messageInformation: Pick< MessageBoxSyncOptions, 'message' | 'detail' | 'type' > =
				hasCancellableSyncOperations()
					? {
							message: __( 'Sync is in progress' ),
							detail: __(
								"There's a sync operation in progress. Quitting the app will abort that operation. Are you sure you want to quit?"
							),
							type: 'warning',
					  }
					: {
							message: __( 'Sync will continue' ),
							detail: __( 'The sync will keep running after you quit WordPress Studio.' ),
							type: 'info',
					  };

			const clickedButtonIndex = dialog.showMessageBoxSync( {
				message: messageInformation.message,
				detail: messageInformation.detail,
				type: messageInformation.type,
				buttons: [ __( 'Yes, quit the app' ), __( 'No, take me back' ) ],
				cancelId: CANCEL_BUTTON_INDEX,
				defaultId: QUIT_APP_BUTTON_INDEX,
			} );

			if ( clickedButtonIndex === CANCEL_BUTTON_INDEX ) {
				event.preventDefault();
				return;
			}
		}

		if ( getAutoUpdaterState() === 'waiting-for-restart' ) {
			return;
		}

		event.preventDefault();

		void ( async () => {
			const runningSiteCount = ( await getSites().catch( () => [] ) ).filter(
				( site ) => site.running
			).length;
			const quitSitesBehavior = runningSiteCount > 0 ? await readQuitSitesBehavior() : undefined;

			if ( quitSitesBehavior !== undefined ) {
				applyQuitSitesBehavior( quitSitesBehavior );
			} else if ( runningSiteCount > 0 && ! process.env.E2E ) {
				const STOP_SITES_BUTTON_INDEX = 0;
				const KEEP_RUNNING_BUTTON_INDEX = 1;
				const CANCEL_BUTTON_INDEX = 2;

				const { response, checkboxChecked } = await dialog.showMessageBox( {
					type: 'question',
					message: _n( 'Keep the site running?', 'Keep the sites running?', runningSiteCount ),
					detail: _n(
						'Your site can stay available in the background after WordPress Studio quits.',
						'Your sites can stay available in the background after WordPress Studio quits.',
						runningSiteCount
					),
					buttons: [
						_n( 'Stop site', 'Stop sites', runningSiteCount ),
						_n( 'Keep site running', 'Keep sites running', runningSiteCount ),
						__( 'Cancel' ),
					],
					checkboxLabel: __( 'Remember my choice' ),
					cancelId: CANCEL_BUTTON_INDEX,
					defaultId: STOP_SITES_BUTTON_INDEX,
				} );

				if ( response === CANCEL_BUTTON_INDEX ) {
					return;
				}

				const behavior: QuitSitesBehavior =
					response === KEEP_RUNNING_BUTTON_INDEX ? 'leave-running' : 'stop';

				if ( checkboxChecked ) {
					await writeQuitSitesBehavior( behavior );
				}

				applyQuitSitesBehavior( behavior );
			}

			isQuittingConfirmed = true;
			app.quit();
		} )();
	} );

	let quitCleanup: 'pending' | 'running' | 'done' = 'pending';
	app.on( 'will-quit', ( event ) => {
		// Once the cleanup is done, the quit goes through. Sentry's own `will-quit` handler then ends
		// the session; otherwise every session counts as abnormal on the next launch.
		if ( quitCleanup === 'done' ) {
			return;
		}
		event.preventDefault();
		// `will-quit` fires again if anything calls `app.quit()` while the cleanup runs, for example
		// `window-all-closed` on Windows and Linux. A repeat only waits: running the cleanup again
		// would kill the `site stop --all` this one started.
		if ( quitCleanup === 'running' ) {
			return;
		}
		quitCleanup = 'running';
		isQuittingConfirmed = true;

		markAppQuitting();
		globalShortcut.unregisterAll();
		stopCliEventsSubscriber();
		stopCliCommands();
		closeKeptSshConnections();
		closeAllTerminals();

		void ( async () => {
			try {
				// The sites running now start again on the next launch, unless the user chose to stop them.
				const sites = await getSites().catch( () => [] );
				await updateSiteMetadata(
					Object.fromEntries(
						sites.map( ( site ) => [
							site.id,
							{ autoStart: restartSitesOnLaunch && site.running },
						] )
					)
				).catch( ( error ) => console.error( 'Failed to save auto-start on quit:', error ) );
				if ( shouldStopSitesOnQuit ) {
					await stopAllServers( STOP_ALL_SERVERS_ON_QUIT_TIMEOUT_MS );
				}
			} finally {
				quitCleanup = 'done';
				app.quit();
			}
		} )();
	} );

	app.on( 'activate', () => {
		if ( ! finishedInitialization ) {
			return;
		}

		if ( isQuittingConfirmed ) {
			relaunchAfterQuit( [] );
			return;
		}

		if ( ! getExistingMainWindow() ) {
			// On OS X it's common to re-create a window in the app when the
			// dock icon is clicked and there are no other windows open.
			void createMainWindow();
		}
	} );
}

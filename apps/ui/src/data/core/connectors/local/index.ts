import type { OnboardingHints } from '@studio/common/lib/user-settings/user-preferences';
import { readTourProgress, tourProgressPatch } from '../tour-progress';
import { stripCliErrorEnvelope } from '@studio/common/lib/error-formatting';
import { SyncCancelledError } from '@studio/common/lib/sync/cancel';
import { fetchWordPressVersions } from '@studio/common/lib/wordpress-versions';
import { getSignInUrl } from '@studio/providers/wpcom';
import { __, sprintf } from '@wordpress/i18n';
import { download, menuShortcuts } from '../browser-tab';
import { buildPublishCheckoutUrl } from '../publish-checkout-url';
import { UnsupportedError } from '../unsupported-error';
import { readWapuuScore, writeWapuuScore } from '../wapuu-score-storage';
import {
	isSupportedServerVersion,
	supportsBlueprintPrefetch,
	supportsLiveSiteConnect,
	supportsMessageReplies,
	supportsProviderConnectCancellation,
	supportsUserSkills,
	UnsupportedServerError,
} from './server-version';
import { toPortConflictError } from '@/data/core/port-conflict';
import type {
	AgentApp,
	ActiveAgentRun,
	AiSessionSummary,
	AppGlobals,
	AuthUser,
	Checkpoint,
	Connector,
	InstalledApps,
	LoadedAiSession,
	LocalMediaFile,
	ProposedSitePath,
	SelectedSiteFolder,
	SiteDetails,
	SiteLimits,
	Billing,
	SiteAgentFile,
	GlobalSkill,
	SkillDetails,
	PreviewStatus,
	Snapshot,
	SnapshotUsage,
	StudioAssistantQuota,
	StudioAssistantTopUpPricing,
	StudioReferral,
	UserPreferences,
} from '../../types';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { Blueprint } from '@studio/blueprints';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type { AuthAnalytics, OnboardingAnalytics } from '@studio/common/lib/auth-tracks';
import type { SiteEvent, SiteListItem, SnapshotEvent } from '@studio/common/lib/cli-events';
import { TRACKS_EVENTS, type TracksAuthSource } from '@studio/common/lib/record-tracks-event';
import type { SyncEvent } from '@studio/common/lib/sync/activity';
import type { RawDirectoryEntry } from '@studio/common/types/sync-tree';
import type { CatalogModel } from '@studio/providers';

const WAPUU_SCORE_STORAGE_KEY = 'studio-local-wapuu-score';
const CHECK_IN_INTERVAL_MS = 5 * 60_000;

type ServerUserPreferences = Omit<
	UserPreferences,
	'studioCliInstalled' | 'studioCliExternallyManaged'
>;

interface LocalConnectorOptions {
	// Base URL of the local Studio server started by `studio ui`, e.g.
	// http://localhost:8081.
	apiBaseUrl: string;
	// Set when the server is a `studio serve` on another origin, such as a Studio Cloud machine:
	// requests carry the session cookie its host handed over, and signing in or out goes there.
	remote?: RemoteServerOptions;
}

interface RemoteServerOptions {
	signIn(): void;
	signOut(): Promise< void >;
	getBilling(): Promise< Billing >;
}

// Envelope used by the backend's `/events` SSE stream so a single connection
// can carry every live update consumed by the browser UI.
type ServerEvent =
	| { channel: 'agent'; payload: AgentRunEvent }
	| { channel: 'sync-activity'; payload: SyncEvent }
	| {
			channel: 'sync-connect';
			payload: { remoteSiteId: number; studioSiteId: string; autoOpenPush?: boolean };
	  }
	| { channel: 'site-event'; payload: SiteEvent }
	| { channel: 'snapshot-event'; payload: SnapshotEvent }
	| { channel: 'auth-event'; payload: unknown }
	| { channel: 'live-site-connecting'; payload: { remoteSite: string } };

/**
 * The `studio ui` data source: the browser analog of the Electron IPC
 * connector, talking to the local server (`apps/local`, bundled into and
 * launched by the Studio CLI) over HTTP + SSE instead of IPC.
 *
 * The server delegates to the local Studio CLI, so the same business logic the
 * desktop app runs is reachable here. The capabilities that depend on the local
 * machine (the real site list, start/stop, the agent) are implemented for real;
 * the few a browser can't offer throw `UnsupportedError`.
 */
export function createLocalConnector( { apiBaseUrl, remote }: LocalConnectorOptions ): Connector {
	// The server namespaces its API under /api so the SPA's real-path routes
	// (also /sessions/:id, /sites/:id) can share the same origin.
	const base = `${ apiBaseUrl.replace( /\/$/, '' ) }/api`;

	const agentListeners = new Set< ( event: AgentRunEvent ) => void >();
	const syncActivityListeners = new Set< ( event: SyncEvent ) => void >();
	const liveSiteConnectingListeners = new Set< ( remoteSite: string ) => void >();
	const syncConnectListeners = new Set<
		( event: { remoteSiteId: number; studioSiteId: string } ) => void
	>();
	const siteEventListeners = new Set< ( event: SiteEvent ) => void >();
	const snapshotEventListeners = new Set< ( event: SnapshotEvent ) => void >();
	const authListeners = new Set< () => void >();
	let eventSource: EventSource | undefined;
	let lastRequestAt = 0;
	const connectionRestoredListeners = new Set< () => void >();

	function request( path: string, init?: RequestInit ): Promise< Response > {
		const url = `${ base }${ path }`;
		if ( remote ) {
			lastRequestAt = Date.now();
			return fetch( url, { ...init, credentials: 'include' } );
		}
		return init ? fetch( url, init ) : fetch( url );
	}

	async function api< T >( path: string, init?: RequestInit ): Promise< T > {
		const response = await request( path, {
			...init,
			headers: {
				'Content-Type': 'application/json',
				...init?.headers,
			},
		} );
		if ( ! response.ok ) {
			const text = await response.text().catch( () => '' );
			// Server errors carry a user-facing `{ error }` body — surface that
			// message directly instead of the transport line.
			let serverError: string | undefined;
			let payload: unknown;
			try {
				payload = JSON.parse( text );
				if ( payload && typeof payload === 'object' && 'error' in payload ) {
					serverError =
						typeof payload.error === 'string' ? stripCliErrorEnvelope( payload.error ) : undefined;
				}
			} catch {
				// Not JSON; fall through to the transport error.
			}
			throw Object.assign(
				new Error(
					serverError ??
						`${ init?.method ?? 'GET' } ${ path } failed (${ response.status }): ${ text }`
				),
				{ payload }
			);
		}
		if ( response.status === 204 ) {
			return undefined as T;
		}
		return ( await response.json() ) as T;
	}

	// Fetch a server endpoint that returns a file and save it via the browser's
	// download mechanism — the browser-friendly substitute for a native Save-As
	// dialog. Returns the saved filename.
	async function downloadFromServer( endpoint: string ): Promise< string > {
		const response = await request( endpoint );
		if ( ! response.ok ) {
			const text = await response.text().catch( () => '' );
			throw new Error( `GET ${ endpoint } failed (${ response.status }): ${ text }` );
		}
		const disposition = response.headers.get( 'Content-Disposition' ) ?? '';
		const filename = /filename="?([^"]+)"?/.exec( disposition )?.[ 1 ] ?? 'download';
		const blob = await response.blob();
		return download( blob, filename, blob.type );
	}

	// Upload a File's bytes and get back a server-side temp path — the browser
	// substitute for an Electron filesystem path. Path-based operations (import a
	// backup, attach a file for the agent) then work just as on the desktop.
	async function uploadFile( file: File, signal?: AbortSignal ): Promise< string > {
		const response = await request( `/uploads?name=${ encodeURIComponent( file.name ) }`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/octet-stream' },
			body: file,
			signal,
		} );
		if ( ! response.ok ) {
			const text = await response.text().catch( () => '' );
			throw new Error( `POST /uploads failed (${ response.status }): ${ text }` );
		}
		return ( ( await response.json() ) as { path: string } ).path;
	}

	// The browser's EventSource reconnects on its own; `reconnected` counts a deliberate reopen
	// as a restored connection too, so the app refetches what it missed.
	function openEvents( reconnected: boolean ) {
		eventSource?.close();
		eventSource = new EventSource( `${ base }/events`, { withCredentials: !! remote } );
		let hasConnected = reconnected;
		eventSource.onopen = () => {
			if ( hasConnected ) {
				connectionRestoredListeners.forEach( ( listener ) => listener() );
			}
			hasConnected = true;
		};
		eventSource.onmessage = ( message ) => {
			let parsed: ServerEvent;
			try {
				parsed = JSON.parse( message.data ) as ServerEvent;
			} catch {
				return;
			}
			if ( parsed.channel === 'agent' ) {
				agentListeners.forEach( ( listener ) => listener( parsed.payload ) );
			} else if ( parsed.channel === 'sync-activity' ) {
				syncActivityListeners.forEach( ( listener ) => listener( parsed.payload ) );
			} else if ( parsed.channel === 'sync-connect' ) {
				syncConnectListeners.forEach( ( listener ) => listener( parsed.payload ) );
			} else if ( parsed.channel === 'site-event' ) {
				siteEventListeners.forEach( ( listener ) => listener( parsed.payload ) );
			} else if ( parsed.channel === 'snapshot-event' ) {
				snapshotEventListeners.forEach( ( listener ) => listener( parsed.payload ) );
			} else if ( parsed.channel === 'auth-event' ) {
				authListeners.forEach( ( listener ) => listener() );
			} else if ( parsed.channel === 'live-site-connecting' ) {
				liveSiteConnectingListeners.forEach( ( listener ) =>
					listener( parsed.payload.remoteSite )
				);
			}
		};
	}

	// Where a site's own skills are made and changed, or Studio's for all sites.
	const skillsPath = ( siteId: string | null ) =>
		siteId ? `/sites/${ encodeURIComponent( siteId ) }/skills` : '/global-skills/studio';

	// Browser served by the local CLI: no native file dialogs, but the server
	// runs on the user's machine so it can still open paths in OS apps. The
	// preview is a cross-origin iframe, so the annotation inspector can't run.
	let agentSteering = ! remote;
	let serverCapabilities: {
		branchSession?: boolean;
		checkpoints?: boolean;
		queuedMessages?: boolean;
		sessionConfirmations?: boolean;
		chatMentions?: boolean;
		sessionProviderThinking?: boolean;
		agentSteering?: boolean;
		remoteChats?: boolean;
		sidebarSiteReorder?: boolean;
		sidebarSiteInsert?: boolean;
		sidebarSectionSort?: boolean;
		sidebarSiteOrder?: boolean;
		siteActivation?: boolean;
		staticSiteImport?: boolean;
		studioReferral?: boolean;
	} = {};
	// A Studio Cloud machine on an older Studio has no route for it.
	let canPrefetchBlueprintPackages = true;
	let canConnectLiveSites = true;
	const branchSession: NonNullable< Connector[ 'branchSession' ] > = ( sessionId, entryId ) =>
		api( `/sessions/${ encodeURIComponent( sessionId ) }/branch`, {
			method: 'POST',
			body: JSON.stringify( { entryId } ),
		} );
	const getChatQueues: NonNullable< Connector[ 'getChatQueues' ] > = () => api( '/session-queues' );
	const saveChatQueue: NonNullable< Connector[ 'saveChatQueue' ] > = ( sessionId, queue ) =>
		api( `/sessions/${ encodeURIComponent( sessionId ) }/queue`, {
			method: 'PUT',
			body: JSON.stringify( queue ),
		} );
	const downloadChatImage: NonNullable< Connector[ 'downloadChatImage' ] > = async (
		url,
		signal
	) => {
		const response = await request( '/media/attach-image', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { url } ),
			signal,
		} );
		if ( response.status === 413 ) return 'too-large';
		return response.ok ? response.blob() : null;
	};

	const setSessionThinking: Connector[ 'setSessionThinking' ] = ( sessionId, model, thinking ) =>
		api< void >( `/sessions/${ encodeURIComponent( sessionId ) }/thinking`, {
			method: 'POST',
			body: JSON.stringify( { model, thinking } ),
		} );

	const capabilities: Connector[ 'capabilities' ] = {
		messageReplies: ! remote,
		sidebarSiteReorder: false,
		sidebarSiteInsert: false,
		sidebarSectionSort: false,
		sidebarSiteOrder: false,
		nativeFolderPicker: false,
		annotatePreview: false,
		studioLogs: false,
		localMachine: ! remote,
		loopbackSignIn: ! remote,
		interactiveTour: ! remote,
		providerConnectCancellation: ! remote,
		// `studio ui` serves this UI itself; a remote server says in `init()`.
		globalSkills: ! remote,
		skillEditing: ! remote,
		// The server says in `init()`.
		checkpoints: false,
		remoteChats: ! remote,
	};

	return {
		async init() {
			const server = await api< {
				version: string | null;
				capabilities?: typeof serverCapabilities;
				features?: { walkthroughEnrollment?: boolean };
			} >( '/version' );
			serverCapabilities = server.capabilities ?? {};
			capabilities.sidebarSiteReorder = serverCapabilities.sidebarSiteReorder === true;
			capabilities.sidebarSiteInsert = serverCapabilities.sidebarSiteInsert === true;
			capabilities.sidebarSectionSort = serverCapabilities.sidebarSectionSort === true;
			capabilities.sidebarSiteOrder = serverCapabilities.sidebarSiteOrder === true;
			capabilities.siteActivation = serverCapabilities.siteActivation === true;
			capabilities.staticSiteImport = serverCapabilities.staticSiteImport === true;
			capabilities.checkpoints = serverCapabilities.checkpoints === true;
			capabilities.sessionConfirmations = serverCapabilities.sessionConfirmations === true;
			capabilities.chatMentions = serverCapabilities.chatMentions === true;
			if ( remote ) {
				const { version } = server;
				agentSteering = serverCapabilities.agentSteering === true;
				capabilities.remoteChats = serverCapabilities.remoteChats === true;
				if ( ! isSupportedServerVersion( version ) ) {
					throw new UnsupportedServerError( version );
				}
				capabilities.globalSkills = supportsUserSkills( version );
				capabilities.skillEditing = supportsUserSkills( version );
				capabilities.messageReplies = supportsMessageReplies( version );
				canPrefetchBlueprintPackages = supportsBlueprintPrefetch( version );
				canConnectLiveSites = supportsLiveSiteConnect( version );
				capabilities.providerConnectCancellation = supportsProviderConnectCancellation( version );
				capabilities.interactiveTour = server.features?.walkthroughEnrollment === true;
				// A remote server may sleep once nobody uses it, and an open stream would reconnect, and
				// wake it, right after. So the stream runs only while the page has focus (the site
				// preview's frame counts), and reopening it refetches what changed meanwhile. The
				// stream doesn't count as use either, so a focused page checks in when it has sent
				// nothing for a while.
				const checkIn = () => void request( '/health' ).catch( () => undefined );
				const followFocus = () => {
					if ( document.visibilityState !== 'visible' || ! document.hasFocus() ) {
						eventSource?.close();
					} else if ( eventSource?.readyState === EventSource.CLOSED ) {
						openEvents( true );
						checkIn();
					} else if ( Date.now() - lastRequestAt >= CHECK_IN_INTERVAL_MS ) {
						checkIn();
					}
				};
				window.addEventListener( 'focus', followFocus );
				// Focus moving into the preview's frame blurs the window but stays on the page.
				window.addEventListener( 'blur', () => setTimeout( followFocus, 0 ) );
				document.addEventListener( 'visibilitychange', followFocus );
				// Focus can also leave from inside that frame without the page hearing of it.
				setInterval( followFocus, 30_000 );
			}
			openEvents( false );
		},

		capabilities,

		// Auth — surfaces the WordPress.com user the CLI is already logged in as
		// (read from the shared auth token by the server). The app isn't gated on
		// it, but the user menu should show the real account.
		agenticRequiresAuth: false,
		async getAuthUser(): Promise< AuthUser | null > {
			return api< AuthUser | null >( '/auth/user' );
		},
		// Redirect-based WordPress.com login when the server has an OAuth client
		// configured: a popup goes through WordPress.com to /auth/callback, which
		// stores the token and posts back here. Falls back to the paste flow
		// (`studio auth login`-style) when no client is configured.
		async authenticate(
			signup = false,
			source: TracksAuthSource = 'unknown',
			analytics?: AuthAnalytics
		) {
			if ( remote ) {
				remote.signIn();
				return;
			}
			// Open the popup synchronously (inside the click gesture) so it isn't
			// blocked, then navigate it once the authorize URL is resolved.
			const popupName = `studio-auth-${ crypto.randomUUID() }`;
			let popup = window.open( 'about:blank', popupName, 'width=600,height=720' );

			let loginUrl: string | null = null;
			let authAttemptId: string | undefined;
			const cancel = ( launchFailed = false ) =>
				api( '/auth/cancel', {
					method: 'POST',
					body: JSON.stringify( { auth_attempt_id: authAttemptId, launch_failed: launchFailed } ),
				} ).catch( () => undefined );
			const analyticsParams = new URLSearchParams( { source } );
			for ( const [ key, value ] of Object.entries( analytics ?? {} ) ) {
				if ( value !== undefined ) analyticsParams.set( key, String( value ) );
			}
			try {
				( { url: loginUrl, authAttemptId } = await api< {
					url: string | null;
					authAttemptId?: string;
				} >(
					`/auth/login-url?redirect_uri=${ encodeURIComponent(
						`${ window.location.origin }/auth/callback`
					) }${ signup ? '&signup=1' : '' }&${ analyticsParams }`
				) );
			} catch {
				loginUrl = null;
			}

			if ( ! loginUrl ) {
				// No OAuth client configured → paste-the-token fallback.
				popup?.close();
				const redirectUri = 'https://developer.wordpress.com/copy-oauth-token';
				window.open(
					getSignInUrl( { redirectUri, locale: 'en', signup } ),
					'_blank',
					'noopener,noreferrer'
				);
				const token = window.prompt(
					__( 'After approving access on WordPress.com, paste the authentication token here:' )
				);
				if ( token?.trim() ) {
					await api( '/auth/login', {
						method: 'POST',
						body: JSON.stringify( { token: token.trim(), auth_attempt_id: authAttemptId } ),
					} );
				} else {
					void cancel();
				}
				return;
			}

			if ( popup ) {
				popup.location.href = loginUrl;
			} else {
				popup = window.open( loginUrl, popupName );
				if ( ! popup ) {
					void cancel( true );
					return;
				}
			}

			// Wait for the callback page to report success (it has already stored the
			// token server-side); resolve quietly if the user closes the popup.
			await new Promise< void >( ( resolve, reject ) => {
				function onMessage( event: MessageEvent ) {
					if ( event.origin !== window.location.origin || ! event.data ) {
						return;
					}
					if ( authAttemptId && event.data.auth_attempt_id !== authAttemptId ) return;
					if ( event.data.type === 'studio-auth-success' ) {
						cleanup();
						resolve();
					} else if ( event.data.type === 'studio-auth-error' ) {
						cleanup();
						reject( new Error( event.data.message || 'Login failed' ) );
					}
				}
				window.addEventListener( 'message', onMessage );
				const closedTimer = setInterval( () => {
					if ( popup?.closed ) {
						void cancel();
						cleanup();
						resolve();
					}
				}, 500 );
				function cleanup() {
					window.removeEventListener( 'message', onMessage );
					clearInterval( closedTimer );
				}
			} );
		},
		async logout() {
			if ( remote ) {
				await remote.signOut();
				return;
			}
			await api( '/auth/logout', { method: 'POST' } );
		},
		// Only a remote server's host sells plans. One from before the route reports no limits.
		...( remote && {
			async getSiteLimits() {
				const response = await request( '/site-limits' );
				if ( response.status === 404 ) {
					return null;
				}
				if ( ! response.ok ) {
					throw new Error( `GET /site-limits failed (${ response.status })` );
				}
				return ( await response.json() ) as SiteLimits | null;
			},
			getBilling: remote.getBilling,
		} ),
		onAuthStateChanged( listener ) {
			authListeners.add( listener );
			return () => authListeners.delete( listener );
		},
		async getOnboardingCompleted() {
			return api< boolean >( '/onboarding' );
		},
		async setOnboardingCompleted( completed, analytics?: OnboardingAnalytics ) {
			await api( '/onboarding', {
				method: 'PATCH',
				body: JSON.stringify( { completed, analytics } ),
			} );
		},
		async getUsageNoticePending() {
			return api< boolean >( '/usage-notice' );
		},
		async setUsageNoticeSeen() {
			await api( '/usage-notice/seen', { method: 'PUT' } );
		},

		// Sites — the local machine's real Studio sites, served by the CLI.
		async getSites(): Promise< SiteDetails[] > {
			return api< SiteDetails[] >( '/sites' );
		},
		async startSite( id ) {
			try {
				return await api< SiteListItem >( `/sites/${ encodeURIComponent( id ) }/start`, {
					method: 'POST',
				} );
			} catch ( error ) {
				throw toPortConflictError( ( error as { payload?: unknown } ).payload ) ?? error;
			}
		},
		async closePortHolder( port, pid ) {
			await api( '/port-holders/close', {
				method: 'POST',
				body: JSON.stringify( { port, pid } ),
			} );
		},
		async stopSite( id ) {
			return api< SiteListItem >( `/sites/${ encodeURIComponent( id ) }/stop`, { method: 'POST' } );
		},
		async getSiteThumbnail( siteId ) {
			const { thumbnail } = await api< { thumbnail: string | null } >(
				`/sites/${ encodeURIComponent( siteId ) }/thumbnail`
			);
			return thumbnail;
		},
		async captureAnnotationRegion() {
			throw new Error( 'Annotation screenshots are not available in the browser yet.' );
		},
		async captureSitePreview( siteId, { path, width, height } ) {
			const { thumbnail } = await api< { thumbnail: string | null } >(
				`/sites/${ encodeURIComponent( siteId ) }/capture-preview`,
				{ method: 'POST', body: JSON.stringify( { path, width, height } ) }
			);
			return thumbnail;
		},
		async getSiteDesign( siteId ) {
			return api( `/sites/${ encodeURIComponent( siteId ) }/design` );
		},
		async fixSiteDesignDrift( siteId, fixes ) {
			return api( `/sites/${ encodeURIComponent( siteId ) }/design/fixes`, {
				method: 'POST',
				body: JSON.stringify( { fixes } ),
			} );
		},

		// Site creation — delegated to the CLI `create` on the local machine.
		async createSite( params ): Promise< SiteDetails > {
			let { blueprint } = params;
			if ( blueprint && typeof blueprint === 'object' && 'librarySlug' in blueprint ) {
				const { bundleUrl, blueprint: declaration } = blueprint;
				blueprint = declaration;
				if ( bundleUrl ) {
					const response = await fetch( bundleUrl );
					if ( ! response.ok ) {
						throw new Error(
							sprintf( __( 'Failed to fetch Blueprint: HTTP %d' ), response.status )
						);
					}
					blueprint = new File( [ await response.blob() ], 'blueprint.zip' );
				}
			}
			return api< SiteDetails >( '/sites', {
				method: 'POST',
				body: JSON.stringify( {
					name: params.name,
					path: params.path,
					phpVersion: params.phpVersion,
					fileAccess: params.fileAccess,
					wpVersion: params.wpVersion,
					customDomain: params.customDomain,
					enableHttps: params.enableHttps,
					adminUsername: params.adminUsername,
					adminPassword: params.adminPassword,
					adminEmail: params.adminEmail,
					skipStart: params.skipStart,
					flowType: params.flowType,
					staticImportSource: params.staticImportSource,
					blueprint: blueprint instanceof File ? await uploadFile( blueprint ) : blueprint,
				} ),
			} );
		},
		async generateProposedSiteName(): Promise< string > {
			// The server derives this from its own (authoritative) site list.
			const { name } = await api< { name: string } >( '/site-defaults/name' );
			return name;
		},
		async generateNumberedSiteName( baseName ): Promise< string > {
			const { name } = await api< { name: string } >(
				`/site-defaults/name?base=${ encodeURIComponent( baseName ) }`
			);
			return name;
		},
		async generateProposedSitePath( siteName ): Promise< ProposedSitePath > {
			return api< ProposedSitePath >(
				`/site-defaults/path?name=${ encodeURIComponent( siteName ) }`
			);
		},
		// The browser has no native folder picker; this checks a known path.
		async selectSiteFolder( folderPath, options ): Promise< SelectedSiteFolder | null > {
			return api< SelectedSiteFolder >( '/site-defaults/folder', {
				method: 'POST',
				body: JSON.stringify( { path: folderPath, ...options } ),
			} );
		},
		async selectDefaultSiteDirectory(): Promise< string | null > {
			// No native folder picker in a browser.
			return null;
		},
		async isCertificateTrusted() {
			return ( await api< { trusted: boolean } >( '/certificate' ) ).trusted;
		},
		async trustCertificate() {
			await api( '/certificate/trust', { method: 'POST' } );
		},
		async comparePaths( path1, path2 ) {
			const { equal } = await api< { equal: boolean } >( '/paths/compare', {
				method: 'POST',
				body: JSON.stringify( { path1, path2 } ),
			} );
			return equal;
		},

		// Delete a site via the CLI; `deleteFiles` defaults to true (the CLI's
		// own default), so only forward the override when the caller opts out.
		async deleteSite( id, deleteFiles ) {
			const query = deleteFiles === false ? '?deleteFiles=false' : '';
			return api< { warnings: string[] } >( `/sites/${ encodeURIComponent( id ) }${ query }`, {
				method: 'DELETE',
			} );
		},
		// Duplicate a site; the server picks the numbered name + new id and copies
		// the files, mirroring the desktop's copy flow.
		async copySite( sourceSiteId ): Promise< SiteDetails > {
			return api< SiteDetails >( `/sites/${ encodeURIComponent( sourceSiteId ) }/copy`, {
				method: 'POST',
			} );
		},
		// Edit site settings — the server diffs against the current site and runs
		// the CLI `site set`, the same path the desktop takes.
		async updateSite( site, wpVersion, port ) {
			await api( `/sites/${ encodeURIComponent( site.id ) }/update`, {
				method: 'POST',
				body: JSON.stringify( { site, wpVersion, port } ),
			} );
		},
		async updateSitesSortOrder( updates ) {
			await api( '/sites/sort-order', { method: 'POST', body: JSON.stringify( { updates } ) } );
		},

		async setSiteFrontendAdminBar( siteId, hidden ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/frontend-admin-bar`, {
				method: 'PATCH',
				body: JSON.stringify( { hidden } ),
			} );
		},

		async getCheckpoints( siteId ) {
			return api< Checkpoint[] >( `/sites/${ encodeURIComponent( siteId ) }/checkpoints` );
		},
		async createCheckpoint( siteId, name ) {
			return api< Checkpoint >( `/sites/${ encodeURIComponent( siteId ) }/checkpoints`, {
				method: 'POST',
				body: JSON.stringify( { name } ),
			} );
		},
		async restoreCheckpoint( siteId, checkpointId ) {
			await api(
				`/sites/${ encodeURIComponent( siteId ) }/checkpoints/${ encodeURIComponent(
					checkpointId
				) }/restore`,
				{ method: 'POST' }
			);
		},
		async deleteCheckpoint( siteId, checkpointId ) {
			await api(
				`/sites/${ encodeURIComponent( siteId ) }/checkpoints/${ encodeURIComponent(
					checkpointId
				) }`,
				{ method: 'DELETE' }
			);
		},
		async deleteAllCheckpoints( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/checkpoints`, { method: 'DELETE' } );
		},
		async getCheckpointStorage( siteId ) {
			return (
				await api< { bytes: number } >(
					`/sites/${ encodeURIComponent( siteId ) }/checkpoints/storage`
				)
			).bytes;
		},
		// Export downloads the archive in the browser (no native Save-As dialog).
		async exportFullSite( siteId, options ): Promise< string | null > {
			options?.onStarted?.();
			return downloadFromServer( `/sites/${ encodeURIComponent( siteId ) }/export?mode=full` );
		},
		async exportDatabase( siteId, options ): Promise< string | null > {
			options?.onStarted?.();
			return downloadFromServer( `/sites/${ encodeURIComponent( siteId ) }/export?mode=database` );
		},

		getWordPressVersions: fetchWordPressVersions,

		async getWpVersion( siteId ) {
			const { wpVersion } = await api< { wpVersion: string } >(
				`/sites/${ encodeURIComponent( siteId ) }/wp-version`
			);
			return wpVersion;
		},

		async getFilePath( file, signal ) {
			// No real filesystem path in a browser, so upload the bytes and hand
			// back the server-side temp path the path-based operations expect.
			return uploadFile( file, signal );
		},
		downloadChatImage: remote ? undefined : downloadChatImage,
		async readLocalMediaFile( filePath ): Promise< LocalMediaFile > {
			const response = await request( `/media/read?path=${ encodeURIComponent( filePath ) }` );
			if ( ! response.ok ) {
				const text = await response.text().catch( () => '' );
				throw new Error( `GET /media/read failed (${ response.status }): ${ text }` );
			}
			return {
				name: filePath.split( '/' ).pop() ?? filePath,
				mimeType: response.headers.get( 'Content-Type' ) ?? 'application/octet-stream',
				data: await response.arrayBuffer(),
			};
		},
		async readBlueprint( source ) {
			if ( ! ( source instanceof File ) ) {
				throw new UnsupportedError( 'readBlueprint' );
			}
			return api< Blueprint >( '/blueprints/read', {
				method: 'POST',
				body: JSON.stringify( { path: await uploadFile( source ) } ),
			} );
		},
		async importSiteFromBackup( siteId, backupPath, options ): Promise< void > {
			await api< void >( `/sites/${ encodeURIComponent( siteId ) }/import`, {
				method: 'POST',
				body: JSON.stringify( {
					path: backupPath,
					suppressTracksEvent: options?.suppressTracksEvent,
				} ),
			} );
		},

		// Preview snapshots + WordPress.com sync — backed by the server's snapshot
		// manager and sync routes (the same shared code the desktop uses).
		async getSnapshots(): Promise< Snapshot[] > {
			return api< Snapshot[] >( '/snapshots' );
		},
		async getSnapshotUsage(): Promise< SnapshotUsage | null > {
			return api< SnapshotUsage | null >( '/snapshots/usage' );
		},
		async getStudioAssistantQuota() {
			// The server proxies the WordPress.com quota endpoint and returns
			// the already-parsed shape (or null when signed out).
			return api< StudioAssistantQuota | null >( '/quota' );
		},
		async getStudioAssistantTopUpPricing( locale?: string ) {
			// Proxied server-side for the same reason as the quota: the browser
			// UI never holds the wpcom token.
			const query = locale ? `?locale=${ encodeURIComponent( locale ) }` : '';
			return api< StudioAssistantTopUpPricing | null >( `/top-up-pricing${ query }` );
		},
		get getStudioReferral() {
			return serverCapabilities.studioReferral
				? () => api< StudioReferral | null >( '/referral' )
				: undefined;
		},
		async deleteAllSnapshots() {
			await api( '/snapshots', { method: 'DELETE' } );
		},
		async publishPreviewSite(
			siteId,
			existingHostname,
			name,
			liveSite
		): Promise< { url: string } > {
			// A hostname means "refresh this preview"; otherwise create a new one.
			return api< { url: string } >( `/sites/${ encodeURIComponent( siteId ) }/preview`, {
				method: 'POST',
				body: JSON.stringify( { hostname: existingHostname, name, liveSite } ),
			} );
		},
		async deleteSnapshot( hostname ) {
			await api( `/snapshots/${ encodeURIComponent( hostname ) }`, { method: 'DELETE' } );
		},
		async renameSnapshot( hostname, name ) {
			await api( `/snapshots/${ encodeURIComponent( hostname ) }`, {
				method: 'PATCH',
				body: JSON.stringify( { name } ),
			} );
		},
		async getSitePublishStatus( siteId, remoteSiteId, provider ) {
			return api(
				`/sites/${ encodeURIComponent( siteId ) }/publish-status/${ encodeURIComponent(
					remoteSiteId
				) }?provider=${ provider ?? 'wpcom' }`
			);
		},
		async getPreviewStatus( hostname ): Promise< PreviewStatus > {
			return api< PreviewStatus >( `/snapshots/${ encodeURIComponent( hostname ) }/status` );
		},
		async getRemoteSites( provider, localSiteId ) {
			return api(
				`/remote-sites/${ provider }${
					localSiteId ? `?localSiteId=${ encodeURIComponent( localSiteId ) }` : ''
				}`
			);
		},
		async activateRemoteSite( provider, id, step ) {
			return api( `/remote-sites/${ provider }/${ encodeURIComponent( id ) }/activation`, {
				method: 'POST',
				body: JSON.stringify( { step } ),
			} );
		},
		async getSiteVisibility( provider, id ) {
			return api( `/remote-sites/${ provider }/${ encodeURIComponent( id ) }/visibility` );
		},
		async setSiteVisibility( provider, id, visibility ) {
			return api( `/remote-sites/${ provider }/${ encodeURIComponent( id ) }/visibility`, {
				method: 'POST',
				body: JSON.stringify( { visibility } ),
			} );
		},
		async listAccountSites( provider ) {
			return api( `/remote-sites/${ provider }/account` );
		},
		async addRemoteSite( provider, site ) {
			await api( `/remote-sites/${ provider }`, { method: 'POST', body: JSON.stringify( site ) } );
		},
		async removeRemoteSite( provider, remoteSiteId ) {
			await api( `/remote-sites/${ provider }/${ encodeURIComponent( remoteSiteId ) }`, {
				method: 'DELETE',
			} );
		},
		async connectRemoteSite( provider, localSiteId, site ) {
			await api( `/sites/${ encodeURIComponent( localSiteId ) }/remote-sites/${ provider }`, {
				method: 'POST',
				body: JSON.stringify( site ),
			} );
		},
		async runSitesAction( provider, action, input = {} ) {
			return api( `/remote-sites/${ provider }/actions/${ action }`, {
				method: 'POST',
				body: JSON.stringify( input ),
			} );
		},
		async resolveRemoteSite( provider, input ) {
			return api( `/remote-sites/${ provider }/resolve`, {
				method: 'POST',
				body: JSON.stringify( input ),
			} );
		},
		async disconnectRemoteSite( provider, localSiteId, remoteSiteId ) {
			await api(
				`/sites/${ encodeURIComponent(
					localSiteId
				) }/remote-sites/${ provider }/${ encodeURIComponent( remoteSiteId ) }`,
				{ method: 'DELETE' }
			);
		},
		async getSiteCreationVisibility( provider, input = {} ) {
			const query = new URLSearchParams( input ).toString();
			return api( `/remote-sites/${ provider }/creation-visibility${ query && `?${ query }` }` );
		},
		async createRemoteSite( provider, localSiteId, site, connect ) {
			return api( `/sites/${ encodeURIComponent( localSiteId ) }/remote-sites/${ provider }/new`, {
				method: 'POST',
				body: JSON.stringify( { ...site, connect } ),
			} );
		},
		onSyncConnectSite( listener ) {
			syncConnectListeners.add( listener );
			return () => syncConnectListeners.delete( listener );
		},
		// Browser analog of the desktop's wp-studio:// deep link: after the user
		// opens the "Create new" checkout, ask the server to watch the account's
		// WordPress.com sites and report the new one back on the `sync-connect`
		// channel, which onSyncConnectSite above hands to the auto-connect hook.
		async watchForPublishedSite( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/watch-published-site`, {
				method: 'POST',
			} );
		},
		async pushSite( provider, siteId, remoteSiteId, options ) {
			const result = await api< { cancelled?: boolean } >(
				`/sites/${ encodeURIComponent( siteId ) }/remote-sites/${ provider }/${ encodeURIComponent(
					remoteSiteId
				) }/push`,
				{ method: 'POST', body: JSON.stringify( { options } ) }
			);
			// The server reports a cancel instead of failing the request; turn it
			// back into an error for the caller.
			if ( result?.cancelled ) {
				throw new SyncCancelledError();
			}
		},

		async cancelSync( siteId, remoteSiteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/sync/cancel`, {
				method: 'POST',
				body: JSON.stringify( { remoteSiteId } ),
			} );
		},
		async pullSite( provider, siteId, remoteSiteId, options ) {
			const result = await api< { cancelled?: boolean } >(
				`/sites/${ encodeURIComponent( siteId ) }/remote-sites/${ provider }/${ encodeURIComponent(
					remoteSiteId
				) }/pull`,
				{ method: 'POST', body: JSON.stringify( { options } ) }
			);
			if ( result?.cancelled ) {
				throw new SyncCancelledError();
			}
		},
		onSyncActivity( listener ) {
			syncActivityListeners.add( listener );
			return () => syncActivityListeners.delete( listener );
		},
		async getRemoteBackupId( provider, remoteSiteId ) {
			return api< string | null >(
				`/remote-sites/${ provider }/${ encodeURIComponent( remoteSiteId ) }/backup`
			);
		},
		async listRemoteBackupFiles( provider, remoteSiteId, backupId, path ) {
			return api< Record< string, unknown > >(
				`/remote-sites/${ provider }/${ encodeURIComponent(
					remoteSiteId
				) }/backup-files?backupId=${ encodeURIComponent( backupId ) }&path=${ encodeURIComponent(
					path
				) }`
			);
		},
		async listLocalFileTree( siteId, path, depth ) {
			return api< RawDirectoryEntry[] >(
				`/sites/${ encodeURIComponent( siteId ) }/file-tree?path=${ encodeURIComponent(
					path
				) }&depth=${ depth }`
			);
		},
		async getDirectorySize( siteId, path ) {
			return api< number >(
				`/sites/${ encodeURIComponent( siteId ) }/directory-size?path=${ encodeURIComponent(
					path.join( '/' )
				) }`
			);
		},
		async getFileSize( siteId, path ) {
			return api< number >(
				`/sites/${ encodeURIComponent( siteId ) }/file-size?path=${ encodeURIComponent(
					path.join( '/' )
				) }`
			);
		},
		async getIsMultisite( siteId ) {
			return api< boolean >( `/sites/${ encodeURIComponent( siteId ) }/multisite` );
		},
		getPublishCheckoutUrl( site ): string {
			// The post-checkout auto-connect relies on the deep-link listener, which
			// a browser tab can't receive, so the user finishes by connecting the
			// new site from the picker.
			return buildPublishCheckoutUrl( site );
		},

		// AI sessions — the headline. HTTP routes on the local server, backed by
		// the shared session store and the same CLI agent the desktop forks.
		async getSessions(): Promise< AiSessionSummary[] > {
			return api< AiSessionSummary[] >( '/sessions' );
		},
		searchMessages: ( query, sessionIds, signal ) =>
			api( '/sessions/search-messages', {
				method: 'POST',
				body: JSON.stringify( { query, sessionIds } ),
				signal,
			} ),
		async getSession( sessionId ): Promise< LoadedAiSession > {
			return api< LoadedAiSession >( `/sessions/${ encodeURIComponent( sessionId ) }` );
		},
		async updateSessionMetadata( sessionId, patch ): Promise< AiSessionSummary > {
			return api< AiSessionSummary >( `/sessions/${ encodeURIComponent( sessionId ) }`, {
				method: 'PATCH',
				body: JSON.stringify( patch ),
			} );
		},
		async createSession( siteId, remoteSite ): Promise< AiSessionSummary > {
			return api< AiSessionSummary >( '/sessions', {
				method: 'POST',
				body: JSON.stringify( { siteId, remoteSite } ),
			} );
		},
		get branchSession() {
			return serverCapabilities.branchSession ? branchSession : undefined;
		},
		get getChatQueues() {
			return serverCapabilities.queuedMessages ? getChatQueues : undefined;
		},
		get saveChatQueue() {
			return serverCapabilities.queuedMessages ? saveChatQueue : undefined;
		},

		async continueSession( sessionId, prompt, options ): Promise< { runId: string } > {
			return api< { runId: string } >( `/sessions/${ encodeURIComponent( sessionId ) }/messages`, {
				method: 'POST',
				body: JSON.stringify( {
					prompt,
					turnId: options?.turnId,
					reply: options?.reply,
					displayMessage: options?.displayMessage,
					images: options?.images,
					files: options?.files,
					visualAnnotations: options?.visualAnnotations,
				} ),
			} );
		},
		async getActiveAgentRuns(): Promise< ActiveAgentRun[] > {
			return api< ActiveAgentRun[] >( '/runs/active' );
		},
		async setSessionModel( sessionId, model ) {
			await api( `/sessions/${ encodeURIComponent( sessionId ) }/model`, {
				method: 'POST',
				body: JSON.stringify( { model } ),
			} );
		},
		async setSessionProvider( sessionId, provider, model, thinking ) {
			await api( `/sessions/${ encodeURIComponent( sessionId ) }/provider`, {
				method: 'POST',
				body: JSON.stringify( {
					provider,
					model,
					thinking: serverCapabilities.sessionProviderThinking ? thinking : undefined,
				} ),
			} );
			if ( thinking !== undefined && ! serverCapabilities.sessionProviderThinking ) {
				await setSessionThinking( sessionId, model, thinking );
			}
		},
		setSessionThinking,
		get steerAgentRun() {
			return agentSteering
				? (
						runId: string,
						id: string,
						payload: import('@studio/agent/protocol/chat-images').StudioAiSessionInputPayload
				  ) =>
						api< boolean >( `/runs/${ encodeURIComponent( runId ) }/steer`, {
							method: 'POST',
							body: JSON.stringify( { id, payload } ),
						} )
				: undefined;
		},
		async interruptAgentRun( runId ) {
			await api( `/runs/${ encodeURIComponent( runId ) }/interrupt`, { method: 'POST' } );
		},
		async answerAgentQuestion( runId, answers ) {
			await api( `/runs/${ encodeURIComponent( runId ) }/answer`, {
				method: 'POST',
				body: JSON.stringify( { answers } ),
			} );
		},
		onAgentEvent( listener ) {
			agentListeners.add( listener );
			return () => agentListeners.delete( listener );
		},
		onConnectionRestored( listener ) {
			connectionRestoredListeners.add( listener );
			return () => connectionRestoredListeners.delete( listener );
		},

		// Preferences come from the machine's own Studio config, the same files
		// the desktop reads, so both front ends show one set of values.
		async getUserPreferences(): Promise< UserPreferences > {
			const preferences = await api< ServerUserPreferences >( '/user-preferences' );
			return {
				...preferences,
				// This target is already running inside the CLI, not managing it.
				studioCliInstalled: false,
				studioCliExternallyManaged: false,
			};
		},
		async setUserPreferences( partial, source ) {
			// JSON drops `undefined` keys, so a clear has to travel as null.
			const patch = {
				...Object.fromEntries(
					Object.entries( partial ).map( ( [ key, value ] ) => [ key, value ?? null ] )
				),
				surface: source?.surface,
			};
			await api( '/user-preferences', { method: 'PATCH', body: JSON.stringify( patch ) } );
		},
		// Detected on the machine the server runs on (the desktop's installed-app
		// detection, server-side) so the preferences picker offers only what's there.
		async getInstalledApps(): Promise< InstalledApps > {
			return api< InstalledApps >( '/installed-apps' );
		},

		async getAgentApps(): Promise< AgentApp[] > {
			return api< AgentApp[] >( '/agent-apps' );
		},
		async connectAgentApp( id ): Promise< void > {
			await api< void >( `/agent-apps/${ id }/connect`, { method: 'POST' } );
		},

		async getAppGlobals(): Promise< AppGlobals > {
			return { platform: 'browser', isWindowsStore: false };
		},

		async getAgentInstructions(): Promise< string > {
			const { content } = await api< { content: string } >( '/agent-instructions' );
			return content;
		},
		async getAgentInstructionsEnabled() {
			const { enabled } = await api< { enabled: boolean } >( '/agent-instructions/enabled' );
			return enabled;
		},
		async setAgentInstructionsEnabled( enabled ) {
			await api( '/agent-instructions/enabled', {
				method: 'PUT',
				body: JSON.stringify( { enabled } ),
			} );
		},
		async saveAgentInstructions(
			content: string,
			options: { editSession?: { previousContent: string } } = {}
		): Promise< void > {
			await api< void >( '/agent-instructions', {
				method: 'POST',
				body: JSON.stringify( { content, editSession: options.editSession } ),
			} );
		},

		async getAiSettings(): Promise< AiSettings > {
			return api< AiSettings >( '/ai-settings' );
		},
		async connectProvider( provider, method, input ): Promise< AiSettings > {
			return api< AiSettings >( `/ai-settings/providers/${ provider }`, {
				method: 'PUT',
				body: JSON.stringify( { method, input } ),
			} );
		},
		async disconnectProvider( provider ): Promise< AiSettings > {
			return api< AiSettings >( `/ai-settings/providers/${ provider }`, { method: 'DELETE' } );
		},
		async listProviderModels( provider ) {
			return api< CatalogModel[] >( `/ai-settings/providers/${ provider }/models` );
		},
		async selectProviderModels( provider, models ): Promise< AiSettings > {
			return api< AiSettings >( `/ai-settings/providers/${ provider }/models`, {
				method: 'PUT',
				body: JSON.stringify( { models } ),
			} );
		},
		async cancelProviderConnect( provider, attemptId ) {
			if ( ! capabilities.providerConnectCancellation ) return;
			await api( `/ai-settings/providers/${ provider }/cancel`, {
				method: 'POST',
				body: JSON.stringify( { attemptId } ),
			} );
		},
		async startProviderConnect( provider, method ) {
			return api( `/ai-settings/providers/${ provider }/start`, {
				method: 'POST',
				body: JSON.stringify( { method } ),
			} );
		},
		async setAiProvider( provider ): Promise< AiSettings > {
			return api< AiSettings >( '/ai-settings/provider', {
				method: 'PUT',
				body: JSON.stringify( { provider } ),
			} );
		},
		async setImageProvider( provider ): Promise< AiSettings > {
			return api< AiSettings >( '/ai-settings/image-provider', {
				method: 'PUT',
				body: JSON.stringify( { provider } ),
			} );
		},

		// The server runs on the user's machine, so it opens paths in OS apps on
		// the browser's behalf (the editor/terminal choice comes from prefs above).
		async openSiteFolder( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/open-folder`, { method: 'POST' } );
		},
		async openSiteEmailFolder( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/open-email-folder`, { method: 'POST' } );
		},
		async getSiteEmails( siteId ) {
			return api( `/sites/${ encodeURIComponent( siteId ) }/emails` );
		},
		async getSiteEmail( siteId, emailId ) {
			return api(
				`/sites/${ encodeURIComponent( siteId ) }/emails/${ encodeURIComponent( emailId ) }`
			);
		},
		// The server resolves the preference; a 400 means none is configured and
		// callers route the user to Settings, matching the desktop contract.
		async openSiteInEditor( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/open-in-editor`, { method: 'POST' } );
		},
		async openSiteAgentFile( siteId, kind, id, target ) {
			await api(
				`/sites/${ encodeURIComponent( siteId ) }/agent-files/${ kind }/${ encodeURIComponent(
					id
				) }/open`,
				{ method: 'POST', body: JSON.stringify( { target } ) }
			);
		},
		async openSiteInTerminal( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/open-in-terminal`, { method: 'POST' } );
		},

		// Resolved server-side, so no host path crosses into the browser.
		async siteDebugLogExists( siteId ) {
			const { exists } = await api< { exists: boolean } >(
				`/sites/${ encodeURIComponent( siteId ) }/debug-log`
			);
			return exists;
		},
		async openSiteDebugLog( siteId ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/debug-log/open`, { method: 'POST' } );
		},

		async connectLiveSite( remoteSite ) {
			if ( ! canConnectLiveSites ) {
				return false;
			}
			const { connected } = await api< { connected: boolean } >( '/live-sites/connect', {
				method: 'POST',
				body: JSON.stringify( { remoteSite } ),
			} );
			return connected;
		},
		onLiveSiteConnecting( listener ) {
			liveSiteConnectingListeners.add( listener );
			return () => liveSiteConnectingListeners.delete( listener );
		},

		prefetchBlueprintPackages( blueprint ) {
			if ( ! canPrefetchBlueprintPackages ) {
				return;
			}
			void api< void >( '/blueprints/prefetch', {
				method: 'POST',
				body: JSON.stringify( { blueprint } ),
			} ).catch( () => undefined );
		},

		// The CLI has no equivalent of the desktop's log file — site server output
		// goes to `~/.studio/daemon/logs` and the rest to the terminal that ran
		// `studio ui` — so there is nothing to open here.
		async openStudioLogs() {
			throw new UnsupportedError( 'openStudioLogs' );
		},

		// The server attaches the origin and common props. Callers fire and forget, so a
		// failure here must not become an unhandled rejection.
		async trackEvent( eventName, props = {}, siteId ) {
			await api< void >( '/analytics/event', {
				keepalive: eventName === TRACKS_EVENTS.TOUR_ACTION && props.outcome === 'abandoned',
				method: 'POST',
				body: JSON.stringify( { eventName, props, siteId } ),
			} ).catch( () => undefined );
		},

		// External links work natively in the browser.
		async openExternalUrl( url ) {
			window.open( url, '_blank', 'noopener,noreferrer' );
		},
		async sendFeedback( feedback ) {
			return api< { feedbackId: number } >( '/feedback', {
				method: 'POST',
				body: JSON.stringify( feedback ),
			} );
		},
		async getWapuuScore() {
			return readWapuuScore( WAPUU_SCORE_STORAGE_KEY );
		},
		async saveWapuuScore( score ) {
			writeWapuuScore( WAPUU_SCORE_STORAGE_KEY, score );
		},
		async popupAppMenu() {},
		showsAppMenuButton: false,
		async openSiteUrl( siteId, relativeUrl = '', { autoLogin = true } = {} ) {
			await api( `/sites/${ encodeURIComponent( siteId ) }/open-in-browser`, {
				method: 'POST',
				body: JSON.stringify( { relativeUrl, autoLogin } ),
			} );
		},
		async getGlobalSkills() {
			return api< GlobalSkill[] >( '/global-skills' );
		},
		async setGlobalSkillEnabled( source, id, enabled ) {
			await api( `/global-skills/${ source }/${ encodeURIComponent( id ) }`, {
				method: 'PUT',
				body: JSON.stringify( { enabled } ),
			} );
		},
		async removeGlobalSkill( id ) {
			await api( `/global-skills/studio/${ encodeURIComponent( id ) }`, { method: 'DELETE' } );
		},
		async openGlobalSkill( source, id ) {
			await api( `/global-skills/${ source }/${ encodeURIComponent( id ) }/open`, {
				method: 'POST',
			} );
		},
		async createSkill( siteId, draft ) {
			const { id } = await api< { id: string } >( skillsPath( siteId ), {
				method: 'POST',
				body: JSON.stringify( draft ),
			} );
			return id;
		},
		async getSkill( siteId, id ) {
			return api< SkillDetails >( `${ skillsPath( siteId ) }/${ encodeURIComponent( id ) }` );
		},
		async updateSkill( siteId, id, draft ) {
			const saved = await api< { id: string } >(
				`${ skillsPath( siteId ) }/${ encodeURIComponent( id ) }${ siteId ? '' : '/content' }`,
				{ method: 'PUT', body: JSON.stringify( draft ) }
			);
			return saved.id;
		},
		async getSiteAgentFiles( siteId, kind ) {
			return api< SiteAgentFile[] >(
				`/sites/${ encodeURIComponent( siteId ) }/agent-files/${ kind }`
			);
		},
		async setSiteAgentFileEnabled( siteId, kind, id, enabled ) {
			await api(
				`/sites/${ encodeURIComponent( siteId ) }/agent-files/${ kind }/${ encodeURIComponent(
					id
				) }`,
				{ method: 'PUT', body: JSON.stringify( { enabled } ) }
			);
		},
		async removeSiteAgentFile( siteId, kind, id ) {
			await api(
				`/sites/${ encodeURIComponent( siteId ) }/agent-files/${ kind }/${ encodeURIComponent(
					id
				) }`,
				{ method: 'DELETE' }
			);
		},

		// Window chrome — no traffic lights in a browser tab.
		reservesTrafficLightSpace: false,
		async isFullscreen() {
			return false;
		},
		onFullscreenChange() {
			return () => {};
		},
		onSiteEvent( listener ) {
			siteEventListeners.add( listener );
			return () => siteEventListeners.delete( listener );
		},
		onSnapshotEvent( listener ) {
			snapshotEventListeners.add( listener );
			return () => snapshotEventListeners.delete( listener );
		},
		...menuShortcuts,
		async copyText( text ) {
			await navigator.clipboard.writeText( text );
		},
		async confirmDeleteAllPreviewSites() {
			return window.confirm(
				__(
					'All preview sites that exist for your WordPress.com account, along with all posts, pages, comments, and media, will be lost.'
				)
			);
		},
		onOpenFolder() {
			return () => {};
		},
		onAddSiteWithBlueprint() {
			return () => {};
		},
		onOpenSite() {
			// Spotlight opens the installed desktop app.
			return () => {};
		},
		onPullSite() {
			// `pull-site` links open the installed desktop app.
			return () => {};
		},
		onAiCreditsPurchased() {
			// A browser tab can't receive the wp-studio:// checkout return link.
			return () => {};
		},
		async getTourProgress() {
			return readTourProgress( await api< OnboardingHints >( '/onboarding-hints' ) );
		},
		updateTourProgress( patch ) {
			return api< void >( '/onboarding-hints', {
				method: 'PATCH',
				body: JSON.stringify( tourProgressPatch( patch ) ),
			} );
		},
		onShowWhatsNew() {
			return () => {};
		},
		onReplayTour() {
			// No application menu in a browser tab.
			return () => {};
		},
		async getAppUpdateStatus() {
			// This front end updates through the CLI's own notifier, not Electron's autoUpdater.
			return { state: 'idle', currentVersion: null };
		},
		async installAppUpdate() {
			// No-op.
		},
		async checkForAppUpdates() {
			throw new Error( 'App updates are only available in the desktop app.' );
		},
		onAppUpdateStatusChanged() {
			return () => {};
		},

		onAppUpdateNotAvailable() {
			return () => {};
		},
	};
}

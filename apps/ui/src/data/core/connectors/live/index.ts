import { searchMessagesInSessions } from '@studio/agent/protocol/sessions/message-search';
import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { fetchStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import {
	DEFAULT_BOT_STEP_MODE,
	INTERFACE_PREFERENCE_DEFAULTS,
} from '@studio/common/lib/user-settings/preferences';
import {
	connectLiveBackend,
	createSite,
	exportAccountData,
	forgetBrowserData,
	getSiteConversation,
	getSiteVisibility,
	keepSiteInSidebar,
	listSidebarSites,
	listConversationAgents,
	isSiteConversationAction,
	runConversationAction,
	sendSiteConversationMessage,
	listSiteConversations,
	onSignInChanged,
	readAgentInstructions,
	readAiSettings,
	readPreferences,
	readSignIn,
	readSkillInstructions,
	readSkills,
	readTourProgress,
	recordLiveTracksEvent,
	recordSignIn,
	removeSite,
	removeSkill,
	saveAgentInstructions,
	saveSkill,
	setAgentInstructionsEnabled,
	setSiteVisibility,
	setSkillEnabled,
	signOut,
	startSignIn,
	updatePreferences,
	updateTourProgress,
	warnBeforeLastTabCloses,
	type LiveBackend,
	type LiveSite,
	type WpCliAsset,
} from '@studio/live';
import { formatRemoteSite, getProviderSites, parseRemoteSite } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { download, menuShortcuts } from '../browser-tab';
import { UnsupportedError } from '../unsupported-error';
import { readWapuuScore, writeWapuuScore } from '../wapuu-score-storage';
import type { Connector, TourProgress, UserPreferences } from '../../types';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';

const WAPUU_SCORE_STORAGE_KEY = 'studio-live-wapuu-score';
// A chat another browser is running, as a run of this app that it can't stop or steer.
const ELSEWHERE = 'elsewhere:';
interface LiveConnectorOptions {
	// What the page serves besides its code: Studio's WP-CLI and its Blueprint runner.
	assets: { wpCli: WpCliAsset; blueprints: WpCliAsset };
}

const defaultPreferences = (): UserPreferences => ( {
	...INTERFACE_PREFERENCE_DEFAULTS,
	previewToolbar: [ ...INTERFACE_PREFERENCE_DEFAULTS.previewToolbar ],
	editor: null,
	browser: null,
	terminal: null,
	locale: undefined,
	analyticsEnabled: true,
	defaultSiteDirectory: '',
	studioCliInstalled: false,
	studioCliExternallyManaged: false,
	pinnedModels: [],
	sidebarSections: [],
	confirmChatArchive: true,
	botStepMode: DEFAULT_BOT_STEP_MODE,
	agentAutoMode: false,
} );

const none = () => () => {};

const track: Connector[ 'trackEvent' ] = ( event, props ) =>
	recordLiveTracksEvent( readSignIn()?.user, event, props );

/**
 * Studio Cloud's data source: everything runs in the browser. Sites are the WordPress.com
 * account's, chats and settings are kept by the page's own service, and the agent runs in a worker
 * shared by the app's tabs (`@studio/live`), working on a site over SSH.
 */
export function createLiveConnector( { assets }: LiveConnectorOptions ): Connector {
	const agentListeners = new Set< ( event: AgentRunEvent ) => void >();
	// The runs of this browser's agent, which ends with the app's last tab.
	const running = new Set< string >();
	const changeListeners = new Set< () => void >();
	const authListeners = new Set< () => void >();
	let backend: LiveBackend;
	let sites: Promise< LiveSite[] > | undefined;

	const token = () => {
		const signIn = readSignIn();
		if ( ! signIn ) {
			throw new Error( __( 'Log in to WordPress.com first.' ) );
		}
		return signIn.token;
	};
	const local = ( operation: string ) => async (): Promise< never > => {
		throw new UnsupportedError( operation );
	};
	const keepInSidebar = async ( id: number, keep: boolean ) => {
		if ( ! keep ) {
			void backend.closeSite( id );
		}
		await keepSiteInSidebar( id, keep );
	};
	const loadSites = () => {
		const loading = listSidebarSites( token() );
		sites = loading;
		loading.catch( () => {
			if ( sites === loading ) sites = undefined;
		} );
		return loading;
	};
	// A reload starts from the sites this browser kept, before it lists them again.
	const findSite = async ( siteId: string ) => {
		const { identifier } = parseRemoteSite( siteId );
		return ( await ( sites ?? loadSites() ) ).find( ( site ) => String( site.id ) === identifier );
	};
	return {
		async init() {
			backend = await connectLiveBackend( assets, ( event ) => {
				if ( event.type === 'agent' ) {
					const { type } = event.event.event;
					if ( type === 'run.started' ) {
						running.add( event.event.runId );
					} else if ( type === 'run.exited' || type === 'run.interrupted' ) {
						running.delete( event.event.runId );
					}
					agentListeners.forEach( ( listener ) => listener( event.event ) );
				} else if ( event.type === 'data-deleted' ) {
					// Every tab starts over: each holds some of the data, and could write it back.
					forgetBrowserData();
					window.location.assign( '/' );
				} else {
					changeListeners.forEach( ( listener ) => listener() );
				}
			} );
			await backend.setSignIn( readSignIn() );
			for ( const run of await backend.getActiveRuns() ) {
				running.add( run.runId );
			}
			warnBeforeLastTabCloses( () => running.size > 0 );
			recordSignIn( readSignIn() );
			void track( TRACKS_EVENTS.APP_LAUNCH );
			onSignInChanged( () => {
				recordSignIn( readSignIn() );
				void backend.setSignIn( readSignIn() );
				authListeners.forEach( ( listener ) => listener() );
			} );
		},

		capabilities: {
			localMachine: false,
			nativeFolderPicker: false,
			studioLogs: false,
			loopbackSignIn: false,
			globalSkills: true,
		},

		agenticRequiresAuth: true,
		async getAuthUser() {
			return readSignIn()?.user ?? null;
		},
		async authenticate( signup ) {
			startSignIn( signup );
		},
		async logout() {
			await backend.setSignIn( null );
			await signOut();
			window.location.assign( '/' );
		},
		onAuthStateChanged( listener ) {
			authListeners.add( listener );
			return () => authListeners.delete( listener );
		},
		async exportAccountData() {
			const date = new Date().toISOString().slice( 0, 10 );
			download( await exportAccountData(), `wordpress-studio-data-${ date }.json` );
		},
		deleteAccountData: () => backend.deleteAccountData(),
		// Signing in is the welcome here.
		getOnboardingCompleted: async () => true,
		setOnboardingCompleted: async () => {},
		getUsageNoticePending: async () => false,
		setUsageNoticeSeen: async () => {},

		getSites: async () => [],
		createSite: local( 'createSite' ),
		async createLiveSite( name, blueprint ) {
			const startedAt = Date.now();
			const site = await createSite( token(), name );
			if ( blueprint ) {
				await backend
					.applyBlueprint( { id: site.id, url: site.url }, name, blueprint )
					.catch( async ( error ) => {
						await removeSite( token(), site ).catch( () => undefined );
						throw error;
					} );
			}
			await keepInSidebar( site.id, true );
			void track( TRACKS_EVENTS.SITE_CREATE, {
				flow_type: blueprint ? 'blueprint' : 'new',
				time_ms: Date.now() - startedAt,
			} );
			return formatRemoteSite( 'wpcom', site.id );
		},
		async removeLiveSite( siteId ) {
			const site = await findSite( siteId );
			if ( site ) {
				await removeSite( token(), site );
				await keepInSidebar( site.id, false );
			}
		},
		async signInLivePreview( siteId ) {
			const site = await findSite( siteId );
			// Only a site with hosting features has the server access that signs the preview in.
			if ( ! site || site.preview?.expired || getProviderSites( 'wpcom' ).liveIssue?.( site ) ) {
				return null;
			}
			return backend.signInPreview( { id: site.id, url: site.url }, location.origin );
		},
		async connectLiveSite( remoteSite ) {
			const site = await findSite( remoteSite );
			if ( ! site || site.preview?.expired || getProviderSites( 'wpcom' ).liveIssue?.( site ) ) {
				return false;
			}
			return backend.connectSite( { id: site.id, url: site.url } );
		},
		deleteSite: local( 'deleteSite' ),
		copySite: local( 'copySite' ),
		startSite: async () => {},
		stopSite: async () => {},
		updateSite: local( 'updateSite' ),
		updateSitesSortOrder: async () => {},
		setSiteFrontendAdminBar: async () => {},
		getCheckpoints: async () => [],
		getServerCheckpoints: async () => [],
		restoreServerCheckpoint: local( 'restoreServerCheckpoint' ),
		createCheckpoint: local( 'createCheckpoint' ),
		restoreCheckpoint: local( 'restoreCheckpoint' ),
		deleteCheckpoint: local( 'deleteCheckpoint' ),
		deleteAllCheckpoints: local( 'deleteAllCheckpoints' ),
		getCheckpointStorage: async () => 0,
		setSiteCheckpointsEnabled: async () => {},
		getSiteThumbnail: async () => null,
		captureSitePreview: async () => null,
		getSiteDesign: async () => null,
		getSiteAgents: async () => [],
		getSiteAbilities: async () => [],
		fixSiteDesignDrift: async () => null,
		exportFullSite: local( 'exportFullSite' ),
		exportDatabase: local( 'exportDatabase' ),
		generateProposedSitePath: async ( name ) => ( {
			path: name,
			isEmpty: true,
			isWordPress: false,
		} ),
		generateProposedSiteName: async () => __( 'My WordPress Website' ),
		generateNumberedSiteName: async ( name ) => name,
		selectSiteFolder: async () => null,
		findSamePath: async ( paths, path ) => paths.indexOf( path ),
		getWordPressVersions: async () => [],
		getWpVersion: async () => '-',
		getFilePath: async () => '',
		async readLocalMediaFile( path ) {
			const image = await backend.readImage( path );
			if ( ! image ) {
				throw new Error( `No image at ${ path }` );
			}
			return {
				name: path.split( '/' ).pop() ?? path,
				mimeType: image.mimeType,
				data: image.bytes.slice().buffer,
			};
		},
		readBlueprint: local( 'readBlueprint' ),
		importSiteFromBackup: local( 'importSiteFromBackup' ),

		getSnapshots: async () => [],
		getSnapshotUsage: async () => null,
		async getStudioAssistantQuota() {
			const signIn = readSignIn();
			return signIn ? fetchStudioAssistantQuota( signIn.token ) : null;
		},
		getStudioAssistantTopUpPricing: async () => null,
		deleteAllSnapshots: local( 'deleteAllSnapshots' ),
		confirmDeleteAllPreviewSites: async () => false,
		publishPreviewSite: local( 'publishPreviewSite' ),
		deleteSnapshot: local( 'deleteSnapshot' ),
		renameSnapshot: local( 'renameSnapshot' ),
		getSitePublishStatus: async () => ( { localChanged: null } ),
		getPreviewStatus: async () => ( {
			localSiteId: null,
			localChanged: null,
			previewChanged: null,
		} ),
		activateRemoteSite: local( 'activateRemoteSite' ),
		listSiteConversations: async ( _provider, id, agentId ) =>
			listSiteConversations( { token: token(), blogId: Number( id ) }, agentId ),
		sendSiteConversationMessage: async ( _provider, id, agentId, conversationId, message ) =>
			sendSiteConversationMessage(
				{ token: token(), blogId: Number( id ) },
				agentId,
				conversationId,
				message
			),
		listConversationAgents: async ( _provider, id ) =>
			listConversationAgents( { token: token(), blogId: Number( id ) } ),
		getSiteConversation: async ( _provider, id, agentId, conversationId ) =>
			getSiteConversation( { token: token(), blogId: Number( id ) }, agentId, conversationId ),
		getSiteVisibility: ( _provider, id ) => getSiteVisibility( token(), Number( id ) ),
		setSiteVisibility: ( _provider, id, value ) =>
			setSiteVisibility( token(), Number( id ), value ),
		getRemoteSites: async () => [],
		async listAccountSites( provider ) {
			if ( provider !== 'wpcom' || ! readSignIn() ) {
				return [];
			}
			return loadSites();
		},
		connectRemoteSite: local( 'connectRemoteSite' ),
		addRemoteSite: ( _provider, site ) => keepInSidebar( Number( site.id ), true ),
		removeRemoteSite: ( _provider, id ) => keepInSidebar( Number( id ), false ),
		resolveRemoteSite: local( 'resolveRemoteSite' ),
		runSitesAction: async ( provider, action, input = {} ) =>
			provider === 'wpcom' && isSiteConversationAction( action )
				? runConversationAction( { token: token(), blogId: Number( input.site ) }, action, input )
				: local( 'runSitesAction' )(),
		disconnectRemoteSite: local( 'disconnectRemoteSite' ),
		getSiteCreationVisibility: async () => null,
		createRemoteSite: local( 'createRemoteSite' ),
		pushSite: local( 'pushSite' ),
		pullSite: local( 'pullSite' ),
		onSyncActivity: none,
		cancelSync: async () => {},
		getRemoteBackupId: async () => null,
		listRemoteBackupFiles: async () => ( {} ),
		listLocalFileTree: async () => [],
		getDirectorySize: async () => 0,
		getFileSize: async () => 0,
		getIsMultisite: async () => undefined,
		getPublishCheckoutUrl: () => undefined,
		onSyncConnectSite: none,

		getSessions: () => backend.getSessions(),
		getSession: ( sessionId ) => backend.getSession( sessionId ),
		searchMessages: async ( query, sessionIds, signal ) =>
			searchMessagesInSessions(
				query,
				( await backend.getSessions() ).filter( ( { id } ) => sessionIds.includes( id ) ),
				async ( { id } ) => ( await backend.getSession( id ) ).entries,
				signal
			),
		updateSessionMetadata: ( sessionId, patch ) =>
			backend.updateSessionMetadata( sessionId, patch ),
		createSession: ( _siteId, remoteSite ) => backend.createSession( remoteSite ),
		undoGalleryEdit: ( sessionId, id ) => backend.undoGalleryEdit( sessionId, id ),
		continueSession: ( sessionId, prompt, options ) =>
			backend.continueSession( sessionId, prompt, options ),
		async getActiveAgentRuns() {
			const [ runs, elsewhere ] = await Promise.all( [
				backend.getActiveRuns(),
				backend.getChatsRunningElsewhere(),
			] );
			return [
				...runs,
				...elsewhere.map( ( sessionId ) => ( {
					runId: `${ ELSEWHERE }${ sessionId }`,
					sessionId,
					startedAt: Date.now(),
					phase: 'running' as const,
				} ) ),
			];
		},
		setSessionModel: ( sessionId, model ) => backend.setSessionModel( sessionId, model ),
		setSessionSiteAgent: ( sessionId, selection ) =>
			backend.setSessionSiteAgent( sessionId, selection ),
		setSessionSiteAgentModel: ( sessionId, model ) =>
			backend.setSessionSiteAgentModel( sessionId, model ),
		setSessionProvider: ( sessionId, provider, model, thinking ) =>
			backend.setSessionProvider( sessionId, provider, model, thinking ),
		setSessionThinking: ( sessionId, model, thinking ) =>
			backend.setSessionThinking( sessionId, model, thinking ),
		steerAgentRun: async ( runId, id, payload ) =>
			! runId.startsWith( ELSEWHERE ) && backend.steerRun( runId, id, payload ),
		async interruptAgentRun( runId ) {
			if ( runId.startsWith( ELSEWHERE ) ) {
				throw new Error( __( 'This chat is running in another browser. Stop it there.' ) );
			}
			await backend.interruptRun( runId );
		},
		answerAgentQuestion: ( runId, answers, questionRequestId ) =>
			backend.answerQuestion( runId, answers, questionRequestId ),
		onAgentEvent( listener ) {
			agentListeners.add( listener );
			return () => agentListeners.delete( listener );
		},
		// A chat that changed in another browser is something this one missed.
		onConnectionRestored( listener ) {
			changeListeners.add( listener );
			return () => changeListeners.delete( listener );
		},

		getUserPreferences: () => readPreferences( defaultPreferences() ),
		async setUserPreferences( change, source ) {
			// Turning usage statistics off is recorded before it applies, and turning them on after.
			const telemetry = () =>
				track( TRACKS_EVENTS.SETTING_TELEMETRY_CHANGE, {
					status: change.analyticsEnabled ? 'on' : 'off',
					surface: source?.surface,
				} );
			if ( change.analyticsEnabled === false ) await telemetry();
			await updatePreferences( defaultPreferences(), change );
			if ( change.analyticsEnabled === true ) await telemetry();
		},
		selectDefaultSiteDirectory: async () => null,
		isCertificateTrusted: async () => true,
		trustCertificate: async () => {},

		getAgentInstructions: async () => ( await readAgentInstructions() ).content,
		getAgentInstructionsEnabled: async () => ( await readAgentInstructions() ).enabled,
		setAgentInstructionsEnabled,
		saveAgentInstructions,

		getAboutYou: async () => null,
		saveAboutYou: local( 'saveAboutYou' ),

		getAiSettings: async () => readAiSettings(),
		connectProvider: local( 'connectProvider' ),
		startProviderConnect: local( 'startProviderConnect' ),
		disconnectProvider: local( 'disconnectProvider' ),
		listProviderModels: async () => [],
		selectProviderModels: local( 'selectProviderModels' ),
		setAiProvider: async () => readAiSettings(),
		setImageProvider: async () => readAiSettings(),

		getInstalledApps: async () =>
			( {} ) as Awaited< ReturnType< Connector[ 'getInstalledApps' ] > >,
		getAgentApps: async () => [],
		connectAgentApp: local( 'connectAgentApp' ),
		getAppGlobals: async () => ( { platform: 'browser', isWindowsStore: false } ),
		openSiteFolder: local( 'openSiteFolder' ),
		openSiteInEditor: local( 'openSiteInEditor' ),
		openSiteInTerminal: local( 'openSiteInTerminal' ),
		openSiteEmailFolder: local( 'openSiteEmailFolder' ),
		getSiteEmails: async () => [],
		getSiteEmail: async () => null,
		siteDebugLogExists: async () => false,
		openSiteDebugLog: local( 'openSiteDebugLog' ),
		openStudioLogs: local( 'openStudioLogs' ),
		trackEvent: track,
		async openExternalUrl( url ) {
			window.open( url, '_blank', 'noopener,noreferrer' );
		},
		getWapuuScore: async () => readWapuuScore( WAPUU_SCORE_STORAGE_KEY ),
		async saveWapuuScore( score ) {
			writeWapuuScore( WAPUU_SCORE_STORAGE_KEY, score );
		},
		popupAppMenu: async () => {},

		async getGlobalSkills() {
			return ( await readSkills() ).map( ( { name, description, enabled } ) => ( {
				id: name,
				displayName: name,
				description,
				enabled,
				source: 'studio' as const,
				directory: name,
			} ) );
		},
		setGlobalSkillEnabled: ( _source, id, enabled ) => setSkillEnabled( id, enabled ),
		removeGlobalSkill: removeSkill,
		openGlobalSkill: local( 'openGlobalSkill' ),
		createSkill: ( _siteId, draft ) => saveSkill( null, draft ),
		async getSkill( _siteId, id ) {
			const skill = ( await readSkills() ).find( ( { name } ) => name === id );
			return {
				id,
				displayName: id,
				description: skill?.description ?? '',
				instructions: ( await readSkillInstructions( id ) ) ?? '',
				files: [ 'SKILL.md' ],
			};
		},
		updateSkill: ( _siteId, id, draft ) => saveSkill( id, draft ),
		getOrganizationBots: async () => [],
		saveOrganizationBot: async () => [],
		deleteOrganizationBot: async () => [],
		requestKnowledge: async () => {
			throw new Error( __( 'Knowledge pages are only available on this computer.' ) );
		},
		getOrganizationAutomations: async () => [],
		changeOrganizationAutomation: async () => [],
		moveOrganizationBot: async () => [],
		getSiteAgentFiles: async () => [],
		setSiteAgentFileEnabled: local( 'setSiteAgentFileEnabled' ),
		removeSiteAgentFile: local( 'removeSiteAgentFile' ),
		openSiteAgentFile: local( 'openSiteAgentFile' ),

		showsAppMenuButton: false,
		async copyText( text ) {
			await navigator.clipboard.writeText( text );
		},
		async openSiteUrl( siteId, relativeUrl = '' ) {
			const site = await findSite( siteId );
			if ( site ) {
				window.open( new URL( relativeUrl, site.url ), '_blank', 'noopener,noreferrer' );
			}
		},
		reservesTrafficLightSpace: false,
		isFullscreen: async () => false,
		onFullscreenChange: none,
		onSiteEvent: none,
		onSnapshotEvent: none,
		...menuShortcuts,
		onOpenFolder: none,
		onOpenSite: none,
		onPullSite: none,
		onAddSiteWithBlueprint: none,
		onAiCreditsPurchased: none,
		// No tour here, and what's new in the Desktop app isn't news in this one.
		getTourProgress: async () => ( {
			step: 'ineligible',
			whatsNewSeenVersion: WHATS_NEW_VERSION,
			...( await readTourProgress< TourProgress >() ),
		} ),
		updateTourProgress: ( patch ) => updateTourProgress< TourProgress >( patch ),
		onShowWhatsNew: none,
		onReplayTour: none,
		getAppUpdateStatus: async () => ( { state: 'idle', currentVersion: null } ),
		checkForAppUpdates: async () => {},
		installAppUpdate: async () => {},
		onAppUpdateStatusChanged: none,
		onAppUpdateNotAvailable: none,
	};
}

// A visitor can use the workspace before signing in. Keep settings in memory and
// leave the account service and agent worker disconnected.
export function createGuestConnector( live: Connector ): Connector {
	const preferences = defaultPreferences();
	const tour: TourProgress = { step: 'ineligible', whatsNewSeenVersion: WHATS_NEW_VERSION };
	let instructions = '';
	let enabled = true;
	const signIn = async (): Promise< never > => {
		startSignIn();
		throw new Error( __( 'Log in to WordPress.com first.' ) );
	};
	return {
		...live,
		init: undefined,
		capabilities: { ...live.capabilities, guest: true, globalSkills: false },
		getAuthUser: async () => null,
		exportAccountData: undefined,
		deleteAccountData: undefined,
		trackEvent: async () => {},
		getStudioAssistantQuota: async () => null,
		getAiSettings: async () => readAiSettings( null ),
		listAccountSites: async () => [],
		getSessions: async () => [],
		searchMessages: async () => [],
		getActiveAgentRuns: async () => [],
		createLiveSite: signIn,
		getUserPreferences: async () => ( { ...preferences } ),
		setUserPreferences: async ( change ) => {
			Object.assign( preferences, change );
		},
		getAgentInstructions: async () => instructions,
		saveAgentInstructions: async ( content ) => {
			instructions = content;
		},
		getAgentInstructionsEnabled: async () => enabled,
		setAgentInstructionsEnabled: async ( value ) => {
			enabled = value;
		},
		getGlobalSkills: async () => [],
		getTourProgress: async () => ( { ...tour } ),
		updateTourProgress: async ( patch ) => {
			Object.assign( tour, patch );
		},
	};
}

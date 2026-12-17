import { searchMessagesInSessions } from '@studio/agent/protocol/sessions/message-search';
import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { fetchStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import { applyPinnedModelChange } from '@studio/common/lib/user-settings/pinned-models';
import {
	getDefaultSidebarChatSort,
	INTERFACE_PREFERENCE_DEFAULTS,
} from '@studio/common/lib/user-settings/preferences';
import {
	applySidebarChatOrder,
	applySidebarSectionChange,
	applyWorkspaceSiteOrder,
	withSidebarSectionSorts,
} from '@studio/common/lib/user-settings/sidebar-sections';
import { SKILL_NAME_PATTERN } from '@studio/common/lib/skill-draft';
import {
	AGENT_INSTRUCTIONS,
	AGENT_INSTRUCTIONS_ENABLED,
	connectLiveBackend,
	warnBeforeLastTabCloses,
	activatePreviewTheme,
	applyStarter,
	createSite,
	DEFAULT_STARTER,
	isMcpSite,
	listSites,
	onSignInChanged,
	PREFERENCES,
	readSetting,
	readSettings,
	readSignIn,
	removeSite,
	signOut,
	SKILLS,
	startSignIn,
	writeSettings,
	type LiveBackend,
	type LiveSite,
	type StoredSkill,
	type WpCliAsset,
} from '@studio/live';
import {
	formatRemoteSite,
	getProvider,
	getProviderSites,
	parseRemoteSite,
	PROVIDER_IDS,
} from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { menuShortcuts } from '../browser-tab';
import { UnsupportedError } from '../unsupported-error';
import { readWapuuScore, writeWapuuScore } from '../wapuu-score-storage';
import type { Connector, TourProgress, UserPreferences } from '../../types';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { AiSettings } from '@studio/common/lib/ai-settings';

const WAPUU_SCORE_STORAGE_KEY = 'studio-live-wapuu-score';
const TOUR = 'tour';
// A chat another browser is running, as a run of this app that it can't stop or steer.
const ELSEWHERE = 'elsewhere:';
const REMOVED_SITES = 'studio-live:removed-sites';
// The ids of the account's sites the user keeps in the sidebar, a setting all their browsers share.
const SIDEBAR_SITES = 'sidebar-sites';

function removedSites(): number[] {
	try {
		return JSON.parse( localStorage.getItem( REMOVED_SITES ) ?? '[]' );
	} catch {
		return [];
	}
}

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
	analyticsEnabled: false,
	defaultSiteDirectory: '',
	studioCliInstalled: false,
	studioCliExternallyManaged: false,
	pinnedModels: [],
	sidebarSections: [],
	sidebarLiveSections: [],
	confirmChatArchive: true,
	agentAutoMode: false,
} );

const none = () => () => {};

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
	const sidebarSites = async ( fresh = false ) =>
		( ( await readSettings( { fresh } ) )[ SIDEBAR_SITES ] as number[] | undefined ) ?? [];
	const keepInSidebar = async ( id: number, keep: boolean ) => {
		if ( ! keep ) {
			void backend.closeSite( id );
		}
		const kept = ( await sidebarSites() ).filter( ( site ) => site !== id );
		await writeSettings( { [ SIDEBAR_SITES ]: keep ? [ ...kept, id ] : kept } );
	};
	const loadSites = () => {
		const loading = ( async () => {
			// WordPress.com lists a removed site for a while after it is discarded.
			const removed = removedSites();
			const [ listed, kept ] = await Promise.all( [ listSites( token() ), sidebarSites( true ) ] );
			localStorage.setItem(
				REMOVED_SITES,
				JSON.stringify( removed.filter( ( id ) => listed.some( ( site ) => site.id === id ) ) )
			);
			return listed
				.filter( ( site ) => ! removed.includes( site.id ) )
				.map( ( site ) => ( { ...site, inSidebar: kept.includes( site.id ) } ) );
		} )();
		sites = loading;
		loading.catch( () => {
			if ( sites === loading ) sites = undefined;
		} );
		return loading;
	};
	// WordPress.com lists a discarded site for a while yet.
	const discard = async ( site: LiveSite ) => {
		await removeSite( token(), site );
		localStorage.setItem( REMOVED_SITES, JSON.stringify( [ ...removedSites(), site.id ] ) );
	};
	// A reload starts from the sites this browser kept, before it lists them again.
	const findSite = async ( siteId: string ) => {
		const { identifier } = parseRemoteSite( siteId );
		return ( await ( sites ?? loadSites() ) ).find( ( site ) => String( site.id ) === identifier );
	};
	const readPreferences = async (): Promise< UserPreferences > => ( {
		...defaultPreferences(),
		...( await readSetting< Partial< UserPreferences > >( PREFERENCES ) ),
	} );
	const readSkills = async () => ( await readSetting< StoredSkill[] >( SKILLS ) ) ?? [];
	const aiSettings = (): AiSettings => {
		const signIn = readSignIn();
		return {
			provider: 'wpcom',
			imageProviders: signIn ? [ 'wpcom' ] : [],
			imageProvider: null,
			accounts: Object.fromEntries(
				PROVIDER_IDS.map( ( id ) => [
					id,
					id === 'wpcom' && signIn
						? { connected: true, ...getProvider( 'wpcom' ).account!.describe( signIn ) }
						: { connected: false },
				] )
			) as AiSettings[ 'accounts' ],
		};
	};
	const saveSkill = async (
		id: string | null,
		draft: Parameters< Connector[ 'createSkill' ] >[ 1 ]
	) => {
		const name = draft.name
			.trim()
			.toLowerCase()
			.replace( /[^a-z0-9]+/g, '-' )
			.replace( /^-|-$/g, '' );
		if ( ! SKILL_NAME_PATTERN.test( name ) ) {
			throw new Error( __( 'Give the skill a name.' ) );
		}
		const skills = await readSkills();
		if ( name !== id && skills.some( ( skill ) => skill.name === name ) ) {
			throw new Error( __( 'A skill with this name already exists.' ) );
		}
		const previous = skills.find( ( skill ) => skill.name === id );
		await writeSettings( {
			[ SKILLS ]: [
				...skills.filter( ( skill ) => skill.name !== id ),
				{ name, description: draft.description, enabled: previous?.enabled ?? true },
			],
			[ `skill:${ name }` ]: draft.instructions,
			...( id && id !== name ? { [ `skill:${ id }` ]: null } : {} ),
		} );
		return name;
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
				} else {
					changeListeners.forEach( ( listener ) => listener() );
				}
			} );
			await backend.setSignIn( readSignIn() );
			for ( const run of await backend.getActiveRuns() ) {
				running.add( run.runId );
			}
			warnBeforeLastTabCloses( () => running.size > 0 );
			onSignInChanged( () => {
				void backend.setSignIn( readSignIn() );
				authListeners.forEach( ( listener ) => listener() );
			} );
		},

		capabilities: {
			localSites: false,
			localMachine: false,
			nativeFolderPicker: false,
			annotatePreview: false,
			studioLogs: false,
			loopbackSignIn: false,
			globalSkills: true,
			skillEditing: true,
			remoteChats: true,
			sessionConfirmations: true,
			messageReplies: true,
			sidebarSectionSort: true,
			sidebarSiteOrder: true,
		},

		agenticRequiresAuth: true,
		async getAuthUser() {
			return readSignIn()?.user ?? null;
		},
		async authenticate() {
			startSignIn();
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
		// Signing in is the welcome here.
		getOnboardingCompleted: async () => true,
		setOnboardingCompleted: async () => {},
		getUsageNoticePending: async () => false,
		setUsageNoticeSeen: async () => {},

		getSites: async () => [],
		createSite: local( 'createSite' ),
		async createLiveSite( name, blueprint, theme ) {
			// A site with no Blueprint starts as the starter: the agent changes it through the site's
			// own MCP server, with no SSH.
			if ( ! blueprint ) {
				const site = await createSite( token(), name, { temporarySsh: false } );
				// A starter that fails keeps its site, to look at what went wrong.
				await keepInSidebar( site.id, true );
				await applyStarter( token(), site, name ).catch( ( error ) => {
					throw new Error(
						`${ site.url }: ${ error instanceof Error ? error.message : String( error ) }`
					);
				} );
				theme?.onActivate();
				await activatePreviewTheme(
					token(),
					site.id,
					theme?.slug ?? DEFAULT_STARTER.theme,
					site.originId
				);
				return formatRemoteSite( 'wpcom', site.id );
			}
			const site = await createSite( token(), name );
			if ( blueprint ) {
				await backend
					.applyBlueprint( { id: site.id, url: site.url }, name, blueprint )
					.catch( async ( error ) => {
						await discard( site ).catch( () => undefined );
						throw error;
					} );
			}
			await keepInSidebar( site.id, true );
			if ( theme ) {
				theme.onActivate();
				await activatePreviewTheme( token(), site.id, theme.slug, site.originId );
			}
			return formatRemoteSite( 'wpcom', site.id );
		},
		async removeLiveSite( siteId ) {
			const site = await findSite( siteId );
			if ( site ) {
				await discard( site );
				await keepInSidebar( site.id, false );
			}
		},
		async signInLivePreview( siteId ) {
			const site = await findSite( siteId );
			// Only a site with hosting features has the server access that signs the preview in, but
			// a starter site, which signs it in through its own snippet.
			if (
				! site ||
				site.preview?.expired ||
				( ! ( await isMcpSite( site.id ) ) && getProviderSites( 'wpcom' ).liveIssue?.( site ) )
			) {
				return null;
			}
			return backend.signInPreview( { id: site.id, url: site.url }, location.origin );
		},
		async connectLiveSite( remoteSite ) {
			const site = await findSite( remoteSite );
			if (
				! site ||
				site.preview?.expired ||
				( ! ( await isMcpSite( site.id ) ) && getProviderSites( 'wpcom' ).liveIssue?.( site ) )
			) {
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
		createCheckpoint: local( 'createCheckpoint' ),
		restoreCheckpoint: local( 'restoreCheckpoint' ),
		deleteCheckpoint: local( 'deleteCheckpoint' ),
		deleteAllCheckpoints: local( 'deleteAllCheckpoints' ),
		getCheckpointStorage: async () => 0,
		getSiteThumbnail: async () => null,
		captureAnnotationRegion: local( 'captureAnnotationRegion' ),
		captureSitePreview: async () => null,
		getSiteDesign: async () => null,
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
		comparePaths: async ( a, b ) => a === b,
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
		getSiteVisibility: async () => null,
		setSiteVisibility: local( 'setSiteVisibility' ),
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
		runSitesAction: local( 'runSitesAction' ),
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
		answerAgentQuestion: ( runId, answers ) => backend.answerQuestion( runId, answers ),
		onAgentEvent( listener ) {
			agentListeners.add( listener );
			return () => agentListeners.delete( listener );
		},
		// A chat that changed in another browser is something this one missed.
		onConnectionRestored( listener ) {
			changeListeners.add( listener );
			return () => changeListeners.delete( listener );
		},

		async getUserPreferences() {
			const preferences = await readPreferences();
			return {
				...preferences,
				sidebarSections: withSidebarSectionSorts(
					preferences.sidebarSections ?? [],
					preferences.sidebarSiteSort ?? 'manual',
					preferences.sidebarChatSort ??
						getDefaultSidebarChatSort( preferences.sidebarChatOrder ?? {} )
				),
			};
		},
		async setUserPreferences( {
			sidebarSectionChange,
			sidebarLiveSectionChange,
			sidebarPinToAdd,
			pinnedModelChange,
			pinnedEffortChange,
			...partial
		} ) {
			const current = await readPreferences();
			const next: UserPreferences = { ...current, ...( partial as Partial< UserPreferences > ) };
			for ( const [ key, value ] of Object.entries( partial ) ) {
				if ( value === null || value === undefined ) {
					Object.assign( next, { [ key ]: defaultPreferences()[ key as keyof UserPreferences ] } );
				}
			}
			if ( pinnedModelChange ) {
				next.pinnedModels = applyPinnedModelChange( next.pinnedModels ?? [], pinnedModelChange );
			}
			if ( pinnedEffortChange ) {
				const { [ pinnedEffortChange.key ]: _removed, ...efforts } = next.pinnedModelEfforts ?? {};
				next.pinnedModelEfforts = pinnedEffortChange.level
					? { ...efforts, [ pinnedEffortChange.key ]: pinnedEffortChange.level }
					: efforts;
			}
			if ( sidebarPinToAdd ) {
				next.sidebarPins = [ ...new Set( [ ...( next.sidebarPins ?? [] ), sidebarPinToAdd ] ) ];
			}
			const pins = next.sidebarPins ?? [];
			if ( sidebarLiveSectionChange ) {
				const result = applySidebarSectionChange(
					next.sidebarLiveSections ?? [],
					pins,
					sidebarLiveSectionChange
				);
				next.sidebarLiveSections = result.sidebarSections;
				next.sidebarPins = result.sidebarPins;
			}
			const sections = next.sidebarSections ?? [];
			if ( sidebarSectionChange?.type === 'reorderChats' ) {
				Object.assign(
					next,
					applySidebarChatOrder( sections, pins, next.sidebarChatOrder ?? {}, sidebarSectionChange )
				);
			} else if ( sidebarSectionChange?.type === 'reorderSite' ) {
				if ( sidebarSectionChange.workspaceOrder ) {
					Object.assign(
						next,
						applyWorkspaceSiteOrder(
							sections,
							pins,
							next.sidebarSiteOrder,
							sidebarSectionChange,
							true
						)
					);
				}
			} else if ( sidebarSectionChange ) {
				Object.assign( next, applySidebarSectionChange( sections, pins, sidebarSectionChange ) );
			}
			await writeSettings( { [ PREFERENCES ]: next } );
		},
		selectDefaultSiteDirectory: async () => null,
		isCertificateTrusted: async () => true,
		trustCertificate: async () => {},

		getAgentInstructions: async () => ( await readSetting< string >( AGENT_INSTRUCTIONS ) ) ?? '',
		getAgentInstructionsEnabled: async () =>
			( await readSetting< boolean >( AGENT_INSTRUCTIONS_ENABLED ) ) !== false,
		setAgentInstructionsEnabled: ( enabled ) =>
			writeSettings( { [ AGENT_INSTRUCTIONS_ENABLED ]: enabled } ),
		saveAgentInstructions: ( content ) => writeSettings( { [ AGENT_INSTRUCTIONS ]: content } ),

		// Chats run on the account's WordPress.com credits; other providers' keys have no place to
		// be kept here.
		getAiSettings: async () => aiSettings(),
		connectProvider: local( 'connectProvider' ),
		startProviderConnect: local( 'startProviderConnect' ),
		disconnectProvider: local( 'disconnectProvider' ),
		listProviderModels: async () => [],
		selectProviderModels: local( 'selectProviderModels' ),
		setAiProvider: async () => aiSettings(),
		setImageProvider: async () => aiSettings(),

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
		trackEvent: async () => {},
		async openExternalUrl( url ) {
			window.open( url, '_blank', 'noopener,noreferrer' );
		},
		sendFeedback: local( 'sendFeedback' ),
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
		async setGlobalSkillEnabled( _source, id, enabled ) {
			const skills = await readSkills();
			await writeSettings( {
				[ SKILLS ]: skills.map( ( skill ) =>
					skill.name === id ? { ...skill, enabled } : skill
				),
			} );
		},
		async removeGlobalSkill( id ) {
			const skills = await readSkills();
			await writeSettings( {
				[ SKILLS ]: skills.filter( ( skill ) => skill.name !== id ),
				[ `skill:${ id }` ]: null,
			} );
		},
		openGlobalSkill: local( 'openGlobalSkill' ),
		createSkill: ( _siteId, draft ) => saveSkill( null, draft ),
		async getSkill( _siteId, id ) {
			const skill = ( await readSkills() ).find( ( { name } ) => name === id );
			return {
				id,
				displayName: id,
				description: skill?.description ?? '',
				instructions: ( await readSetting< string >( `skill:${ id }` ) ) ?? '',
				files: [ 'SKILL.md' ],
			};
		},
		updateSkill: ( _siteId, id, draft ) => saveSkill( id, draft ),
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
			...( await readSetting< TourProgress >( TOUR ) ),
		} ),
		async updateTourProgress( patch ) {
			await writeSettings( {
				[ TOUR ]: { ...( await readSetting< TourProgress >( TOUR ) ), ...patch },
			} );
		},
		onShowWhatsNew: none,
		onReplayTour: none,
		getAppUpdateStatus: async () => ( { state: 'idle', currentVersion: null } ),
		checkForAppUpdates: async () => {},
		installAppUpdate: async () => {},
		onAppUpdateStatusChanged: none,
		onAppUpdateNotAvailable: none,
	};
}

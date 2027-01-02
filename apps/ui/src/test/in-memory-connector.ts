import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { applyPinnedModelChange } from '@studio/common/lib/user-settings/pinned-models';
import {
	DEFAULT_PREVIEW_TOOLBAR,
	getDefaultSidebarChatSort,
} from '@studio/common/lib/user-settings/preferences';
import { searchMessagesInSessions } from '@studio/agent/protocol/sessions/message-search';
import { getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { AGENT_APP_IDS } from '@studio/common/lib/agent-apps';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { SUPPORTED_EDITORS } from '@studio/common/lib/user-settings/editor';
import {
	applySidebarSiteOrder,
	applySidebarSiteNameChange,
	applySidebarChatOrder,
	withSidebarSectionSorts,
	applyWorkspaceSiteOrder,
	applySidebarSectionChange,
} from '@studio/common/lib/user-settings/sidebar-sections';
import { SUPPORTED_TERMINALS } from '@studio/common/lib/user-settings/terminal';
import {
	AI_PROVIDER_IDS,
	getConnectMethod,
	getProvider,
	normalizeProviderId,
	PROVIDER_IDS,
	type AiProviderId,
	type ProviderId,
} from '@studio/providers';
import type {
	AgentAppId,
	AgentRunEvent,
	AiSessionSummary,
	AuthUser,
	ChatQueue,
	Checkpoint,
	Connector,
	InstalledApps,
	LoadedAiSession,
	SiteDetails,
	SiteEmail,
	TourProgress,
	UserPreferences,
} from '@/data/core';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import { __ } from '@wordpress/i18n';
import type { KnowledgePage } from '@studio/common/sites/knowledge';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';

type Methods = {
	[ K in keyof Connector as Required< Connector >[ K ] extends ( ...args: never[] ) => unknown
		? K
		: never ]-?: Required< Connector >[ K ];
};
type Listener< K extends keyof Methods > = Parameters< Methods[ K ] >[ 0 ];
type EventName = {
	[ K in keyof Methods ]: K extends `on${ string }` ? K : never;
}[ keyof Methods ];

export type ConnectorMethods = Methods;

export type InMemoryConnector = Connector & {
	state: FakeConnectorState;
	emit< K extends EventName >( event: K, ...args: Parameters< Listener< K > > ): void;
	listenerCount( event: EventName ): number;
};

export interface FakeConnectorState {
	sites: SiteDetails[];
	sessions: LoadedAiSession[];
	chatQueues: ChatQueue[];
	knowledgePages: KnowledgePage[];
	user: AuthUser | null;
	onboardingCompleted: boolean;
	tourProgress: TourProgress;
	preferences: UserPreferences;
	// Each site's email, newest first.
	emails: Record< string, SiteEmail[] >;
	// Each site's checkpoints, newest first.
	checkpoints: Record< string, Checkpoint[] >;
}

export type FakeConnectorInitialState = Partial< Omit< FakeConnectorState, 'preferences' > > & {
	preferences?: Partial< UserPreferences >;
};

export type ConnectorOverrides = Partial< Omit< Connector, 'capabilities' > > & {
	capabilities?: Partial< Connector[ 'capabilities' ] >;
};

export function makeSite( overrides: Partial< SiteDetails > = {} ): SiteDetails {
	const id = overrides.id ?? 'site-1';
	return {
		id,
		name: 'My site',
		path: `/sites/${ id }`,
		port: 9010,
		phpVersion: '8.3',
		running: false,
		...overrides,
	};
}

export function makeSession( overrides: Partial< AiSessionSummary > = {} ): AiSessionSummary {
	const id = overrides.id ?? 'session-1';
	return {
		id,
		filePath: `/sessions/${ id }.jsonl`,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		eventCount: 0,
		firstPrompt: overrides.title,
		...overrides,
	};
}

export function makeCheckpoint( overrides: Partial< Checkpoint > = {} ): Checkpoint {
	return {
		id: 'checkpoint-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		origin: { kind: 'manual' },
		...overrides,
	};
}

// Shared across connectors so ids never repeat within a test file, where
// module-level stores keyed by id (composer drafts) outlive a render.
let nextId = 1;

// AI settings with `provider` selected and the `connected` providers' accounts connected.
export function aiSettings(
	provider: AiProviderId = 'wpcom',
	connected: readonly ProviderId[] = []
): AiSettings {
	return {
		provider,
		imageProviders: AI_PROVIDER_IDS.filter(
			( id ) => connected.includes( id ) && getProvider( id ).ai?.generatesImages
		),
		imageProvider: null,
		accounts: Object.fromEntries(
			PROVIDER_IDS.map( ( id ) => [
				id,
				connected.includes( id )
					? { connected: true, summary: 'sk-ant-…test', method: getConnectMethod( id ).id }
					: { connected: false },
			] )
		) as AiSettings[ 'accounts' ],
	};
}

export const TEST_USER: AuthUser = { id: 1, email: 'test@example.test', displayName: 'Test User' };

const defaultPreferences = (): UserPreferences => ( {
	pinnedModels: [],
	sidebarSections: [],
	sidebarGroupOrder: [],
	editor: 'vscode',
	browser: null,
	terminal: 'terminal',
	colorScheme: 'light',
	locale: 'en',
	analyticsEnabled: true,
	defaultSiteDirectory: '/sites',
	studioCliInstalled: false,
	studioCliExternallyManaged: false,
	showRecentChats: true,
	confirmChatArchive: true,
	followUpBehavior: 'queue',
	previewToolbar: [ ...DEFAULT_PREVIEW_TOOLBAR ],
	agentAutoMode: false,
} );

const installedApps = () =>
	Object.fromEntries(
		[ ...SUPPORTED_EDITORS, ...SUPPORTED_TERMINALS ].map( ( app ) => [
			app,
			app === 'vscode' || app === 'terminal',
		] )
	) as Omit< InstalledApps, 'defaultBrowser' >;

/**
 * A `Connector` over in-memory state, for rendering real providers and
 * components without a host, in tests and dev pages alike. `emit` drives the
 * `on*` subscriptions the way the host would.
 */
export function createInMemoryConnector(
	initial: FakeConnectorInitialState = {},
	overrides: ConnectorOverrides = {}
): InMemoryConnector {
	const state: FakeConnectorState = {
		sites: [],
		sessions: [],
		chatQueues: [],
		knowledgePages: [],
		user: TEST_USER,
		onboardingCompleted: true,
		emails: {},
		checkpoints: {},
		...initial,
		tourProgress: {
			step: 'ineligible',
			whatsNewSeenVersion: WHATS_NEW_VERSION,
			...initial.tourProgress,
		},
		preferences: { ...defaultPreferences(), ...initial.preferences },
	};
	let nextKnowledgeId = Math.max( 0, ...state.knowledgePages.map( ( page ) => page.id ) ) + 1;
	const connectedAgentApps = new Set< AgentAppId >();
	type AnyListener = ( ...args: never[] ) => void;
	const listeners = new Map< string, Set< AnyListener > >();
	const subscribe = ( event: string ) => ( listener: AnyListener ) => {
		const set = listeners.get( event ) ?? new Set();
		set.add( listener );
		listeners.set( event, set );
		return () => {
			set.delete( listener );
		};
	};
	const findSession = ( id: string ) => {
		const session = state.sessions.find( ( entry ) => entry.summary.id === id );
		if ( ! session ) {
			throw new Error( `No session ${ id }` );
		}
		return session;
	};
	// The runs the agent has, as it would report them: started by a send or a `run.started`
	// event, ended by `run.exited` or `run.interrupted`.
	const activeRuns = new Map< string, ActiveAgentRun >();
	const emit = ( event: string, ...args: unknown[] ) => {
		if ( event === 'onAgentEvent' ) {
			const { sessionId, runId, event: runEvent } = args[ 0 ] as AgentRunEvent;
			if ( runEvent.type === 'run.started' )
				activeRuns.set( sessionId, { sessionId, runId, startedAt: Date.now(), phase: 'running' } );
			else if ( runEvent.type === 'run.exited' || runEvent.type === 'run.interrupted' )
				activeRuns.delete( sessionId );
		}
		for ( const listener of listeners.get( event ) ?? [] ) {
			( listener as ( ...values: unknown[] ) => void )( ...args );
		}
	};
	const emitSiteEvent = ( event: SITE_EVENTS, site: SiteDetails ) =>
		queueMicrotask( () =>
			emit( 'onSiteEvent', { event, siteId: site.id, running: site.running } )
		);
	const updateSite = ( id: string, patch: Partial< SiteDetails > ) => {
		state.sites = state.sites.map( ( site ) => ( site.id === id ? { ...site, ...patch } : site ) );
		const site = state.sites.find( ( entry ) => entry.id === id );
		if ( site ) {
			emitSiteEvent( SITE_EVENTS.UPDATED, site );
		}
	};
	let aboutYou = '';
	let agentInstructions = '';
	let agentInstructionsEnabled = true;

	// Studio Cloud's own: a test that needs them passes them in.
	const methods: Omit<
		Methods,
		| 'exportAccountData'
		| 'deleteAccountData'
		| 'getOrganizationChatMembers'
		| 'notifySiteMentions'
		| 'getOrganizationChannels'
		| 'changeOrganizationChannel'
	> = {
		init: async () => {},
		getAuthUser: async () => state.user,
		authenticate: async () => {
			state.user = TEST_USER;
		},
		logout: async () => {
			state.user = null;
		},
		onAuthStateChanged: subscribe( 'onAuthStateChanged' ),
		getOnboardingCompleted: async () => state.onboardingCompleted,
		setOnboardingCompleted: async ( completed ) => {
			state.onboardingCompleted = completed;
		},
		getUsageNoticePending: async () => false,
		setUsageNoticeSeen: async () => {},
		getSites: async () => [ ...state.sites ],
		createSite: async ( params ) => {
			const site = makeSite( {
				id: `created-${ nextId++ }`,
				name: params.name,
				path: params.path,
				running: ! params.skipStart,
			} );
			state.sites = [ ...state.sites, site ];
			emitSiteEvent( SITE_EVENTS.CREATED, site );
			return site;
		},
		createLiveSite: async ( name ) => `wpcom:${ name }`,
		removeLiveSite: async () => {},
		openLivePreview: async () => null,
		signInLivePreview: async () => null,
		deleteSite: async ( id ) => {
			const site = state.sites.find( ( entry ) => entry.id === id );
			state.sites = state.sites.filter( ( entry ) => entry.id !== id );
			if ( site ) {
				emitSiteEvent( SITE_EVENTS.DELETED, { ...site, running: false } );
			}
			return { warnings: [] };
		},
		copySite: async ( id ) => {
			const source = state.sites.find( ( site ) => site.id === id )!;
			const copy = { ...source, id: `copy-${ nextId++ }`, name: `${ source.name } Copy` };
			state.sites = [ ...state.sites, copy ];
			emitSiteEvent( SITE_EVENTS.CREATED, copy );
			return copy;
		},
		startSite: async ( id ) => updateSite( id, { running: true } ),
		closePortHolder: async () => {},
		stopSite: async ( id ) => updateSite( id, { running: false } ),
		updateSite: async ( site ) => updateSite( site.id, site ),
		setSiteFrontendAdminBar: async ( siteId, hidden ) =>
			updateSite( siteId, { hideFrontendAdminBar: hidden ?? undefined } ),
		setSiteCheckpointsEnabled: async ( siteId, enabled ) =>
			updateSite( siteId, { checkpointsEnabled: enabled ? undefined : false } ),
		getCheckpoints: async ( siteId ) => state.checkpoints[ siteId ] ?? [],
		getServerCheckpoints: async () => [],
		restoreServerCheckpoint: async () => {},
		createCheckpoint: async ( siteId, name ) => {
			const checkpoint = makeCheckpoint( {
				id: `checkpoint-${ nextId++ }`,
				origin: { kind: 'manual', ...( name ? { name } : {} ) },
			} );
			state.checkpoints[ siteId ] = [ checkpoint, ...( state.checkpoints[ siteId ] ?? [] ) ];
			return checkpoint;
		},
		restoreCheckpoint: async ( siteId ) => {
			state.checkpoints[ siteId ] = [
				makeCheckpoint( { id: `checkpoint-${ nextId++ }`, origin: { kind: 'restore' } } ),
				...( state.checkpoints[ siteId ] ?? [] ),
			];
		},
		deleteCheckpoint: async ( siteId, checkpointId ) => {
			state.checkpoints[ siteId ] = ( state.checkpoints[ siteId ] ?? [] ).filter(
				( checkpoint ) => checkpoint.id !== checkpointId
			);
		},
		deleteAllCheckpoints: async ( siteId ) => {
			delete state.checkpoints[ siteId ];
		},
		getCheckpointStorage: async ( siteId ) => ( state.checkpoints[ siteId ] ?? [] ).length * 1024,
		updateSitesSortOrder: async ( updates ) => {
			for ( const { siteId, sortOrder } of updates ) {
				updateSite( siteId, { sortOrder } );
			}
		},
		getSiteThumbnail: async () => null,
		captureAnnotationRegion: async () => {
			throw new Error( 'No preview screenshot configured.' );
		},
		captureSitePreview: async () => null,
		getSiteDesign: async () => null,
		getSiteAgents: async () => [],
		getSiteAbilities: async () => [],
		fixSiteDesignDrift: async () => null,
		exportFullSite: async () => null,
		exportDatabase: async () => null,
		generateProposedSitePath: async ( name ) => ( {
			path: `/sites/${ name }`,
			isEmpty: true,
			isWordPress: false,
		} ),
		generateProposedSiteName: async () => 'Blue Note',
		generateNumberedSiteName: async ( name ) => name,
		selectSiteFolder: async () => null,
		findSamePath: async ( paths, path ) => paths.indexOf( path ),
		getWordPressVersions: async () => [],
		getWpVersion: async () => '6.9',
		getFilePath: async ( file ) => `/files/${ file.name }`,
		downloadChatImage: async () => null,
		readLocalMediaFile: async ( path ) => ( {
			name: path,
			mimeType: 'image/png',
			data: new ArrayBuffer( 0 ),
		} ),
		getVoiceInputStatus: async () => ( { model: 'ready' } ),
		prepareVoiceInput: async () => {},
		transcribeVoiceInput: async () => '',
		readBlueprint: async () => {
			throw new Error( 'Not implemented in the fake connector' );
		},
		importSiteFromBackup: async () => {},
		getSnapshots: async () => [],
		getSnapshotUsage: async () => null,
		getStudioAssistantQuota: async () => null,
		getStudioAssistantTopUpPricing: async () => null,
		getStudioReferral: async () => null,
		deleteAllSnapshots: async () => {},
		confirmDeleteAllPreviewSites: async () => true,
		publishPreviewSite: async () => ( { url: 'preview.example.com' } ),
		deleteSnapshot: async () => {},
		renameSnapshot: async () => {},
		getSitePublishStatus: async () => ( { localChanged: null } ),
		getPreviewStatus: async () => ( {
			localSiteId: null,
			localChanged: null,
			previewChanged: null,
		} ),
		listSiteConversations: async () => [],
		sendSiteConversationMessage: async () => undefined,
		listConversationAgents: async () => null,
		getSiteConversation: async () => {
			throw new Error( 'Mock the conversation to open it in this test.' );
		},
		getSiteVisibility: async () => {
			throw new Error( 'Visibility unavailable' );
		},
		setSiteVisibility: async () => {
			throw new Error( 'Visibility unavailable' );
		},
		getRemoteSites: async () => [],
		hasSignedOutConnections: async () => false,
		listAccountSites: async () => [],
		addRemoteSite: async () => {},
		removeRemoteSite: async () => {},
		connectRemoteSite: async () => {},
		activateRemoteSite: async () => {
			throw new Error( 'Mock site activation to use it in this test.' );
		},
		runSitesAction: async ( _provider, action ) => {
			throw new Error( `The ${ action } action is not faked` );
		},
		siteFileUrl: ( _provider, _site, url ) => url,
		resolveRemoteSite: async () => {
			throw new Error( 'resolveRemoteSite is not faked' );
		},
		disconnectRemoteSite: async () => {},
		getSiteCreationVisibility: async () => 'public',
		createRemoteSite: async () => {
			throw new Error( 'createRemoteSite is not faked' );
		},
		pushSite: async () => {},
		pullSite: async () => {},
		onSyncActivity: subscribe( 'onSyncActivity' ),
		cancelSync: async () => {},
		getRemoteBackupId: async () => null,
		listRemoteBackupFiles: async () => ( {} ),
		listLocalFileTree: async () => [],
		getDirectorySize: async () => 0,
		getFileSize: async () => 0,
		getIsMultisite: async () => undefined,
		getPublishCheckoutUrl: () => undefined,
		onSyncConnectSite: subscribe( 'onSyncConnectSite' ),
		watchForPublishedSite: async () => {},
		getSessions: async () => state.sessions.map( ( session ) => session.summary ),
		getSession: async ( id ) => findSession( id ),
		searchMessages: ( query, sessionIds, signal ) =>
			searchMessagesInSessions(
				query,
				sessionIds.flatMap(
					( id ) => state.sessions.find( ( session ) => session.summary.id === id )?.summary ?? []
				),
				async ( { id } ) => findSession( id ).entries,
				signal
			),
		updateSessionMetadata: async ( id, patch ) => {
			const session = findSession( id );
			session.summary = { ...session.summary, ...patch };
			return session.summary;
		},
		createSession: async ( siteId, remoteSite, channelId, isChannelMain ) => {
			if ( isChannelMain ) {
				const existing = state.sessions.find(
					( { summary } ) =>
						summary.isChannelMain &&
						summary.channelId === channelId &&
						summary.ownerSiteId === ( remoteSite?.id ?? siteId )
				);
				if ( existing ) return existing.summary;
			}
			const site = state.sites.find( ( entry ) => entry.id === siteId );
			const summary = makeSession( {
				id: `session-${ nextId++ }`,
				...( channelId && { channelId } ),
				...( isChannelMain && { isChannelMain } ),
				ownerSiteId: remoteSite?.id ?? site?.id,
				ownerSitePath: site?.path,
				ownerSiteName: remoteSite?.name ?? site?.name,
			} );
			state.sessions = [ ...state.sessions, { summary, entries: [] } ];
			return summary;
		},
		getChatQueues: async () => state.chatQueues,
		saveChatQueue: async ( sessionId, queue ) => {
			state.chatQueues = [
				...state.chatQueues.filter( ( entry ) => entry.sessionId !== sessionId ),
				...( queue.messages.length ? [ { sessionId, ...queue } ] : [] ),
			];
		},
		undoGalleryEdit: async () => false,
		branchSession: async ( sessionId, entryId ) => {
			const source = state.sessions.find( ( s ) => s.summary.id === sessionId );
			const boundary = source && getCompletedTurnBoundary( source.entries, entryId );
			if ( ! source || ! boundary ) throw new Error( 'Choose a completed turn to branch from.' );
			const summary = makeSession( {
				...source.summary,
				id: `session-${ nextId++ }`,
				skipConfirmations: undefined,
				isChannelMain: undefined,
				title: undefined,
			} );
			const entries = source.entries.slice(
				0,
				source.entries.findIndex( ( entry ) => entry.id === boundary ) + 1
			);
			state.sessions.push( {
				summary,
				entries: [
					...entries,
					{
						type: 'custom',
						id: `origin-${ nextId++ }`,
						parentId: boundary,
						timestamp: new Date().toISOString(),
						customType: 'studio.branch_origin',
						data: { sessionId, entryId },
					},
				],
			} );
			return summary;
		},
		continueSession: async ( sessionId: string ) => {
			const runId = `run-${ nextId++ }`;
			activeRuns.set( sessionId, { sessionId, runId, startedAt: Date.now(), phase: 'running' } );
			return { runId };
		},
		getActiveAgentRuns: async () => [ ...activeRuns.values() ],
		setSessionModel: async () => {},
		setSessionSiteAgent: async ( id, selection ) => {
			const session = findSession( id );
			session.entries = [
				...session.entries,
				{
					type: 'custom',
					id: `agent-${ nextId++ }`,
					parentId: session.entries.at( -1 )?.id ?? null,
					timestamp: new Date().toISOString(),
					customType: 'studio.site_agent',
					data: { ...selection, siteId: session.summary.ownerSiteId },
				},
			];
		},
		setSessionSiteAgentModel: async () => {},
		setSessionProvider: async () => {},
		setSessionThinking: async () => {},
		steerAgentRun: async () => false,
		interruptAgentRun: async ( runId: string ) => {
			for ( const run of activeRuns.values() )
				if ( run.runId === runId ) run.phase = 'interrupting';
		},
		answerAgentQuestion: async () => {},
		answerAgentUiRequest: async () => {},
		onAgentEvent: subscribe( 'onAgentEvent' ),
		onConnectionRestored: subscribe( 'onConnectionRestored' ),
		getUserPreferences: async () => ( {
			...state.preferences,
			sidebarSections: state.preferences.sidebarSections
				? withSidebarSectionSorts(
						state.preferences.sidebarSections,
						state.preferences.sidebarSiteSort ?? 'manual',
						state.preferences.sidebarChatSort ??
							getDefaultSidebarChatSort( state.preferences.sidebarChatOrder ?? {} )
				  )
				: undefined,
		} ),
		setUserPreferences: async ( {
			sidebarSectionChange,
			sidebarPinToAdd,
			sidebarSiteNameChange,
			pinnedModelChange,
			pinnedEffortChange,
			experimentalFeatureChange,
			...partial
		} ) => {
			const preferences = { ...state.preferences, ...partial };
			if ( experimentalFeatureChange ) {
				const { id, enabled } = experimentalFeatureChange;
				preferences.experimentalFeatures = { ...preferences.experimentalFeatures, [ id ]: enabled };
				if ( id === 'multiplayer' ) preferences.multiplayer = enabled;
			}
			if (
				preferences.sidebarSections &&
				( 'sidebarSiteSort' in partial ||
					'sidebarChatSort' in partial ||
					sidebarSectionChange?.type === 'reorderSite' ||
					sidebarSectionChange?.type === 'reorderChats' )
			) {
				preferences.sidebarSections = withSidebarSectionSorts(
					preferences.sidebarSections,
					state.preferences.sidebarSiteSort ?? 'manual',
					state.preferences.sidebarChatSort ??
						getDefaultSidebarChatSort( state.preferences.sidebarChatOrder ?? {} )
				);
			}
			if ( pinnedModelChange && preferences.pinnedModels )
				preferences.pinnedModels = applyPinnedModelChange(
					preferences.pinnedModels,
					pinnedModelChange
				);
			if ( pinnedEffortChange ) {
				preferences.pinnedModelEfforts = { ...preferences.pinnedModelEfforts };
				if ( pinnedEffortChange.level )
					preferences.pinnedModelEfforts[ pinnedEffortChange.key ] = pinnedEffortChange.level;
				else delete preferences.pinnedModelEfforts[ pinnedEffortChange.key ];
			}
			if ( sidebarSiteNameChange )
				preferences.sidebarSiteNames = applySidebarSiteNameChange(
					preferences.sidebarSiteNames,
					sidebarSiteNameChange
				);
			if ( sidebarPinToAdd )
				preferences.sidebarPins = [
					...new Set( [ ...( state.preferences.sidebarPins ?? [] ), sidebarPinToAdd ] ),
				];
			const sections = preferences.sidebarSections ?? [];
			const pins = preferences.sidebarPins ?? [];
			if ( sidebarSectionChange?.type === 'reorderSite' ) {
				const sort = sections.find( ( section ) => section.id === sidebarSectionChange.sectionId )
					?.siteSort;
				const manual = ( sort ?? preferences.sidebarSiteSort ?? 'manual' ) === 'manual';
				if ( sidebarSectionChange.workspaceOrder ) {
					state.preferences = {
						...preferences,
						...applyWorkspaceSiteOrder(
							sections,
							pins,
							preferences.sidebarSiteOrder,
							sidebarSectionChange,
							manual
						),
					};
					return;
				}
				const sites = state.sites.map( ( site ) => ( { ...site } ) );
				Object.assign(
					preferences,
					applySidebarSiteOrder( sites, sections, pins, sidebarSectionChange, manual )
				);
				state.sites = sites;
			} else if ( sidebarSectionChange?.type === 'reorderChats' ) {
				Object.assign(
					preferences,
					applySidebarChatOrder(
						sections,
						pins,
						preferences.sidebarChatOrder ?? {},
						sidebarSectionChange
					)
				);
			} else if ( sidebarSectionChange ) {
				Object.assign(
					preferences,
					applySidebarSectionChange( sections, pins, sidebarSectionChange )
				);
			}
			state.preferences = preferences;
		},
		selectDefaultSiteDirectory: async () => null,
		isCertificateTrusted: async () => false,
		trustCertificate: async () => {},
		getAboutYou: async () => aboutYou,
		saveAboutYou: async ( content ) => {
			aboutYou = content;
		},
		getAgentInstructions: async () => agentInstructions,
		getAgentInstructionsEnabled: async () => agentInstructionsEnabled,
		setAgentInstructionsEnabled: async ( enabled ) => {
			agentInstructionsEnabled = enabled;
		},
		saveAgentInstructions: async ( content ) => {
			agentInstructions = content;
		},
		// WordPress.com is connected while signed in.
		getAiSettings: async () => aiSettings( 'wpcom', state.user ? [ 'wpcom' ] : [] ),
		// Without WordPress.com, the provider connected becomes the default.
		connectProvider: async ( provider ) =>
			state.user
				? aiSettings( 'wpcom', [ 'wpcom', provider ] )
				: aiSettings( normalizeProviderId( provider, AI_PROVIDER_IDS ) ?? 'wpcom', [ provider ] ),
		disconnectProvider: async () => aiSettings( 'wpcom', state.user ? [ 'wpcom' ] : [] ),
		listProviderModels: async () => [],
		selectProviderModels: async ( provider ) => aiSettings( 'wpcom', [ 'wpcom', provider ] ),
		cancelProviderConnect: async () => {},
		startProviderConnect: async () => ( {
			url: 'https://auth.example.test/sign-in',
			handoff: { state: 'state-1' },
		} ),
		setAiProvider: async ( provider ) =>
			aiSettings( provider, state.user ? [ 'wpcom', provider ] : [ provider ] ),
		setImageProvider: async ( imageProvider ) => ( {
			...aiSettings( 'wpcom', state.user ? [ 'wpcom' ] : [] ),
			imageProvider,
		} ),
		getInstalledApps: async () => installedApps(),
		getAgentApps: async () =>
			AGENT_APP_IDS.map( ( id ) => ( {
				id,
				installed: true,
				connected: connectedAgentApps.has( id ),
			} ) ),
		connectAgentApp: async ( id ) => {
			connectedAgentApps.add( id );
		},
		getAppGlobals: async () => ( { platform: 'darwin', isWindowsStore: false } ),
		openSiteFolder: async () => {},
		openSiteInEditor: async () => {},
		openSiteInTerminal: async () => {},
		openSiteEmailFolder: async () => {},
		getSiteEmails: async ( siteId ) =>
			( state.emails[ siteId ] ?? [] ).map( ( { id, subject, from, to, date } ) => ( {
				id,
				subject,
				from,
				to,
				date,
			} ) ),
		getSiteEmail: async ( siteId, emailId ) =>
			state.emails[ siteId ]?.find( ( email ) => email.id === emailId ) ?? null,
		siteDebugLogExists: async () => false,
		openSiteDebugLog: async () => {},
		openStudioLogs: async () => {},
		prefetchBlueprintPackages: () => {},
		connectLiveSite: async () => true,
		trackEvent: async () => {},
		openExternalUrl: async () => {},
		sendFeedback: async () => ( { feedbackId: 1 } ),
		getWapuuScore: async () => undefined,
		saveWapuuScore: async () => {},
		popupAppMenu: async () => {},
		getGlobalSkills: async () => [],
		setGlobalSkillEnabled: async () => {},
		removeGlobalSkill: async () => {},
		openGlobalSkill: async () => {},
		createSkill: async ( _siteId, draft ) => draft.name,
		getSkill: async ( _siteId, id ) => ( {
			id,
			displayName: id,
			description: '',
			instructions: '',
			files: [ 'SKILL.md' ],
		} ),
		updateSkill: async ( _siteId, id ) => id,
		getOrganizationBots: async () => [],
		saveOrganizationBot: async () => [],
		deleteOrganizationBot: async () => [],
		requestKnowledge: async ( request ) => {
			const pages = state.knowledgePages;
			const summary = ( { id, title, parent }: KnowledgePage ) => ( {
				id,
				title,
				parent: pages.some( ( item ) => item.id === parent ) ? parent : 0,
			} );
			const summaries = pages.map( summary );
			if ( request.action === 'list' )
				return { pages: summaries.sort( ( a, b ) => a.title.localeCompare( b.title ) ) };
			const stamp = {
				modified: new Date().toISOString(),
				changed: crypto.randomUUID(),
				changedBy: null,
			};
			const sameTitle = ( a: string, b: string ) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
			const taken = ( title: string, inside: number, ...except: number[] ) =>
				summaries.some(
					( item ) =>
						! except.includes( item.id ) && item.parent === inside && sameTitle( item.title, title )
				);
			const checkPlace = ( inside: number ) => {
				if ( inside && ! summaries.some( ( item ) => item.id === inside ) )
					throw new Error( __( 'The place you picked is no longer available.' ) );
			};
			const checkTitle = ( title: string, inside: number, except?: number ) => {
				if ( ! title.trim() ) throw new Error( __( 'Enter a title for the page.' ) );
				if ( taken( title, inside, except ?? 0 ) )
					throw new Error(
						__(
							'There’s already a page with that title in this place. Choose another title or place.'
						)
					);
			};
			if ( request.action === 'add' ) {
				const inside = request.inside ?? 0;
				const title = request.title.trim();
				checkPlace( inside );
				checkTitle( title, inside );
				if ( ! request.content.trim() ) throw new Error( __( 'Write some text to add a page.' ) );
				const id = nextKnowledgeId++;
				pages.push( { id, title, content: request.content, parent: inside, ...stamp } );
				return { id, title };
			}
			const page = pages.find( ( item ) => item.id === request.page );
			if ( ! page ) throw new Error( __( 'This page was deleted.' ) );
			const { id, parent } = summary( page );
			if ( request.action === 'read' ) return { ...page, parent };
			const branch = new Set( [ id ] );
			for ( const ancestor of branch ) {
				for ( const item of summaries ) if ( item.parent === ancestor ) branch.add( item.id );
			}
			if ( request.action === 'delete' ) {
				if ( branch.size > 1 && ! request.descendants )
					throw new Error( __( 'Choose whether to keep or delete the pages inside.' ) );
				if ( request.descendants === 'keep' ) {
					const children = pages.filter( ( item ) => item.parent === id );
					if (
						children.some(
							( child, index ) =>
								taken( child.title, parent, id ) ||
								children.slice( 0, index ).some( ( item ) => sameTitle( child.title, item.title ) )
						)
					) {
						throw new Error(
							__(
								'Can’t keep the pages inside because a page with the same title is already there. Rename one of those pages first.'
							)
						);
					}
					children.forEach( ( child ) => Object.assign( child, stamp, { parent } ) );
				}
				state.knowledgePages = pages.filter( ( item ) =>
					request.descendants === 'delete' ? ! branch.has( item.id ) : item.id !== id
				);
				return { success: true };
			}
			if ( request.action === 'move' ) {
				checkPlace( request.inside );
				if ( branch.has( request.inside ) )
					throw new Error( __( 'A page can’t move into itself or a page inside it.' ) );
				if ( request.inside !== parent ) checkTitle( page.title, request.inside, id );
				Object.assign( page, stamp, { parent: request.inside } );
			} else {
				if ( page.changed !== request.changed )
					throw new Error( __( 'This page changed while you were editing it.' ) );
				const title = request.title.trim();
				if ( title !== page.title ) checkTitle( title, parent, id );
				Object.assign( page, stamp, { title, content: request.content } );
			}
			return { id, title: page.title };
		},
		getOrganizationAutomations: async () => [],
		changeOrganizationAutomation: async () => [],
		moveOrganizationBot: async () => [],
		getSiteAgentFiles: async () => [],
		setSiteAgentFileEnabled: async () => {},
		removeSiteAgentFile: async () => {},
		openSiteAgentFile: async () => {},
		copyText: async () => {},
		showTextContextMenu: async () => undefined,
		openSiteUrl: async () => {},
		setWindowControlsSurface: async () => {},
		setTrafficLightState: async () => {},
		isFullscreen: async () => false,
		onFullscreenChange: subscribe( 'onFullscreenChange' ),
		onSiteEvent: subscribe( 'onSiteEvent' ),
		onSnapshotEvent: subscribe( 'onSnapshotEvent' ),
		onTogglePanel: subscribe( 'onTogglePanel' ),
		onSetWorkspaceLayout: subscribe( 'onSetWorkspaceLayout' ),
		onToggleSidebar: subscribe( 'onToggleSidebar' ),
		onAddSite: subscribe( 'onAddSite' ),
		onNewChat: subscribe( 'onNewChat' ),
		onOpenFolder: subscribe( 'onOpenFolder' ),
		onOpenSite: subscribe( 'onOpenSite' ),
		onOpenSiteConversation: subscribe( 'onOpenSiteConversation' ),
		onPullSite: subscribe( 'onPullSite' ),
		onAddSiteWithBlueprint: subscribe( 'onAddSiteWithBlueprint' ),
		readyForDeeplinks: () => {},
		onOpenSettings: subscribe( 'onOpenSettings' ),
		onAiCreditsPurchased: subscribe( 'onAiCreditsPurchased' ),
		getTourProgress: async () => state.tourProgress,
		updateTourProgress: async ( patch ) => {
			state.tourProgress = { ...state.tourProgress, ...patch };
		},
		onShowWhatsNew: subscribe( 'onShowWhatsNew' ),
		onReplayTour: subscribe( 'onReplayTour' ),
		getAppUpdateStatus: async () => ( { state: 'idle', currentVersion: null } ),
		installAppUpdate: async () => {},
		checkForAppUpdates: async () => {},
		onAppUpdateStatusChanged: subscribe( 'onAppUpdateStatusChanged' ),
		onAppUpdateNotAvailable: subscribe( 'onAppUpdateNotAvailable' ),
	};

	return {
		agenticRequiresAuth: true,
		showsAppMenuButton: false,
		reservesTrafficLightSpace: false,
		...methods,
		...overrides,
		capabilities: {
			nativeFolderPicker: true,
			chatMentions: true,
			selectionReplyShortcut: true,
			studioLogs: true,
			loopbackSignIn: true,
			localMachine: true,
			interactiveTour: true,
			sidebarSiteReorder: true,
			sidebarSiteInsert: true,
			siteActivation: true,
			globalSkills: true,
			checkpoints: true,
			serverCheckpoints: true,
			staticSiteImport: true,
			...overrides.capabilities,
		},
		state,
		emit,
		listenerCount: ( event ) => listeners.get( event )?.size ?? 0,
	} as InMemoryConnector;
}

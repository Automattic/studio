// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import '@sentry/electron/preload';
import { IpcRendererEvent, contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import { IpcEvents } from 'src/ipc-utils';

function ipcRendererInvoke< T extends keyof IpcHandlers >(
	channel: T,
	...args: WithoutIpcEvent< Parameters< IpcHandlers[ T ] > >
) {
	return ipcRenderer.invoke( channel, ...args );
}

function ipcRendererSend< T extends keyof IpcHandlers >(
	channel: T,
	...args: WithoutIpcEvent< Parameters< IpcHandlers[ T ] > >
) {
	ipcRenderer.send( channel, ...args );
	return undefined;
}

const api: IpcApi = {
	deleteSite: ( id, deleteFiles ) => ipcRendererInvoke( 'deleteSite', id, deleteFiles ),
	copySite: ( sourceSiteId ) => ipcRendererInvoke( 'copySite', sourceSiteId ),
	createSite: ( path, config ) => ipcRendererInvoke( 'createSite', path, config ),
	updateSite: ( updatedSite, wpVersion, port ) =>
		ipcRendererInvoke( 'updateSite', updatedSite, wpVersion, port ),
	authenticate: ( isSignup, source, analytics ) =>
		ipcRendererInvoke( 'authenticate', isSignup, source, analytics ),
	exportSite: ( site, destinationPath, options ) =>
		ipcRendererInvoke( 'exportSite', site, destinationPath, options ),
	getAuthenticationToken: () => ipcRendererInvoke( 'getAuthenticationToken' ),
	clearAuthenticationToken: () => ipcRendererInvoke( 'clearAuthenticationToken' ),
	fetchSnapshots: () => ipcRendererInvoke( 'fetchSnapshots' ),
	publishPreviewSite: ( siteId, siteFolder, hostname, name, liveSite ) =>
		ipcRendererInvoke( 'publishPreviewSite', siteId, siteFolder, hostname, name, liveSite ),
	deletePreviewSite: ( hostname ) => ipcRendererInvoke( 'deletePreviewSite', hostname ),
	renamePreviewSite: ( hostname, name ) => ipcRendererInvoke( 'renamePreviewSite', hostname, name ),
	getSitePublishStatus: ( siteId, remoteSiteId, provider ) =>
		ipcRendererInvoke( 'getSitePublishStatus', siteId, remoteSiteId, provider ),
	getPreviewStatus: ( hostname ) => ipcRendererInvoke( 'getPreviewStatus', hostname ),
	deleteAllSnapshots: () => ipcRendererInvoke( 'deleteAllSnapshots' ),
	getSiteDetails: () => ipcRendererInvoke( 'getSiteDetails' ),
	setSiteFrontendAdminBar: ( siteId, hidden ) =>
		ipcRendererInvoke( 'setSiteFrontendAdminBar', siteId, hidden ),
	getCheckpoints: ( siteId ) => ipcRendererInvoke( 'getCheckpoints', siteId ),
	getServerCheckpoints: ( ...args ) => ipcRendererInvoke( 'getServerCheckpoints', ...args ),
	restoreServerCheckpoint: ( ...args ) => ipcRendererInvoke( 'restoreServerCheckpoint', ...args ),
	setSiteCheckpointsEnabled: ( siteId, enabled ) =>
		ipcRendererInvoke( 'setSiteCheckpointsEnabled', siteId, enabled ),
	createCheckpoint: ( siteId, name ) => ipcRendererInvoke( 'createCheckpoint', siteId, name ),
	restoreCheckpoint: ( siteId, checkpointId ) =>
		ipcRendererInvoke( 'restoreCheckpoint', siteId, checkpointId ),
	deleteCheckpoint: ( siteId, checkpointId ) =>
		ipcRendererInvoke( 'deleteCheckpoint', siteId, checkpointId ),
	deleteAllCheckpoints: ( siteId ) => ipcRendererInvoke( 'deleteAllCheckpoints', siteId ),
	getCheckpointStorage: ( siteId ) => ipcRendererInvoke( 'getCheckpointStorage', siteId ),
	openSiteURL: ( id, relativeURL = '', { autoLogin = true, user } = {} ) =>
		ipcRendererSend( 'openSiteURL', id, relativeURL, { autoLogin, user } ),
	openURL: ( url, liveSite ) => ipcRendererSend( 'openURL', url, liveSite ),
	showOpenFolderDialog: ( title, defaultDialogPath, options ) =>
		ipcRendererInvoke( 'showOpenFolderDialog', title, defaultDialogPath, options ),
	isCATrusted: () => ipcRenderer.invoke( 'isCATrusted' ),
	trustCertificate: () => ipcRenderer.invoke( 'trustCertificate' ),
	showSaveAsDialog: ( options ) => ipcRendererInvoke( 'showSaveAsDialog', options ),
	startServer: ( id ) => ipcRendererInvoke( 'startServer', id ),
	stopServer: ( id ) => ipcRendererInvoke( 'stopServer', id ),
	closePortHolder: ( port, pid ) => ipcRendererInvoke( 'closePortHolder', port, pid ),
	copyText: ( text ) => ipcRendererInvoke( 'copyText', text ),
	getAppGlobals: () => ipcRendererInvoke( 'getAppGlobals' ),
	getAppUpdateStatus: () => ipcRendererInvoke( 'getAppUpdateStatus' ),
	checkForAppUpdates: () => ipcRendererInvoke( 'checkForAppUpdates' ),
	installAppUpdate: () => ipcRendererInvoke( 'installAppUpdate' ),
	getWpVersion: ( id ) => ipcRendererInvoke( 'getWpVersion', id ),
	getSiteDesign: ( id ) => ipcRendererInvoke( 'getSiteDesign', id ),
	getSiteAgents: ( id ) => ipcRendererInvoke( 'getSiteAgents', id ),
	getSiteAbilities: ( id ) => ipcRendererInvoke( 'getSiteAbilities', id ),
	fixSiteDesignDrift: ( id, fixes ) => ipcRendererInvoke( 'fixSiteDesignDrift', id, fixes ),
	getSiteEmails: ( id ) => ipcRendererInvoke( 'getSiteEmails', id ),
	openSiteEmailFolder: ( id ) => ipcRendererInvoke( 'openSiteEmailFolder', id ),
	getSiteEmail: ( id, emailId ) => ipcRendererInvoke( 'getSiteEmail', id, emailId ),
	getIsMultisite: ( id ) => ipcRendererInvoke( 'getIsMultisite', id ),
	generateProposedSitePath: ( siteName ) =>
		ipcRendererInvoke( 'generateProposedSitePath', siteName ),
	generateSiteNameFromList: ( usedSites ) =>
		ipcRendererInvoke( 'generateSiteNameFromList', usedSites ),
	generateNumberedNameFromList: ( baseName, usedSites ) =>
		ipcRendererInvoke( 'generateNumberedNameFromList', baseName, usedSites ),
	openLocalPath: ( path ) => ipcRendererSend( 'openLocalPath', path ),
	openStudioLogs: () => ipcRendererSend( 'openStudioLogs' ),
	prefetchBlueprintPackages: ( blueprint ) =>
		ipcRendererSend( 'prefetchBlueprintPackages', blueprint ),
	getThumbnailData: ( id ) => ipcRendererInvoke( 'getThumbnailData', id ),
	captureAnnotationRegion: ( request ) => ipcRendererInvoke( 'captureAnnotationRegion', request ),
	captureSitePreview: ( siteId, guestId, pagePath ) =>
		ipcRendererInvoke( 'captureSitePreview', siteId, guestId, pagePath ),
	getInstalledAppsAndTerminals: () => ipcRendererInvoke( 'getInstalledAppsAndTerminals' ),
	getAgentApps: () => ipcRendererInvoke( 'getAgentApps' ),
	connectAgentApp: ( id ) => ipcRendererInvoke( 'connectAgentApp', id ),
	importSite: ( siteId, importArchivePath, options ) =>
		ipcRendererInvoke( 'importSite', siteId, importArchivePath, options ),
	getOnboardingData: () => ipcRendererInvoke( 'getOnboardingData' ),
	saveOnboarding: ( onboardingCompleted, analytics ) =>
		ipcRendererInvoke( 'saveOnboarding', onboardingCompleted, analytics ),
	getUsageNoticePending: () => ipcRendererInvoke( 'getUsageNoticePending' ),
	saveUsageNoticeSeen: () => ipcRendererInvoke( 'saveUsageNoticeSeen' ),
	openAppAtPath: ( editorKey, filePath ) =>
		ipcRendererInvoke( 'openAppAtPath', editorKey, filePath ),
	openTerminalAtPath: ( targetPath ) => ipcRendererInvoke( 'openTerminalAtPath', targetPath ),
	showMessageBox: ( options ) => ipcRendererInvoke( 'showMessageBox', options ),
	setupAppMenu: () => ipcRendererInvoke( 'setupAppMenu' ),
	popupAppMenu: ( position ) => ipcRendererSend( 'popupAppMenu', position ),
	readyForDeeplinks: () => ipcRendererSend( 'readyForDeeplinks' ),
	getAbsolutePathFromSite: ( siteId, relativePath ) =>
		ipcRendererInvoke( 'getAbsolutePathFromSite', siteId, relativePath ),
	listSiteConversations: ( provider, id, agentId ) =>
		ipcRendererInvoke( 'listSiteConversations', provider, id, agentId ),
	sendSiteConversationMessage: ( provider, id, agentId, conversationId, message ) =>
		ipcRendererInvoke(
			'sendSiteConversationMessage',
			provider,
			id,
			agentId,
			conversationId,
			message
		),
	listConversationAgents: ( provider, id ) =>
		ipcRendererInvoke( 'listConversationAgents', provider, id ),
	getSiteConversation: ( provider, id, agentId, conversationId ) =>
		ipcRendererInvoke( 'getSiteConversation', provider, id, agentId, conversationId ),
	getSiteVisibility: ( provider, id ) => ipcRendererInvoke( 'getSiteVisibility', provider, id ),
	connectLiveSite: ( remoteSite ) => ipcRendererInvoke( 'connectLiveSite', remoteSite ),
	openLivePreview: ( remoteSite ) => ipcRendererInvoke( 'openLivePreview', remoteSite ),
	signInLivePreview: ( remoteSite ) => ipcRendererInvoke( 'signInLivePreview', remoteSite ),
	setSiteVisibility: ( provider, id, value ) =>
		ipcRendererInvoke( 'setSiteVisibility', provider, id, value ),
	getRemoteSites: ( provider, localSiteId ) =>
		ipcRendererInvoke( 'getRemoteSites', provider, localSiteId ),
	hasSignedOutConnections: ( provider, localSiteId ) =>
		ipcRendererInvoke( 'hasSignedOutConnections', provider, localSiteId ),
	listAccountSites: ( provider ) => ipcRendererInvoke( 'listAccountSites', provider ),
	activateRemoteSite: ( provider, id, step ) =>
		ipcRendererInvoke( 'activateRemoteSite', provider, id, step ),
	addRemoteSite: ( provider, site ) => ipcRendererInvoke( 'addRemoteSite', provider, site ),
	removeRemoteSite: ( provider, remoteSiteId ) =>
		ipcRendererInvoke( 'removeRemoteSite', provider, remoteSiteId ),
	connectRemoteSite: ( provider, localSiteId, site ) =>
		ipcRendererInvoke( 'connectRemoteSite', provider, localSiteId, site ),
	resolveRemoteSite: ( provider, input ) =>
		ipcRendererInvoke( 'resolveRemoteSite', provider, input ),
	notifySiteMentions: ( batch ) => ipcRendererInvoke( 'notifySiteMentions', batch ),
	runSitesAction: ( provider, action, input ) =>
		ipcRendererInvoke( 'runSitesAction', provider, action, input ),
	disconnectRemoteSite: ( provider, localSiteId, remoteSiteId ) =>
		ipcRendererInvoke( 'disconnectRemoteSite', provider, localSiteId, remoteSiteId ),
	getSiteCreationVisibility: ( provider, input ) =>
		ipcRendererInvoke( 'getSiteCreationVisibility', provider, input ),
	createRemoteSite: ( provider, localSiteId, site, connect ) =>
		ipcRendererInvoke( 'createRemoteSite', provider, localSiteId, site, connect ),
	pushSite: ( provider, siteId, remoteSiteId, options ) =>
		ipcRendererInvoke( 'pushSite', provider, siteId, remoteSiteId, options ),
	pullSite: ( provider, siteId, remoteSiteId, options ) =>
		ipcRendererInvoke( 'pullSite', provider, siteId, remoteSiteId, options ),
	getRemoteBackupId: ( provider, remoteSiteId ) =>
		ipcRendererInvoke( 'getRemoteBackupId', provider, remoteSiteId ),
	listRemoteBackupFiles: ( provider, remoteSiteId, backupId, path ) =>
		ipcRendererInvoke( 'listRemoteBackupFiles', provider, remoteSiteId, backupId, path ),
	cancelSyncOperation: ( siteId, remoteSiteId ) =>
		ipcRendererSend( 'cancelSyncOperation', siteId, remoteSiteId ),
	getDirectorySize: ( id, subdir ) => ipcRendererInvoke( 'getDirectorySize', id, subdir ),
	getFileSize: ( id, filePath ) => ipcRendererInvoke( 'getFileSize', id, filePath ),
	getPathForFile: ( file ) => webUtils.getPathForFile( file ),
	saveUploadedFile: ( name, data ) => ipcRendererInvoke( 'saveUploadedFile', name, data ),
	downloadChatImage: ( url ) => ipcRendererInvoke( 'downloadChatImage', url ),
	readLocalMediaFile: ( path ) => ipcRendererInvoke( 'readLocalMediaFile', path ),
	getVoiceInputStatus: ( model ) => ipcRendererInvoke( 'getVoiceInputStatus', model ),
	prepareVoiceInput: ( model ) => ipcRendererInvoke( 'prepareVoiceInput', model ),
	transcribeVoiceInput: ( samples, language ) =>
		ipcRendererInvoke( 'transcribeVoiceInput', samples, language ),
	setWebviewAnnotationEnabled: ( id, enabled, allowImageAttachment ) =>
		ipcRendererInvoke( 'setWebviewAnnotationEnabled', id, enabled, allowImageAttachment ),
	openWebviewDevTools: ( webContentsId ) =>
		ipcRendererInvoke( 'openWebviewDevTools', webContentsId ),
	setWebviewColorScheme: ( webContentsId, colorScheme ) =>
		ipcRendererInvoke( 'setWebviewColorScheme', webContentsId, colorScheme ),
	clearWebviewBrowsingData: ( webContentsId ) =>
		ipcRendererInvoke( 'clearWebviewBrowsingData', webContentsId ),
	clearWebviewCache: ( webContentsId ) => ipcRendererInvoke( 'clearWebviewCache', webContentsId ),
	getWebviewNavigationHistory: ( webContentsId ) =>
		ipcRendererInvoke( 'getWebviewNavigationHistory', webContentsId ),
	goToWebviewNavigationHistoryEntry: ( webContentsId, index ) =>
		ipcRendererInvoke( 'goToWebviewNavigationHistoryEntry', webContentsId, index ),
	isFullscreen: () => ipcRendererInvoke( 'isFullscreen' ),
	getAboutYou: () => ipcRendererInvoke( 'getAboutYou' ),
	saveAboutYou: ( content ) => ipcRendererInvoke( 'saveAboutYou', content ),
	getGlobalAgentInstructions: () => ipcRendererInvoke( 'getGlobalAgentInstructions' ),
	saveGlobalAgentInstructions: ( content, options ) =>
		ipcRendererInvoke( 'saveGlobalAgentInstructions', content, options ),
	getAiSettings: () => ipcRendererInvoke( 'getAiSettings' ),
	connectAiProvider: ( provider, method, input ) =>
		ipcRendererInvoke( 'connectAiProvider', provider, method, input ),
	disconnectAiProvider: ( provider ) => ipcRendererInvoke( 'disconnectAiProvider', provider ),
	listAiProviderModels: ( provider ) => ipcRendererInvoke( 'listAiProviderModels', provider ),
	selectAiProviderModels: ( provider, models ) =>
		ipcRendererInvoke( 'selectAiProviderModels', provider, models ),
	cancelProviderConnect: ( provider, attemptId ) =>
		ipcRendererInvoke( 'cancelProviderConnect', provider, attemptId ),
	startProviderConnect: ( provider, method ) =>
		ipcRendererInvoke( 'startProviderConnect', provider, method ),
	setAiProvider: ( provider ) => ipcRendererInvoke( 'setAiProvider', provider ),
	setImageProvider: ( provider ) => ipcRendererInvoke( 'setImageProvider', provider ),
	saveWapuuScore: ( score ) => ipcRendererInvoke( 'saveWapuuScore', score ),
	getWapuuScore: () => ipcRendererInvoke( 'getWapuuScore' ),
	getUserPreferences: () => ipcRendererInvoke( 'getUserPreferences' ),
	setUserPreferences: ( patch ) => ipcRendererInvoke( 'setUserPreferences', patch ),
	getOnboardingHints: () => ipcRendererInvoke( 'getOnboardingHints' ),
	saveOnboardingHints: ( partial ) => ipcRendererInvoke( 'saveOnboardingHints', partial ),
	findSamePath: ( paths, path ) => ipcRendererInvoke( 'findSamePath', paths, path ),
	listLocalFileTree: ( siteId, path, maxDepth ) =>
		ipcRenderer.invoke( 'listLocalFileTree', siteId, path, maxDepth ),
	readBlueprint: ( source ) => ipcRendererInvoke( 'readBlueprint', source ),
	showTextContextMenu: ( context ) => ipcRendererInvoke( 'showTextContextMenu', context ),
	setTrafficLightState: ( visible, flyoutOrigin ) => {
		document.documentElement.style.setProperty(
			'--window-zoom',
			String( webFrame.getZoomFactor() )
		);
		return ipcRendererInvoke( 'setTrafficLightState', visible, flyoutOrigin );
	},
	setWindowControlsSurface: ( surface ) => ipcRendererInvoke( 'setWindowControlsSurface', surface ),
	updateSitesSortOrder: ( updates ) => ipcRendererInvoke( 'updateSitesSortOrder', updates ),
	isStudioCliInstalled: () => ipcRendererInvoke( 'isStudioCliInstalled' ),
	isStudioCliExternallyManaged: () => ipcRendererInvoke( 'isStudioCliExternallyManaged' ),
	installStudioCli: () => ipcRendererInvoke( 'installStudioCli' ),
	uninstallStudioCli: () => ipcRendererInvoke( 'uninstallStudioCli' ),
	getGlobalSkills: () => ipcRendererInvoke( 'getGlobalSkills' ),
	setGlobalSkillEnabled: ( source, id, enabled ) =>
		ipcRendererInvoke( 'setGlobalSkillEnabled', source, id, enabled ),
	removeGlobalSkill: ( id ) => ipcRendererInvoke( 'removeGlobalSkill', id ),
	openGlobalSkill: ( source, id ) => ipcRendererInvoke( 'openGlobalSkill', source, id ),
	createSkill: ( siteId, draft ) => ipcRendererInvoke( 'createSkill', siteId, draft ),
	getSkill: ( siteId, id ) => ipcRendererInvoke( 'getSkill', siteId, id ),
	updateSkill: ( siteId, id, draft ) => ipcRendererInvoke( 'updateSkill', siteId, id, draft ),
	getOrganizationChannels: () => ipcRendererInvoke( 'getOrganizationChannels' ),
	changeOrganizationChannel: ( change ) => ipcRendererInvoke( 'changeOrganizationChannel', change ),
	getOrganizationBots: () => ipcRendererInvoke( 'getOrganizationBots' ),
	getOrganizationChatMembers: ( input ) => ipcRendererInvoke( 'getOrganizationChatMembers', input ),
	saveOrganizationBot: ( draft ) => ipcRendererInvoke( 'saveOrganizationBot', draft ),
	deleteOrganizationBot: ( id ) => ipcRendererInvoke( 'deleteOrganizationBot', id ),
	requestKnowledge: ( request ) => ipcRendererInvoke( 'requestKnowledge', request ),
	getOrganizationAutomations: () => ipcRendererInvoke( 'getOrganizationAutomations' ),
	changeOrganizationAutomation: ( change ) =>
		ipcRendererInvoke( 'changeOrganizationAutomation', change ),
	moveOrganizationBot: ( id, site ) => ipcRendererInvoke( 'moveOrganizationBot', id, site ),
	getSiteAgentFiles: ( siteId, kind ) => ipcRendererInvoke( 'getSiteAgentFiles', siteId, kind ),
	setSiteAgentFileEnabled: ( siteId, kind, id, enabled ) =>
		ipcRendererInvoke( 'setSiteAgentFileEnabled', siteId, kind, id, enabled ),
	removeSiteAgentFile: ( siteId, kind, id ) =>
		ipcRendererInvoke( 'removeSiteAgentFile', siteId, kind, id ),
	getGlobalInstructionsEnabled: () => ipcRendererInvoke( 'getGlobalInstructionsEnabled' ),
	setGlobalInstructionsEnabled: ( enabled ) =>
		ipcRendererInvoke( 'setGlobalInstructionsEnabled', enabled ),
	recordAnalyticsEvent: ( eventName, props, siteId ) =>
		ipcRendererInvoke( 'recordAnalyticsEvent', eventName, props, siteId ),
	listAiSessions: () => ipcRendererInvoke( 'listAiSessions' ),
	searchAiSessionMessages: ( query, sessionIds, requestId ) =>
		ipcRendererInvoke( 'searchAiSessionMessages', query, sessionIds, requestId ),
	cancelAiSessionMessageSearch: ( requestId ) =>
		ipcRendererInvoke( 'cancelAiSessionMessageSearch', requestId ),
	loadAiSession: ( sessionIdOrPrefix ) => ipcRendererInvoke( 'loadAiSession', sessionIdOrPrefix ),
	listAiSessionQueues: () => ipcRendererInvoke( 'listAiSessionQueues' ),
	saveAiSessionQueue: ( sessionId, queue ) =>
		ipcRendererInvoke( 'saveAiSessionQueue', sessionId, queue ),
	undoGalleryEdit: ( sessionId, id ) => ipcRendererInvoke( 'undoGalleryEdit', sessionId, id ),
	branchAiSession: ( sessionId, entryId ) =>
		ipcRendererInvoke( 'branchAiSession', sessionId, entryId ),
	createAiSession: ( siteId, remoteSite, channelId, isChannelMain ) =>
		ipcRendererInvoke( 'createAiSession', siteId, remoteSite, channelId, isChannelMain ),
	updateAiSessionMetadata: ( sessionIdOrPrefix, patch ) =>
		ipcRendererInvoke( 'updateAiSessionMetadata', sessionIdOrPrefix, patch ),
	continueAiSession: ( sessionId, prompt, options ) =>
		ipcRendererInvoke( 'continueAiSession', sessionId, prompt, options ),
	listActiveAiAgentRuns: () => ipcRendererInvoke( 'listActiveAiAgentRuns' ),
	setAiSessionModel: ( sessionId, model ) =>
		ipcRendererInvoke( 'setAiSessionModel', sessionId, model ),
	setAiSessionSiteAgent: ( sessionId, selection ) =>
		ipcRendererInvoke( 'setAiSessionSiteAgent', sessionId, selection ),
	setAiSessionSiteAgentModel: ( sessionId, model ) =>
		ipcRendererInvoke( 'setAiSessionSiteAgentModel', sessionId, model ),
	setAiSessionProvider: ( sessionId, provider, model, thinking ) =>
		ipcRendererInvoke( 'setAiSessionProvider', sessionId, provider, model, thinking ),
	setAiSessionThinking: ( sessionId, model, thinking ) =>
		ipcRendererInvoke( 'setAiSessionThinking', sessionId, model, thinking ),
	steerAiAgentRun: ( ...args ) => ipcRendererInvoke( 'steerAiAgentRun', ...args ),
	interruptAiAgentRun: ( runId ) => ipcRendererInvoke( 'interruptAiAgentRun', runId ),
	answerAiAgentQuestion: ( ...args ) => ipcRendererInvoke( 'answerAiAgentQuestion', ...args ),
	answerAiAgentUiRequest: ( ...args ) => ipcRendererInvoke( 'answerAiAgentUiRequest', ...args ),
	sendFeedback: ( feedback ) => ipcRendererInvoke( 'sendFeedback', feedback ),
	openTerminal: ( siteId, size ) => ipcRendererInvoke( 'openTerminal', siteId, size ),
	getTerminalSnapshot: ( id ) => ipcRendererInvoke( 'getTerminalSnapshot', id ),
	writeTerminal: ( id, data ) => ipcRendererSend( 'writeTerminal', id, data ),
	resizeTerminal: ( id, cols, rows ) => ipcRendererSend( 'resizeTerminal', id, cols, rows ),
	closeTerminal: ( id ) => ipcRendererInvoke( 'closeTerminal', id ),
	getTerminalLook: () => ipcRendererInvoke( 'getTerminalLook' ),
};

contextBridge.exposeInMainWorld( 'ipcApi', api );

const subscribe = < T extends keyof IpcEvents >(
	channel: T,
	listener: ( event: IpcRendererEvent, ...args: IpcEvents[ T ] ) => void
) => {
	function wrappedListener( event: IpcRendererEvent, ...args: any[] ) {
		listener( event, ...( args as IpcEvents[ T ] ) );
	}

	ipcRenderer.on( channel, wrappedListener );

	return () => {
		ipcRenderer.off( channel, wrappedListener );
	};
};

declare global {
	interface Window {
		ipcListener: {
			subscribe: typeof subscribe;
		};
	}
}

contextBridge.exposeInMainWorld( 'ipcListener', { subscribe } );

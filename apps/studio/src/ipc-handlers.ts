import {
	branchSession,
	createHydratedAiSession,
	listHydratedAiSessions,
	loadHydratedAiSession,
	readChatQueues,
	searchSessionMessages,
	setSessionSiteAgent,
	setSessionSiteAgentModel,
	updateHydratedAiSessionMetadata,
	writeChatQueue,
} from '@studio/agent/node/sessions/manage';
import { validateReplyReference } from '@studio/agent/protocol/reply-reference';
import { exec, execFile, ExecOptions } from 'child_process';
import {
	BrowserWindow,
	app,
	clipboard,
	dialog,
	shell,
	webContents,
	type IpcMainInvokeEvent,
	type OpenDialogOptions,
	SaveDialogOptions,
} from 'electron';
import fs from 'fs';
import fsPromises from 'fs/promises';
import nodePath from 'path';
import * as Sentry from '@sentry/electron/main';
import { recordAnnotationSubmitted } from '@studio/agent/node/annotation-tracks';
import {
	getGlobalInstructionsEnabled as readGlobalInstructionsEnabled,
	setGlobalInstructionsEnabled as writeGlobalInstructionsEnabled,
} from '@studio/agent/node/global-instructions';
import { resolveLocalMediaFile } from '@studio/agent/node/local-media';
import { appendModelChangeEntry, appendStudioEntry } from '@studio/agent/node/sessions/store';
import { validateStudioChatFiles } from '@studio/agent/protocol/chat-files';
import {
	STUDIO_CHAT_IMAGE_MIME_TYPES,
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	validateStudioChatImages,
} from '@studio/agent/protocol/chat-images';
import { RESERVED_SKILL_NAMES } from '@studio/agent/protocol/reserved-skill-names';
import { expandSkillCommandPrompt } from '@studio/agent/protocol/slash-commands';
import { THINKING_SETTINGS, type ThinkingSetting } from '@studio/agent/protocol/thinking';
import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import { type Blueprint } from '@studio/blueprints';
import { readBlueprintPreview } from '@studio/blueprints/node';
import { DEBUG_LOG_RELATIVE_PATH, PROTOCOL_PREFIX } from '@studio/common/constants';
import {
	createSiteSkill,
	getSiteSkillDetails,
	updateSiteSkill,
	getSiteAgentFiles as readSiteAgentFiles,
	removeSiteAgentFile as deleteSiteAgentFile,
	setSiteAgentFileEnabled as writeSiteAgentFileEnabled,
	type SiteAgentFile,
	type SiteAgentFileKind,
} from '@studio/common/lib/agent-skills';
import { disconnectProvider } from '@studio/common/lib/ai-settings';
import { readAuthToken } from '@studio/common/lib/auth-token';
import {
	getAuthTracksProps,
	onboardingAnalyticsSchema,
	type OnboardingAnalytics,
	type AuthAnalytics,
} from '@studio/common/lib/auth-tracks';
import { SITE_EVENTS, type SiteListItem } from '@studio/common/lib/cli-events';
import { CliCommandError } from '@studio/common/lib/cli-process';
import { downloadImage } from '@studio/common/lib/download-image';
import type { StudioFeedback } from '@studio/common/lib/feedback';
import {
	calculateDirectorySizeForArchive,
	isWordPressDirectory,
	arePathsEqual,
	isEmptyDir,
	pathExists,
	readLastLines,
} from '@studio/common/lib/fs-utils';
import { generateNumberedName, generateSiteName } from '@studio/common/lib/generate-site-name';
import { getWordPressVersion } from '@studio/common/lib/get-wordpress-version';
import {
	createGlobalSkill,
	getGlobalSkillDetails,
	updateGlobalSkill,
	getGlobalSkillDirectory,
	getGlobalSkills as readGlobalSkills,
	removeGlobalSkill as deleteGlobalSkill,
	setGlobalSkillEnabled as writeGlobalSkillEnabled,
	type GlobalSkill,
	type GlobalSkillSource,
} from '@studio/common/lib/global-skills';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { isMultisite } from '@studio/common/lib/is-multisite';
import { isTracksEventName } from '@studio/common/lib/record-tracks-event';
import {
	ROOT_CA_CERT_PATH,
	hasUntrustedRootCA,
	trustRootCA,
} from '@studio/common/lib/root-ca-trust';
import { sanitizeFolderName } from '@studio/common/lib/sanitize-folder-name';
import { isSitePreviewPath, readSitePreview } from '@studio/common/lib/site-preview-cache';
import { resolveSiteTracksEventProps } from '@studio/common/lib/site-tracks';
import { type SkillDetails, type SkillDraft } from '@studio/common/lib/skill-draft';
import {
	getLocalFileSize,
	listLocalFileTree as listSiteFileTree,
} from '@studio/common/lib/sync/local-file-tree';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import { createUploadPath } from '@studio/common/lib/uploads';
import {
	getVoiceInputStatus as readVoiceInputStatus,
	prepareVoiceInput as downloadVoiceInputModel,
	transcribeVoiceInput as transcribeVoiceInputSamples,
} from '@studio/common/lib/voice-input';
import type { SpeechModelId, VoiceInputStatus } from '@studio/common/lib/voice-input-format';
import { getStudioUserAgent } from '@studio/common/lib/user-agent';
import { supportedEditorConfig, SupportedEditor } from '@studio/common/lib/user-settings/editor';
import {
	readOnboardingCompleted,
	readUsageNoticePending,
	writeOnboardingCompleted,
	writeUsageNoticeSeen,
} from '@studio/common/lib/user-settings/onboarding';
import { openSiteInBrowser } from '@studio/common/lib/user-settings/open-browser';
import {
	closePortHolder as closePortHolderProcess,
	type PortConflictResult,
} from '@studio/common/lib/port-holder';
import { openLinuxTerminal } from '@studio/common/lib/user-settings/open-linux-terminal';
import { openMacosTerminal } from '@studio/common/lib/user-settings/open-macos-terminal';
import { getSiteBrowserUrl } from '@studio/common/lib/user-settings/site-browser-url';
import { readPreferredTerminal } from '@studio/common/lib/user-settings/user-preferences';
import { undoSessionImage } from '@studio/common/sites/gallery-edit';
import {
	automationChangeSchema,
	changeOrganizationAutomation as changeAutomation,
	deleteOrganizationBot as deleteBot,
	getOrganizationAutomations as listAutomations,
	moveOrganizationBot as moveBot,
	getOrganizationBots as listOrganizationBots,
	getOrganizationChatMembers as organizationChatMembers,
	chatMembersInputSchema,
	type ChatMembersInput,
	saveOrganizationBot as saveBot,
	type Automation,
	type AutomationChange,
	type BotChange,
	type ListedBot,
	runOrganizationKnowledgeRequest,
} from '@studio/common/sites/organization-bots';
import type { KnowledgeRequest } from '@studio/common/sites/knowledge';
import {
	getOrganizationChannels as listOrganizationChannels,
	changeOrganizationChannel as changeChannel,
	organizationChannelChangeSchema,
	type OrganizationChannelChange,
} from '@studio/common/sites/organization-channels';
import { getProcessManagerHome, getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { readBlueprintSource } from '@studio/common/sites/blueprint-source';
import { getSiteEditOptions } from '@studio/common/sites/edit';
import { prefetchBlueprintPackages as prefetchBlueprintPackagesViaCli } from '@studio/common/sites/blueprint-prefetch';
import {
	copySite as copySiteViaCli,
	deleteSite as deleteSiteViaCli,
	PortConflictError,
	SiteStartRefusedError,
	startSite,
	stopSite,
} from '@studio/common/sites/lifecycle';
import {
	setSiteFrontendAdminBar as writeSiteFrontendAdminBar,
	updateSiteMetadata,
} from '@studio/common/sites/metadata';
import {
	designFixesSchema,
	fixSiteDesign,
	readSiteDesign,
	type SiteDesign,
} from '@studio/common/sites/site-design';
import {
	ensureSiteEmailDirectory,
	listSiteEmails,
	readSiteEmail,
	type SiteEmail,
	type SiteEmailSummary,
} from '@studio/common/sites/site-email';
import { readSiteAbilities, type ListedSiteAbility } from '@studio/common/sites/site-abilities';
import { readSiteAgents } from '@studio/common/sites/site-agents';
import { siteStyles } from '@studio/common/sites/site-identity';
import { readSite, readSitePath, readSitePaths } from '@studio/common/sites/site-path';
import { readSiteSource, type SiteSourceFile } from '@studio/common/sites/site-source';
import {
	findAiModel,
	servesAiModel,
	normalizeProviderId,
	toStoredProviderId,
	type SiteAgent,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { getSignInUrl } from '@studio/providers/wpcom';
import { __ } from '@wordpress/i18n';
import { TITLEBAR_HEIGHT, MACOS_TRAFFIC_LIGHT_POSITION } from 'src/constants';
import { sendIpcEventToRenderer } from 'src/ipc-utils';
import { setPendingAuthContext, takePendingAuthContext } from 'src/lib/auth-tracks-context';
import { bumpStat, getBlueprintMetric, StatsGroup } from 'src/lib/bump-stats';
import { markDeeplinkListener } from 'src/lib/deeplink';
import { extractErrorFromProcessManagerLogs } from 'src/lib/error-formatting';
import { getUserLocaleWithFallback } from 'src/lib/locale-node';
import { setSentryWpcomUserIdMain } from 'src/lib/main-sentry-utils';
import * as oauthClient from 'src/lib/oauth';
import {
	isPhpUserError,
	parsePhpError,
	startErrorRecovery,
	stopErrorRecovery,
} from 'src/lib/php-error-recovery';
import { getOwnedWebviewContents } from 'src/lib/preview-browser';
import { getAiInstructionsPath } from 'src/lib/server-files-paths';
import { openLiveSiteAddress } from 'src/modules/sync/lib/preview-session';
import { parseWebUrl, shellOpenExternalWrapper } from 'src/lib/shell-open-external-wrapper';
import { getSite, getSites } from 'src/lib/sites';
import {
	recordTracksEvent,
	TRACKS_EVENTS,
	type TracksAuthSource,
	type TracksChannel,
	type TracksSiteCreateFlowType,
	type TracksUiVersion,
} from 'src/lib/tracks';
import { getLogsFilePath } from 'src/logging';
import {
	getMainWindow,
	getTitleBarOverlayOptions,
	setAgenticControlsSurface,
	type WindowControlsSurface,
} from 'src/main-window';
import { popupMenu, setupMenu } from 'src/menu';
import {
	answerAgentRun,
	answerAgentUiRequest,
	steerAgentRun,
	interruptAgentRun,
	listActiveAgentRuns,
	startAgentRun,
} from 'src/modules/ai-agent/run-manager';
import { createSiteViaCli } from 'src/modules/cli/lib/cli-site-creator';
import { editSiteViaCli } from 'src/modules/cli/lib/cli-site-editor';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';
import { isStudioCliInstalled } from 'src/modules/cli/lib/ipc-handlers';
import { STABLE_BIN_DIR_PATH } from 'src/modules/cli/lib/windows-installation-manager';
import { getDefaultSiteDirectory } from 'src/modules/user-settings/lib/ipc-handlers';
import { linuxFindEditorPath } from 'src/modules/user-settings/lib/linux-editor-path';
import { winFindEditorPath } from 'src/modules/user-settings/lib/win-editor-path';
import { getSiteThumbnailPath } from 'src/storage/paths';
import { captureSiteThumbnail } from './lib/capture-site-thumbnail';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { UiControlResult } from '@studio/agent/protocol/ui-control';
import type {
	AiSessionMetadata,
	ChatQueue,
	AiSessionSummary,
	LoadedAiSession,
	RemoteSessionSite,
	SiteAgentSelection,
} from '@studio/agent/protocol/sessions/types';
import type { RawDirectoryEntry } from '@studio/common/types/sync-tree';

export {
	isStudioCliInstalled,
	isStudioCliExternallyManaged,
	installStudioCli,
	uninstallStudioCli,
} from 'src/modules/cli/lib/ipc-handlers';

export {
	getSitePublishStatus,
	cancelSyncOperation,
	connectLiveSite,
	openLivePreview,
	signInLivePreview,
	getSiteCreationVisibility,
	getSiteConversation,
	getSiteVisibility,
	listConversationAgents,
	listSiteConversations,
	sendSiteConversationMessage,
	setSiteVisibility,
	addRemoteSite,
	connectRemoteSite,
	removeRemoteSite,
	resolveRemoteSite,
	runSitesAction,
	createRemoteSite,
	disconnectRemoteSite,
	getRemoteBackupId,
	getRemoteSites,
	hasSignedOutConnections,
	listAccountSites,
	activateRemoteSite,
	listRemoteBackupFiles,
	pullSite,
	pushSite,
} from 'src/modules/sync/lib/ipc-handlers';

export {
	createCheckpoint,
	deleteAllCheckpoints,
	deleteCheckpoint,
	getCheckpoints,
	getServerCheckpoints,
	restoreServerCheckpoint,
	getCheckpointStorage,
	restoreCheckpoint,
	setSiteCheckpointsEnabled,
} from 'src/modules/checkpoints/lib/ipc-handlers';

export {
	deleteAllSnapshots,
	deletePreviewSite,
	fetchSnapshots,
	getPreviewStatus,
	publishPreviewSite,
	renamePreviewSite,
} from 'src/modules/preview-site/lib/ipc-handlers';

export {
	connectAgentApp,
	getAboutYou,
	getAgentApps,
	getAiSettings,
	getGlobalAgentInstructions,
	getInstalledAppsAndTerminals,
	getOnboardingHints,
	getUserPreferences,
	getWapuuScore,
	connectAiProvider,
	disconnectAiProvider,
	listAiProviderModels,
	selectAiProviderModels,
	startProviderConnect,
	cancelProviderConnect,
	saveAboutYou,
	saveGlobalAgentInstructions,
	saveOnboardingHints,
	saveWapuuScore,
	setAiProvider,
	setImageProvider,
	setUserPreferences,
} from 'src/modules/user-settings/lib/ipc-handlers';

export { notifySiteMentions } from 'src/lib/site-mention-notifications';
export { importSite, exportSite } from 'src/modules/import-export/lib/ipc-handlers';

export {
	openTerminal,
	getTerminalSnapshot,
	writeTerminal,
	resizeTerminal,
	closeTerminal,
	getTerminalLook,
} from 'src/modules/terminal/terminals';

export async function recordAnalyticsEvent(
	_event: IpcMainInvokeEvent,
	// Typed `string` because this crosses the IPC boundary from the (untrusted) renderer; validated
	// against the known event names below before recording.
	eventName: string,
	props: Record< string, string | number | boolean | undefined > & {
		channel?: TracksChannel;
		ui_version?: TracksUiVersion;
	} = {},
	siteId?: string
): Promise< void > {
	if ( ! isTracksEventName( eventName ) ) {
		console.warn( `Ignoring unknown analytics event name: ${ eventName }` );
		return;
	}
	await recordTracksEvent(
		eventName,
		await resolveSiteTracksEventProps( eventName, props, siteId )
	);
}

export async function listAiSessions( _event: IpcMainInvokeEvent ): Promise< AiSessionSummary[] > {
	return listHydratedAiSessions( getSessionsDirectory() );
}

const messageSearches = new Map< string, AbortController >();

export async function searchAiSessionMessages(
	event: IpcMainInvokeEvent,
	query: string,
	sessionIds: string[],
	requestId: string
) {
	const key = `${ event.sender.id }:${ requestId }`;
	messageSearches.get( key )?.abort();
	const controller = new AbortController();
	messageSearches.set( key, controller );
	try {
		return await searchSessionMessages(
			getSessionsDirectory(),
			query,
			sessionIds,
			controller.signal
		);
	} finally {
		if ( messageSearches.get( key ) === controller ) messageSearches.delete( key );
	}
}

export function cancelAiSessionMessageSearch( event: IpcMainInvokeEvent, requestId: string ) {
	messageSearches.get( `${ event.sender.id }:${ requestId }` )?.abort();
}

export async function loadAiSession(
	_event: IpcMainInvokeEvent,
	sessionIdOrPrefix: string
): Promise< LoadedAiSession > {
	return loadHydratedAiSession( getSessionsDirectory(), sessionIdOrPrefix );
}

export async function listAiSessionQueues( _event: IpcMainInvokeEvent ): Promise< ChatQueue[] > {
	return readChatQueues( getSessionsDirectory() );
}

export async function saveAiSessionQueue(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	queue: Omit< ChatQueue, 'sessionId' >
): Promise< void > {
	await writeChatQueue( getSessionsDirectory(), sessionId, queue );
}

export async function undoGalleryEdit( _event: IpcMainInvokeEvent, sessionId: string, id: string ) {
	if ( listActiveAgentRuns().some( ( run ) => run.sessionId === sessionId ) ) return false;
	return undoSessionImage( executeCliCommand, sessionId, id );
}

export async function branchAiSession(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	entryId: string
): Promise< AiSessionSummary > {
	return branchSession( getSessionsDirectory(), sessionId, entryId );
}

export async function createAiSession(
	_event: IpcMainInvokeEvent,
	siteId?: string,
	remoteSite?: RemoteSessionSite,
	channelId?: string,
	isChannelMain?: boolean
): Promise< AiSessionSummary > {
	const sessionsRoot = getSessionsDirectory();
	const site = siteId ? await readSite( siteId ) : undefined;
	if ( siteId && ! site ) {
		throw new Error( `Site not found: ${ siteId }` );
	}

	const summary = await createHydratedAiSession( sessionsRoot, {
		site: site ? { id: site.id, name: site.name, path: site.path } : undefined,
		remoteSite,
		channelId,
		isChannelMain,
	} );

	// Fires from Main, not the CLI: sessions are created in-process.
	// `studio ui` emits the same event from its own session route.
	await recordTracksEvent( TRACKS_EVENTS.CODE_SESSION_CREATED, {
		...getAiTracksIdentity( summary.id ),
		has_site: Boolean( site || remoteSite ),
	} );

	return summary;
}

export async function updateAiSessionMetadata(
	_event: IpcMainInvokeEvent,
	sessionIdOrPrefix: string,
	patch: AiSessionMetadata
): Promise< AiSessionSummary > {
	return updateHydratedAiSessionMetadata( getSessionsDirectory(), sessionIdOrPrefix, patch );
}

export async function continueAiSession(
	event: IpcMainInvokeEvent,
	sessionId: string,
	prompt: string,
	options: {
		turnId?: string;
		reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
		displayMessage?: string;
		images?: StudioChatImage[];
		files?: StudioChatFileAttachment[];
		visualAnnotations?: unknown;
		threadEntryId?: string;
	} = {}
): Promise< { runId: string; sessionId?: string } > {
	const images = validateStudioChatImages( options.images );
	const files = validateStudioChatFiles( options.files );
	const visualAnnotations = validateStudioVisualAnnotations( options.visualAnnotations, images );
	const result = await startAgentRun( {
		sessionId,
		threadEntryId: options.threadEntryId,
		prompt: expandSkillCommandPrompt( prompt ),
		turnId: options.turnId,
		reply: validateReplyReference( options.reply ),
		displayMessage: options.displayMessage,
		images,
		files,
		visualAnnotations,
		webContents: event.sender,
	} );
	void recordAnnotationSubmitted( {
		annotationCount: visualAnnotations?.length ?? 0,
		sessionsRoot: getSessionsDirectory(),
		sessionId: result.sessionId ?? sessionId,
		record: recordTracksEvent,
	} );
	return result;
}

export async function listActiveAiAgentRuns(
	_event: IpcMainInvokeEvent
): Promise< ActiveAgentRun[] > {
	return listActiveAgentRuns();
}

export async function setAiSessionModel(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	model: string
): Promise< void > {
	if ( ! findAiModel( model ) ) {
		throw new Error( `Unknown AI model: ${ model }` );
	}
	await appendModelChangeEntry( getSessionsDirectory(), sessionId, '', model );
}

export async function setAiSessionSiteAgent(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	selection: SiteAgentSelection
): Promise< void > {
	await setSessionSiteAgent( getSessionsDirectory(), sessionId, selection );
}

export async function setAiSessionSiteAgentModel(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	model: string
): Promise< void > {
	await setSessionSiteAgentModel( getSessionsDirectory(), sessionId, model );
}

export async function setAiSessionProvider(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	requested: string,
	model: string,
	thinking?: ThinkingSetting
): Promise< void > {
	const provider = normalizeProviderId( requested );
	if ( ! provider ) {
		throw new Error( `Unknown AI provider: ${ requested }` );
	}
	if ( ! servesAiModel( provider, model ) ) {
		throw new Error( `Model ${ model } is not served by provider ${ provider }` );
	}
	if ( thinking !== undefined && ! THINKING_SETTINGS.includes( thinking ) ) {
		throw new Error( `Unknown thinking level: ${ thinking }` );
	}
	await appendStudioEntry( getSessionsDirectory(), sessionId, 'studio.session_context', {
		provider: toStoredProviderId( provider ),
		model,
		thinking,
	} );
}

export async function setAiSessionThinking(
	_event: IpcMainInvokeEvent,
	sessionId: string,
	model: string,
	thinking: ThinkingSetting
): Promise< void > {
	if ( ! findAiModel( model ) ) {
		throw new Error( `Unknown AI model: ${ model }` );
	}
	if ( ! THINKING_SETTINGS.includes( thinking ) ) {
		throw new Error( `Unknown thinking level: ${ thinking }` );
	}
	await appendStudioEntry( getSessionsDirectory(), sessionId, 'studio.session_context', {
		model,
		thinking,
	} );
}

export async function steerAiAgentRun(
	_event: IpcMainInvokeEvent,
	runId: string,
	id: string,
	payload: import('@studio/agent/protocol/chat-images').StudioAiSessionInputPayload
): Promise< boolean > {
	return steerAgentRun( runId, id, payload );
}

export async function interruptAiAgentRun(
	_event: IpcMainInvokeEvent,
	runId: string
): Promise< void > {
	interruptAgentRun( runId );
}

export async function answerAiAgentQuestion(
	_event: IpcMainInvokeEvent,
	runId: string,
	answers: Record< string, string >,
	questionRequestId?: string
): Promise< void > {
	answerAgentRun( runId, answers, questionRequestId );
}

export async function answerAiAgentUiRequest(
	_event: IpcMainInvokeEvent,
	runId: string,
	requestId: string,
	result: UiControlResult
): Promise< void > {
	answerAgentUiRequest( runId, requestId, result );
}

export async function getGlobalSkills( _event: IpcMainInvokeEvent ): Promise< GlobalSkill[] > {
	return readGlobalSkills();
}

export async function setGlobalSkillEnabled(
	_event: IpcMainInvokeEvent,
	source: GlobalSkillSource,
	id: string,
	enabled: boolean
): Promise< void > {
	await writeGlobalSkillEnabled( source, id, enabled );
}

export async function removeGlobalSkill( _event: IpcMainInvokeEvent, id: string ): Promise< void > {
	await deleteGlobalSkill( id );
}

export async function openGlobalSkill(
	_event: IpcMainInvokeEvent,
	source: GlobalSkillSource,
	id: string
): Promise< void > {
	await shell.openPath( await getGlobalSkillDirectory( source, id ) );
}

// A skill of the user's, made and changed in the app: one site's when `siteId` is set,
// otherwise one of Studio's for all sites.
export async function createSkill(
	_event: IpcMainInvokeEvent,
	siteId: string | null,
	draft: SkillDraft
): Promise< string > {
	return siteId
		? createSiteSkill( await requireSitePath( siteId ), draft, RESERVED_SKILL_NAMES )
		: createGlobalSkill( draft, RESERVED_SKILL_NAMES );
}

export async function getSkill(
	_event: IpcMainInvokeEvent,
	siteId: string | null,
	id: string
): Promise< SkillDetails > {
	return siteId
		? getSiteSkillDetails( await requireSitePath( siteId ), id )
		: getGlobalSkillDetails( id );
}

export async function updateSkill(
	_event: IpcMainInvokeEvent,
	siteId: string | null,
	id: string,
	draft: SkillDraft
): Promise< string > {
	return siteId
		? updateSiteSkill( await requireSitePath( siteId ), id, draft, RESERVED_SKILL_NAMES )
		: updateGlobalSkill( id, draft, RESERVED_SKILL_NAMES );
}

export async function getOrganizationBots( _event: IpcMainInvokeEvent ): Promise< ListedBot[] > {
	return listOrganizationBots( executeCliCommand );
}

export async function getOrganizationChannels( _event: IpcMainInvokeEvent ) {
	return listOrganizationChannels();
}

export async function changeOrganizationChannel(
	_event: IpcMainInvokeEvent,
	change: OrganizationChannelChange
) {
	return changeChannel( executeCliCommand, organizationChannelChangeSchema.parse( change ) );
}

export async function getOrganizationChatMembers(
	_event: IpcMainInvokeEvent,
	input: ChatMembersInput
) {
	return organizationChatMembers( executeCliCommand, chatMembersInputSchema.parse( input ) );
}

export async function saveOrganizationBot(
	_event: IpcMainInvokeEvent,
	draft: BotChange
): Promise< ListedBot[] > {
	return saveBot( executeCliCommand, draft );
}

export async function deleteOrganizationBot(
	_event: IpcMainInvokeEvent,
	id: string
): Promise< ListedBot[] > {
	return deleteBot( executeCliCommand, id );
}

export async function requestKnowledge( _event: IpcMainInvokeEvent, request: KnowledgeRequest ) {
	return runOrganizationKnowledgeRequest( executeCliCommand, request );
}

export async function getOrganizationAutomations(
	_event: IpcMainInvokeEvent
): Promise< Automation[] > {
	return listAutomations();
}

export async function changeOrganizationAutomation(
	_event: IpcMainInvokeEvent,
	change: AutomationChange
): Promise< Automation[] > {
	return changeAutomation( executeCliCommand, automationChangeSchema.parse( change ) );
}

export async function moveOrganizationBot(
	_event: IpcMainInvokeEvent,
	id: string,
	site: string
): Promise< ListedBot[] > {
	return moveBot( executeCliCommand, id, site );
}

export async function getSiteAgentFiles(
	_event: IpcMainInvokeEvent,
	siteId: string,
	kind: SiteAgentFileKind
): Promise< SiteAgentFile[] > {
	return readSiteAgentFiles( await requireSitePath( siteId ), kind );
}

export async function setSiteAgentFileEnabled(
	_event: IpcMainInvokeEvent,
	siteId: string,
	kind: SiteAgentFileKind,
	id: string,
	enabled: boolean
): Promise< void > {
	await writeSiteAgentFileEnabled(
		await requireSitePath( siteId ),
		getAiInstructionsPath(),
		kind,
		id,
		enabled
	);
}

export async function removeSiteAgentFile(
	_event: IpcMainInvokeEvent,
	siteId: string,
	kind: SiteAgentFileKind,
	id: string
): Promise< void > {
	await deleteSiteAgentFile( await requireSitePath( siteId ), kind, id );
}

export async function getGlobalInstructionsEnabled(): Promise< boolean > {
	return readGlobalInstructionsEnabled();
}

export async function setGlobalInstructionsEnabled(
	_event: IpcMainInvokeEvent,
	enabled: boolean
): Promise< void > {
	await writeGlobalInstructionsEnabled( enabled );
}

const DEBUG_LOG_MAX_LINES = 50;

function readWordPressDebugLog( sitePath: string ): string[] | undefined {
	const debugLogPath = nodePath.join( sitePath, DEBUG_LOG_RELATIVE_PATH );
	return readLastLines( debugLogPath, DEBUG_LOG_MAX_LINES );
}

function findMostRecentLog( logsDir: string, prefix: string, suffix: string ): string | undefined {
	try {
		const files = fs.readdirSync( logsDir );
		const matching = files
			.filter( ( f ) => f.startsWith( prefix ) && f.endsWith( suffix ) )
			.sort()
			.reverse();
		return matching.length > 0 ? nodePath.join( logsDir, matching[ 0 ] ) : undefined;
	} catch {
		return undefined;
	}
}

function readProcessManagerLogs( siteId: string ): { stdout?: string[]; stderr?: string[] } {
	const logsDir = nodePath.join( getProcessManagerHome(), 'logs' );
	const prefix = `studio-site-${ siteId }`;
	const stdoutPath = findMostRecentLog( logsDir, `${ prefix }-out-`, '.log' );
	const stderrPath = findMostRecentLog( logsDir, `${ prefix }-error-`, '.log' );

	return {
		stdout: stdoutPath ? readLastLines( stdoutPath, DEBUG_LOG_MAX_LINES ) : undefined,
		stderr: stderrPath ? readLastLines( stderrPath, DEBUG_LOG_MAX_LINES ) : undefined,
	};
}

export async function getSiteDetails( _event: IpcMainInvokeEvent ): Promise< SiteDetails[] > {
	return getSites();
}

export async function setSiteFrontendAdminBar(
	_event: IpcMainInvokeEvent,
	siteId: string,
	hidden: boolean | null
): Promise< void > {
	await writeSiteFrontendAdminBar( siteId, hidden );
}

export async function createSite(
	event: IpcMainInvokeEvent,
	path: string,
	config: {
		siteName?: string;
		wpVersion?: string;
		customDomain?: string;
		enableHttps?: boolean;
		siteId?: string;
		phpVersion?: string;
		fileAccess?: SiteFileAccess;
		// What `studio create --blueprint` accepts, or a Blueprint itself.
		blueprint?: string | Blueprint;
		blueprintSlug?: string;
		// A static site folder or URL for `studio create --from`.
		staticImportSource?: string;
		adminUsername?: string;
		adminPassword?: string;
		adminEmail?: string;
		noStart?: boolean;
		flowType?: TracksSiteCreateFlowType;
	} = {}
): Promise< SiteDetails > {
	const {
		siteName,
		wpVersion,
		customDomain,
		enableHttps,
		siteId: providedSiteId,
		blueprint,
		staticImportSource,
		phpVersion,
		fileAccess,
		adminUsername,
		adminPassword,
		adminEmail,
		noStart = false,
		flowType,
	} = config;

	const siteId = providedSiteId || crypto.randomUUID();

	const librarySlug = config.blueprintSlug ?? blueprint;
	const metric = getBlueprintMetric(
		typeof librarySlug === 'string' && /^[\w-]+$/.test( librarySlug )
			? librarySlug
			: blueprint
			? 'file:'
			: undefined
	);
	bumpStat( StatsGroup.STUDIO_SITE_CREATE, metric );

	try {
		const site = await createSiteViaCli( {
			path,
			name: siteName,
			wpVersion,
			phpVersion,
			fileAccess,
			customDomain,
			enableHttps,
			siteId,
			blueprint: staticImportSource ? undefined : blueprint,
			staticImportSource,
			adminUsername,
			adminPassword,
			adminEmail,
			noStart,
			flowType,
		} );

		return site;
	} catch ( error ) {
		const contexts: Record< string, Record< string, unknown > > = {
			site: {
				hasBlueprint: !! blueprint,
				hasStaticImportSource: !! staticImportSource,
				wpVersion,
				phpVersion,
				hasCustomDomain: !! customDomain,
				httpsEnabled: !! enableHttps,
			},
		};

		const debugLog = readWordPressDebugLog( path );
		if ( debugLog && debugLog.length > 0 ) {
			contexts.debugLog = { entries: debugLog };
		}

		const processManagerLogs = readProcessManagerLogs( siteId );
		if ( processManagerLogs.stdout && processManagerLogs.stdout.length > 0 ) {
			contexts.processLogs = { entries: processManagerLogs.stdout };
		}
		if ( processManagerLogs.stderr && processManagerLogs.stderr.length > 0 ) {
			contexts.processErrors = { entries: processManagerLogs.stderr };
		}

		Sentry.captureException( error, {
			tags: {
				provider: 'cli',
			},
			contexts,
		} );

		// An expected failure's message already says what to do, and the logs only have the raw error.
		if ( error instanceof CliCommandError && error.expected && error.lastErrorMessage ) {
			throw new Error( error.lastErrorMessage );
		}

		// If the error message is generic, try to surface a more useful message from
		// the process manager logs. The detailed error is often captured in stdout
		// (e.g. Blueprint execution errors).
		const logErrorMessage = extractErrorFromProcessManagerLogs( processManagerLogs );
		if ( logErrorMessage ) {
			throw new Error( logErrorMessage );
		}

		throw error instanceof CliCommandError && error.lastErrorMessage
			? new Error( error.lastErrorMessage )
			: error;
	}
}

// Update a site's details (name, custom domain, PHP version, etc) with the `site set` CLI command.
export async function updateSite(
	event: IpcMainInvokeEvent,
	updatedSite: SiteDetails,
	wpVersion?: string,
	port?: number
): Promise< void > {
	const site = await getSite( updatedSite.id );
	if ( ! site ) {
		throw new Error( `Site not found: ${ updatedSite.id }` );
	}

	const options = getSiteEditOptions( site, updatedSite, wpVersion, port );
	if ( Object.keys( options ).length > 2 ) {
		await editSiteViaCli( options );
	}
}

// Resolves with the started site, or nothing when an error page is served instead.
export async function startServer(
	event: IpcMainInvokeEvent,
	id: string
): Promise< SiteListItem | PortConflictResult | undefined > {
	// Starting only needs the path, which the config file has; the CLI's full details wait for a failure.
	const site = await readSite( id );
	if ( ! site ) {
		throw new Error( `Site not found: ${ id }` );
	}

	// Release the port held by any active PHP-error recovery before (re)starting the real server,
	// otherwise the recovery error server still bound to the site's port causes EADDRINUSE.
	await stopErrorRecovery( id );

	const start = () => startSite( executeCliCommand, site.path, site.id );
	try {
		console.log( `Starting server for '${ site.name }'` );
		const started = await start();
		console.log( `Server started for '${ site.name }'` );
		return started;
	} catch ( error ) {
		// Too many running sites, a WordPress update or another operation on the site: expected, not a
		// bug, and not the user's PHP either — skip Sentry and the error page
		if ( error instanceof PortConflictError ) {
			return error.result;
		}
		if ( error instanceof SiteStartRefusedError ) {
			throw error;
		}

		const details = await getSite( id ).catch( () => undefined );
		// The CLI now owns recovery for a failed WordPress bootstrap. If it already
		// left a recovery listener on the site port, don't bind a second one.
		if ( details?.state === 'recovery' ) {
			return details;
		}

		// A fatal error in the user's own PHP (theme/plugin) code stops WordPress from booting.
		// Rather than failing the start, serve the parsed PHP error on the site's port and watch for
		// the fix so the site self-recovers. This is user code, not a Studio bug, so skip Sentry.
		if ( details && isPhpUserError( error ) ) {
			const processManagerLogs = readProcessManagerLogs( id );
			const logContent = [
				...( processManagerLogs.stdout ?? [] ),
				...( processManagerLogs.stderr ?? [] ),
			].join( '\n' );
			const errorMessage = parsePhpError( logContent );

			try {
				const reportRecoveryState = ( running: boolean ) =>
					// Without the site's details, so the renderer refetches the list, where
					// `getSites` gives the error page's URL while recovery is active.
					sendIpcEventToRenderer( 'site-event', {
						event: SITE_EVENTS.UPDATED,
						siteId: id,
						running,
					} );
				await startErrorRecovery(
					details,
					errorMessage,
					readProcessManagerLogs,
					start,
					reportRecoveryState
				);
				console.log( `[PHP Recovery - ${ id }] Serving PHP error page on port ${ details.port }` );
				const url = `http://localhost:${ details.port }`;
				void reportRecoveryState( true );
				// Refresh the thumbnail so it shows the error page instead of a stale capture.
				void captureSiteThumbnail( { id, url } );
				return;
			} catch ( recoveryError ) {
				console.error( `[PHP Recovery - ${ id }] Failed to start recovery:`, recoveryError );
				// Fall through to report the original error.
			}
		}

		const contexts: Record< string, Record< string, unknown > > = {
			server: {
				running: details?.running,
				phpVersion: details?.phpVersion,
				port: details?.port,
				hasCustomDomain: !! details?.customDomain,
				httpsEnabled: !! details?.enableHttps,
			},
		};

		const debugLog = readWordPressDebugLog( site.path );
		if ( debugLog && debugLog.length > 0 ) {
			contexts.debugLog = { entries: debugLog };
		}

		const processManagerLogs = readProcessManagerLogs( id );
		if ( processManagerLogs.stdout && processManagerLogs.stdout.length > 0 ) {
			contexts.processLogs = { entries: processManagerLogs.stdout };
		}
		if ( processManagerLogs.stderr && processManagerLogs.stderr.length > 0 ) {
			contexts.processErrors = { entries: processManagerLogs.stderr };
		}

		Sentry.captureException( error, {
			tags: {
				provider: 'cli',
			},
			contexts,
		} );

		throw error;
	}
}

export async function closePortHolder(
	_event: IpcMainInvokeEvent,
	port: number,
	pid: number
): Promise< void > {
	await closePortHolderProcess( port, pid );
}

export async function stopServer(
	event: IpcMainInvokeEvent,
	id: string
): Promise< SiteListItem | undefined > {
	const sitePath = await readSitePath( id );
	if ( ! sitePath ) {
		return;
	}

	await stopErrorRecovery( id );
	console.log( 'Stopping server with ID', id );
	try {
		return await stopSite( executeCliCommand, sitePath );
	} catch ( error ) {
		console.error( error );
	}
}

export interface FolderDialogResponse {
	file?: SiteSourceFile;
	blueprint?: Blueprint;
	path: string;
	name: string;
	isEmpty: boolean;
	isWordPress: boolean;
	isStaticSite?: boolean;
	isNameTooLong?: boolean;
}

export async function showSaveAsDialog( event: IpcMainInvokeEvent, options: SaveDialogOptions ) {
	const parentWindow = BrowserWindow.fromWebContents( event.sender );
	if ( ! parentWindow ) {
		throw new Error( `No window found for sender of showSaveAsDialog message: ${ event.frameId }` );
	}

	let defaultPath = options.defaultPath;
	if (
		typeof options.defaultPath === 'string' &&
		options.defaultPath === nodePath.basename( options.defaultPath )
	) {
		const defaultSiteDirectory = await getDefaultSiteDirectory();
		defaultPath = nodePath.join( defaultSiteDirectory, options.defaultPath );
	}
	const { canceled, filePath } = await dialog.showSaveDialog( parentWindow, {
		defaultPath,
		...options,
	} );
	if ( canceled ) {
		return '';
	}
	return filePath;
}

export async function showOpenFolderDialog(
	event: IpcMainInvokeEvent,
	title: string,
	defaultDialogPath: string,
	options?: { allowBlueprints?: boolean; allowSiteFiles?: boolean; usePath?: boolean }
): Promise< FolderDialogResponse | null > {
	const parentWindow = BrowserWindow.fromWebContents( event.sender );
	if ( ! parentWindow ) {
		throw new Error(
			`No window found for sender of showOpenFolderDialog message: ${ event.frameId }`
		);
	}
	if ( options?.usePath && ! nodePath.isAbsolute( defaultDialogPath ) ) {
		throw new Error( __( 'Enter the folder’s full path.' ) );
	}
	let selectedPath = options?.usePath
		? defaultDialogPath
		: process.env.E2E
		? process.env.E2E_OPEN_FOLDER_DIALOG
		: undefined;
	if ( ! selectedPath ) {
		const defaultPath =
			defaultDialogPath !== '' ? defaultDialogPath : await getDefaultSiteDirectory();
		let properties: OpenDialogOptions[ 'properties' ] = [ 'openDirectory', 'createDirectory' ];
		if ( options?.allowBlueprints || options?.allowSiteFiles ) {
			if ( process.platform === 'darwin' ) {
				properties.push( 'openFile' );
			} else {
				const { response } = await dialog.showMessageBox( parentWindow, {
					type: 'question',
					message: __( 'What would you like to open?' ),
					buttons: [
						__( 'Folder…' ),
						options?.allowSiteFiles ? __( 'File…' ) : __( 'Blueprint file…' ),
						__( 'Cancel' ),
					],
					defaultId: 0,
					cancelId: 2,
				} );
				if ( response === 2 ) return null;
				properties = response === 1 ? [ 'openFile' ] : [ 'openDirectory' ];
			}
		}
		const { canceled, filePaths } = await dialog.showOpenDialog( parentWindow, {
			title,
			defaultPath,
			properties,
			filters: options?.allowSiteFiles
				? [
						{
							name: __( 'Site sources' ),
							extensions: [ 'json', 'zip', 'gz', 'gzip', 'tar', 'tgz', 'wpress', 'xml' ],
						},
				  ]
				: options?.allowBlueprints
				? [ { name: __( 'Blueprints' ), extensions: [ 'json', 'zip' ] } ]
				: undefined,
		} );
		if ( canceled || ! filePaths[ 0 ] ) return null;
		selectedPath = filePaths[ 0 ];
	}
	if ( options?.allowSiteFiles ) return readSiteSource( selectedPath );
	const blueprint = options?.allowBlueprints ? await readBlueprintSource( selectedPath ) : null;
	const isEmpty = blueprint
		? false
		: await isEmptyDir( selectedPath ).catch( ( error: unknown ) => {
				if ( options?.usePath && isErrnoException( error ) && error.code === 'ENOENT' ) {
					return true;
				}
				throw error;
		  } );
	return {
		path: selectedPath,
		name: nodePath.basename( selectedPath ),
		isEmpty,
		isWordPress: blueprint ? false : isWordPressDirectory( selectedPath ),
		...( blueprint ? { blueprint } : {} ),
	};
}

export async function deleteSite( event: IpcMainInvokeEvent, id: string, deleteFiles = false ) {
	const sitePath = await readSitePath( id );
	console.log( 'Deleting site', id );
	if ( ! sitePath ) {
		throw new Error( 'Site not found.' );
	}
	return deleteSiteViaCli( executeCliCommand, sitePath, deleteFiles );
}

export async function copySite(
	event: IpcMainInvokeEvent,
	sourceSiteId: string
): Promise< SiteDetails > {
	const sourceSite = await getSite( sourceSiteId );
	if ( ! sourceSite ) {
		throw new Error( 'Source site not found.' );
	}

	const site = await copySiteViaCli( executeCliCommand, sourceSite.path );

	const sourceThumbnailPath = getSiteThumbnailPath( sourceSiteId );
	if ( fs.existsSync( sourceThumbnailPath ) ) {
		await fs.promises.copyFile( sourceThumbnailPath, getSiteThumbnailPath( site.id ) );
	}

	return site;
}

export async function authenticate(
	event: IpcMainInvokeEvent,
	isSignup = false,
	source: TracksAuthSource = 'unknown',
	analytics?: AuthAnalytics
) {
	const attempt = setPendingAuthContext( source, isSignup ? 'new' : 'existing', analytics );
	const props = getAuthTracksProps( attempt );
	void recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH_STARTED, props ).catch( () => undefined );
	try {
		const locale = await getUserLocaleWithFallback();
		const authUrl = getSignInUrl( {
			redirectUri: `${ PROTOCOL_PREFIX }://auth`,
			locale,
			state: attempt.auth_attempt_id,
			signup: isSignup,
		} );
		await shellOpenExternalWrapper( authUrl, { throwOnError: true } );
	} catch ( error ) {
		takePendingAuthContext( attempt.auth_attempt_id );
		void recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH_LAUNCH_FAILED, props ).catch(
			() => undefined
		);
		throw error;
	}
}

export async function getAuthenticationToken() {
	return oauthClient.getAuthenticationToken();
}

export async function clearAuthenticationToken() {
	await disconnectProvider( getProviderServices( 'wpcom' ) );
	setSentryWpcomUserIdMain( undefined );
}

export async function openSiteURL(
	event: IpcMainInvokeEvent,
	id: string,
	relativeURL = '',
	{ autoLogin = true }: { autoLogin?: boolean } = {}
) {
	const site = await getSite( id );
	if ( ! site ) {
		await showMessageBox( event, {
			type: 'error',
			message: __( 'Failed to open link' ),
			detail: __( 'Please ensure your site files have not been moved or deleted.' ),
		} );
		return;
	}

	await openSiteInBrowser(
		getSiteBrowserUrl( site, relativeURL, autoLogin ),
		shellOpenExternalWrapper
	);
}

// Only web URLs: other schemes would launch whatever app handles them.
export async function openURL( event: IpcMainInvokeEvent, url: string, liveSite?: string ) {
	const webUrl = parseWebUrl( url );
	if ( ! webUrl ) {
		return;
	}
	if ( liveSite ) {
		try {
			await openLiveSiteAddress( liveSite );
		} catch ( error ) {
			await showMessageBox( event, {
				type: 'error',
				message: __( 'Failed to open link' ),
				detail: error instanceof Error ? error.message : undefined,
			} );
			return;
		}
	}
	await shellOpenExternalWrapper( webUrl );
}

export function copyText( event: IpcMainInvokeEvent, text: string ) {
	return clipboard.writeText( text );
}

export function getAppGlobals(): AppGlobals {
	return {
		platform: process.platform,
		appName: app.name,
		appVersion: app.getVersion(),
		isWindowsStore: process.windowsStore ?? false,
	};
}

export async function getWpVersion( _event: IpcMainInvokeEvent, id: string ) {
	const sitePath = await readSitePath( id );
	return sitePath ? getWordPressVersion( sitePath ) : '-';
}

export async function getSiteDesign(
	_event: IpcMainInvokeEvent,
	id: string
): Promise< SiteDesign | null > {
	const site = await readSite( id );
	return site ? readSiteDesign( site.path, siteStyles( executeCliCommand, site ) ) : null;
}

export async function getSiteAgents(
	_event: IpcMainInvokeEvent,
	id: string
): Promise< SiteAgent[] > {
	return readSiteAgents( executeCliCommand, id );
}

export async function getSiteAbilities(
	_event: IpcMainInvokeEvent,
	id: string
): Promise< ListedSiteAbility[] > {
	return readSiteAbilities( executeCliCommand, id );
}

export async function fixSiteDesignDrift(
	_event: IpcMainInvokeEvent,
	id: string,
	fixes: unknown
): Promise< SiteDesign | null > {
	const site = await readSite( id );
	return site
		? fixSiteDesign(
				site.path,
				siteStyles( executeCliCommand, site ),
				designFixesSchema.parse( fixes )
		  )
		: null;
}

export async function getSiteEmails(
	_event: IpcMainInvokeEvent,
	id: string
): Promise< SiteEmailSummary[] > {
	return ( await readSite( id ) ) ? listSiteEmails( id ) : [];
}

export async function getSiteEmail(
	_event: IpcMainInvokeEvent,
	id: string,
	emailId: string
): Promise< SiteEmail | null > {
	return ( await readSite( id ) ) ? readSiteEmail( id, emailId ) : null;
}

export async function openSiteEmailFolder( _event: IpcMainInvokeEvent, id: string ) {
	if ( ! ( await readSite( id ) ) ) {
		throw new Error( `Site ${ id } not found` );
	}
	const error = await shell.openPath( await ensureSiteEmailDirectory( id ) );
	if ( error ) {
		throw new Error( error );
	}
}

export async function getIsMultisite( _event: IpcMainInvokeEvent, id: string ) {
	const sitePath = await readSitePath( id );
	return sitePath ? isMultisite( sitePath ) : false;
}

export async function generateProposedSitePath(
	_event: IpcMainInvokeEvent,
	siteName: string
): Promise< FolderDialogResponse > {
	const defaultSiteDirectory = await getDefaultSiteDirectory();
	const path = nodePath.join( defaultSiteDirectory, sanitizeFolderName( siteName ) );

	try {
		return {
			path,
			name: siteName,
			isEmpty: await isEmptyDir( path ),
			isWordPress: isWordPressDirectory( path ),
		};
	} catch ( err ) {
		if ( isErrnoException( err ) && err.code === 'ENOENT' ) {
			return {
				path,
				name: siteName,
				isEmpty: true,
				isWordPress: false,
			};
		}
		if ( isErrnoException( err ) && err.code === 'ENAMETOOLONG' ) {
			return {
				path,
				name: siteName,
				isEmpty: false,
				isWordPress: false,
				isNameTooLong: true,
			};
		}
		throw err;
	}
}

export async function generateSiteNameFromList(
	_event: IpcMainInvokeEvent,
	usedSites: SiteDetails[]
): Promise< string > {
	const defaultSiteDirectory = await getDefaultSiteDirectory();
	return generateSiteName(
		usedSites.map( ( s ) => s.name ),
		defaultSiteDirectory
	);
}

export async function generateNumberedNameFromList(
	_event: IpcMainInvokeEvent,
	baseName: string,
	usedSites: SiteDetails[]
): Promise< string > {
	const defaultSiteDirectory = await getDefaultSiteDirectory();
	return generateNumberedName(
		baseName,
		usedSites.map( ( s ) => s.name ),
		defaultSiteDirectory
	);
}

export async function openLocalPath( _event: IpcMainInvokeEvent, path: string ) {
	await shell.openPath( path );
}

export function prefetchBlueprintPackages( _event: IpcMainInvokeEvent, blueprint: Blueprint ) {
	prefetchBlueprintPackagesViaCli( executeCliCommand, blueprint );
}

export async function openStudioLogs( _event: IpcMainInvokeEvent ) {
	await shell.openPath( getLogsFilePath() );
}

export function downloadChatImage( _event: IpcMainInvokeEvent, url: string ) {
	return downloadImage( url, {
		mimeTypes: STUDIO_CHAT_IMAGE_MIME_TYPES,
		maxBytes: STUDIO_CHAT_MAX_IMAGE_BYTES,
	} );
}

// Saves a file the renderer holds only in memory (pasted text) and returns its path.
export async function saveUploadedFile(
	_event: IpcMainInvokeEvent,
	name: string,
	data: ArrayBuffer
): Promise< string > {
	const { path } = createUploadPath( name );
	await fsPromises.writeFile( path, Buffer.from( data ) );
	return path;
}

export function getVoiceInputStatus(
	_event: IpcMainInvokeEvent,
	model?: SpeechModelId
): Promise< VoiceInputStatus > {
	return readVoiceInputStatus( model );
}

export function prepareVoiceInput(
	_event: IpcMainInvokeEvent,
	model?: SpeechModelId
): Promise< void > {
	return downloadVoiceInputModel( model );
}

export function transcribeVoiceInput(
	_event: IpcMainInvokeEvent,
	samples: ArrayBuffer,
	language?: string
): Promise< string > {
	return transcribeVoiceInputSamples( new Float32Array( samples ), { language } );
}

export async function readLocalMediaFile(
	_event: IpcMainInvokeEvent,
	path: string
): Promise< { name: string; mimeType: string; data: ArrayBuffer } > {
	const media = await resolveLocalMediaFile( path, [
		getSessionsDirectory(),
		...( await readSitePaths() ),
	] );
	if ( ! media ) {
		throw new Error( 'Local media file not found.' );
	}
	const buffer = await fsPromises.readFile( media.path );
	return {
		name: nodePath.basename( path ),
		mimeType: media.mimeType,
		data: buffer.buffer.slice(
			buffer.byteOffset,
			buffer.byteOffset + buffer.byteLength
		) as ArrayBuffer,
	};
}

export async function getOnboardingData( _event: IpcMainInvokeEvent ): Promise< boolean > {
	return readOnboardingCompleted();
}

export async function saveOnboarding(
	_event: IpcMainInvokeEvent,
	onboardingCompleted: boolean,
	analytics?: OnboardingAnalytics
) {
	if ( await writeOnboardingCompleted( onboardingCompleted ) ) {
		await recordTracksEvent( TRACKS_EVENTS.ONBOARDING_COMPLETE, {
			authenticated: await oauthClient.isAuthenticated(),
			...onboardingAnalyticsSchema.safeParse( analytics ).data,
		} );
	}
}

export async function getUsageNoticePending( _event: IpcMainInvokeEvent ): Promise< boolean > {
	return readUsageNoticePending();
}

export async function saveUsageNoticeSeen( _event: IpcMainInvokeEvent ): Promise< void > {
	await writeUsageNoticeSeen();
}

export { getAppUpdateStatus, checkForAppUpdates, installAppUpdate } from 'src/updates';

export function getThumbnailData( _event: IpcMainInvokeEvent, id: string ) {
	return readSitePreview( id, getSiteThumbnailPath( id ) );
}

export { captureAnnotationRegion } from './lib/capture-annotation-region';

// Refreshes the home-page thumbnail without navigating the preview webview.
// Only the window hosting the webview may capture it.
export async function captureSitePreview(
	event: IpcMainInvokeEvent,
	siteId: string,
	guestId: number,
	pagePath: string
): Promise< string | null > {
	const guest = webContents.fromId( guestId );
	if ( ! guest || guest.hostWebContents !== event.sender || ! isSitePreviewPath( pagePath ) ) {
		return null;
	}
	const site = await getSite( siteId );
	if ( ! site?.running ) {
		return null;
	}
	await captureSiteThumbnail( { id: siteId, url: site.url } );
	return readSitePreview( siteId, getSiteThumbnailPath( siteId ) );
}

function promiseExec( command: string, options: ExecOptions = {} ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		exec( command, options, ( error ) => ( error ? reject( error ) : resolve() ) );
	} );
}

// Paths travel as arguments rather than through a shell, so a folder name can't run anything.
function promiseExecFile(
	file: string,
	args: string[],
	options: ExecOptions = {}
): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		execFile( file, args, options, ( error ) => ( error ? reject( error ) : resolve() ) );
	} );
}

export async function openTerminalAtPath( _event: IpcMainInvokeEvent, targetPath: string ) {
	const platform = process.platform;

	const preferredTerminal = await readPreferredTerminal();

	// The single funnel for "open in terminal" across both the apps/studio buttons/context-menu and the
	// apps/ui ipc connector — emitting here counts every path once. Fire-and-forget; the wrapper gates
	// opt-out and never throws.
	void recordTracksEvent( TRACKS_EVENTS.SITE_OPEN_IN_TERMINAL, { terminal: preferredTerminal } );

	if ( platform === 'darwin' ) {
		return openMacosTerminal( preferredTerminal, targetPath );
	} else if ( platform === 'win32' ) {
		const defaultShell = process.env.ComSpec || 'cmd.exe';

		if ( preferredTerminal === 'warp' ) {
			const encodedPath = encodeURIComponent( targetPath );
			return promiseExec( `start "" "warp://action/new_tab?path=${ encodedPath }"` );
		}

		// Ensure the Studio CLI bin directory is in the PATH for the spawned terminal.
		// Child processes inherit the environment from the Electron process, which may have
		// been started before the CLI was installed or PATH was updated in the registry.
		const isCliInstalled = await isStudioCliInstalled();
		let env: NodeJS.ProcessEnv | undefined;
		if ( isCliInstalled ) {
			const currentPath = process.env.PATH || '';
			const pathEntries = currentPath.split( ';' ).map( ( p ) => p.toLowerCase() );
			if ( ! pathEntries.includes( STABLE_BIN_DIR_PATH.toLowerCase() ) ) {
				env = { ...process.env };
				delete env.PATH;
				delete env.Path;
				env.PATH = `${ STABLE_BIN_DIR_PATH };${ currentPath }`;
			}
		}

		return promiseExec( `start "Command Prompt" ${ defaultShell }`, {
			cwd: targetPath,
			env,
		} );
	} else if ( platform === 'linux' ) {
		return openLinuxTerminal( preferredTerminal, targetPath );
	} else {
		console.error( 'Unsupported platform:', platform );
		return;
	}
}

export async function openAppAtPath(
	event: IpcMainInvokeEvent,
	editorKey: SupportedEditor,
	filePath: string
): Promise< void > {
	const platform = process.platform;
	const editor = supportedEditorConfig[ editorKey ];

	if ( platform === 'darwin' ) {
		return promiseExecFile( 'open', [ '-b', editor.macOSBundleId, filePath ] );
	}

	if ( platform === 'win32' ) {
		const editorPath = await winFindEditorPath( editorKey );
		if ( ! editorPath ) {
			void shellOpenExternalWrapper( editor.url( filePath ) );
			return;
		}

		return promiseExecFile( editorPath, [ filePath ] );
	}

	if ( platform === 'linux' ) {
		const editorPath = await linuxFindEditorPath( editorKey );
		if ( ! editorPath ) {
			void shellOpenExternalWrapper( editor.url( filePath ) );
			return;
		}

		return promiseExecFile( editorPath, [ filePath ] );
	}

	throw new Error( `Platform ${ platform } is not supported` );
}

export function showMessageBox( event: IpcMainInvokeEvent, options: Electron.MessageBoxOptions ) {
	const parentWindow = BrowserWindow.fromWebContents( event.sender );
	if ( parentWindow && ! parentWindow.isDestroyed() && ! event.sender.isDestroyed() ) {
		return dialog.showMessageBox( parentWindow, options );
	}
	return dialog.showMessageBox( options );
}

export async function setupAppMenu() {
	await setupMenu();
}

export function readyForDeeplinks( event: IpcMainInvokeEvent ) {
	markDeeplinkListener( event.sender );
}

export async function popupAppMenu(
	_event: IpcMainInvokeEvent,
	position?: { x: number; y: number }
) {
	await popupMenu( position );
}

async function requireSitePath( siteId: string ): Promise< string > {
	const sitePath = await readSitePath( siteId );
	if ( ! sitePath ) {
		throw new Error( 'Site not found.' );
	}
	return sitePath;
}

/**
 * Returns the absolute path of a file in the site's directory.
 * Returns null if the file does not exist.
 */
export async function getAbsolutePathFromSite(
	_event: IpcMainInvokeEvent,
	siteId: string,
	relativePath: string
): Promise< string | null > {
	const path = nodePath.join( await requireSitePath( siteId ), relativePath );
	return ( await pathExists( path ) ) ? path : null;
}

export async function getDirectorySize(
	_event: IpcMainInvokeEvent,
	siteId: string,
	subdir: string[]
) {
	return calculateDirectorySizeForArchive(
		nodePath.join( await requireSitePath( siteId ), ...subdir )
	);
}

export async function getFileSize(
	_event: IpcMainInvokeEvent,
	siteId: string,
	filePath: string[]
) {
	return getLocalFileSize( nodePath.join( await requireSitePath( siteId ), ...filePath ) );
}

export async function isCATrusted(): Promise< boolean > {
	return ! ( await hasUntrustedRootCA() );
}

export async function trustCertificate( event: IpcMainInvokeEvent ): Promise< void > {
	const platform = process.platform;
	if ( platform === 'win32' || platform === 'linux' ) {
		try {
			await trustRootCA();
		} catch {
			const { response } = await showMessageBox( event, {
				type: 'error',
				message: __( 'Certificate Trust Failed' ),
				detail: __(
					'WordPress Studio was unable to trust the certificate automatically. You may need to trust it manually using certificate manager.'
				),
				buttons: [ __( 'Open WordPress Studio Logs' ), __( 'OK' ) ],
			} );
			if ( response === 0 ) {
				await shell.openPath( getLogsFilePath() );
			}
		}
	} else {
		shell.showItemInFolder( ROOT_CA_CERT_PATH );
	}
}

export async function isFullscreen( _event: IpcMainInvokeEvent ): Promise< boolean > {
	const window = await getMainWindow();
	return window.isFullScreen();
}

export function findSamePath( _event: IpcMainInvokeEvent, paths: string[], path: string ) {
	return paths.findIndex( ( candidate ) => arePathsEqual( candidate, path ) );
}

export async function listLocalFileTree(
	_event: IpcMainInvokeEvent,
	siteId: string,
	path: string,
	maxDepth: number = 3
): Promise< RawDirectoryEntry[] > {
	return listSiteFileTree( await requireSitePath( siteId ), path, maxDepth );
}

/** Reads the Blueprint at a path or URL for the add-site preview, without keeping anything. */
export async function readBlueprint( _event: IpcMainInvokeEvent, source: string ) {
	return readBlueprintPreview( source );
}

export function setTrafficLightState(
	event: IpcMainInvokeEvent,
	visible: boolean,
	flyoutOrigin?: { x: number; y: number }
) {
	if ( process.platform !== 'darwin' || typeof visible !== 'boolean' ) return;
	const win = BrowserWindow.fromWebContents( event.sender );
	if ( ! win ) return;
	// In fullscreen, macOS shows the buttons in the title bar it reveals at the top of the screen.
	if ( win.isFullScreen() ) {
		win.setWindowButtonVisibility( true );
		return;
	}
	if ( ! visible ) {
		win.setWindowButtonVisibility( false );
		return;
	}

	const zoom = event.sender.getZoomFactor();
	// AppKit keeps the buttons 14 points tall even when the renderer is zoomed.
	const y = Math.round( ( TITLEBAR_HEIGHT * zoom - 14 ) / 2 );
	const x =
		flyoutOrigin && Number.isFinite( flyoutOrigin.x ) && Number.isFinite( flyoutOrigin.y )
			? Math.round( ( flyoutOrigin.x - flyoutOrigin.y ) * zoom + y )
			: MACOS_TRAFFIC_LIGHT_POSITION.x;
	// Showing the native buttons can restore AppKit’s default inset. Position them last.
	win.setWindowButtonVisibility( true );
	win.setWindowButtonPosition( { x, y } );
}

// Repaints the window-controls overlay for whichever surface it is sitting on;
// only the renderer knows when a full-window page is covering the chrome.
export async function setWindowControlsSurface(
	event: IpcMainInvokeEvent,
	surface: WindowControlsSurface
) {
	const parentWindow = BrowserWindow.fromWebContents( event.sender );
	if ( ! parentWindow || ( process.platform !== 'win32' && process.platform !== 'linux' ) ) {
		return;
	}
	setAgenticControlsSurface( surface );
	parentWindow.setTitleBarOverlay( getTitleBarOverlayOptions() );
}

export async function updateSitesSortOrder(
	event: IpcMainInvokeEvent,
	updates: { siteId: string; sortOrder: number }[]
): Promise< void > {
	await updateSiteMetadata(
		Object.fromEntries( updates.map( ( { siteId, sortOrder } ) => [ siteId, { sortOrder } ] ) )
	);
}

export async function clearWebviewCache(
	event: IpcMainInvokeEvent,
	webContentsId: number
): Promise< void > {
	await getOwnedWebviewContents( event, webContentsId ).session.clearCache();
}

export async function getWebviewNavigationHistory(
	event: IpcMainInvokeEvent,
	webContentsId: number
): Promise< {
	activeIndex: number;
	entries: { index: number; title: string; url: string }[];
} > {
	const history = getOwnedWebviewContents( event, webContentsId ).navigationHistory;
	return {
		activeIndex: history.getActiveIndex(),
		entries: history.getAllEntries().map( ( entry, index ) => ( {
			index,
			title: entry.title,
			url: entry.url,
		} ) ),
	};
}

export async function goToWebviewNavigationHistoryEntry(
	event: IpcMainInvokeEvent,
	webContentsId: number,
	index: number
): Promise< void > {
	getOwnedWebviewContents( event, webContentsId ).navigationHistory.goToIndex( index );
}

export { showTextContextMenu } from 'src/text-context-menu';

export {
	setWebviewAnnotationEnabled,
	openWebviewDevTools,
	setWebviewColorScheme,
	clearWebviewBrowsingData,
} from 'src/lib/preview-browser';

export async function sendFeedback( _event: IpcMainInvokeEvent, feedback: StudioFeedback ) {
	const token = await readAuthToken();
	if ( ! token?.accessToken ) {
		throw new Error( 'Log in to WordPress.com to send feedback.' );
	}
	const { sendStudioFeedback } = await import( '@studio/common/lib/feedback' );
	return sendStudioFeedback( feedback, {
		accessToken: token.accessToken,
		userAgent: getStudioUserAgent( app.getVersion() ),
	} );
}

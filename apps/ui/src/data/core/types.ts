import type { PinnedModelChange } from '@studio/common/lib/user-settings/pinned-models';
import type { ActiveAgentRun, AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { InspectorSelection } from '@studio/agent/protocol/inspector/selection';
import type { MessageSearchResult } from '@studio/agent/protocol/sessions/message-search';
import type {
	AiSessionMetadata,
	AiSessionSummary,
	ChatQueue,
	LoadedAiSession,
	RemoteSessionSite,
	SiteAgentSelection,
} from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import type { Blueprint } from '@studio/blueprints';
import type { AgentApp, AgentAppId } from '@studio/common/lib/agent-apps';
import type { SiteAgentFile, SiteAgentFileKind } from '@studio/common/lib/agent-skills';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type {
	TerminalEvent,
	TerminalInfo,
	TerminalLook,
	TerminalSnapshot,
} from '@studio/common/lib/terminal/types';
import type { AuthAnalytics, OnboardingAnalytics } from '@studio/common/lib/auth-tracks';
import type { SiteEvent, SiteListItem, SnapshotEvent } from '@studio/common/lib/cli-events';
import type { ExperimentalFeatureId } from '@studio/common/lib/experimental-features-list';
import type { StudioFeedback } from '@studio/common/lib/feedback';
import type { GlobalSkill, GlobalSkillSource } from '@studio/common/lib/global-skills';
import type { SupportedLocale } from '@studio/common/lib/locale';
import type {
	TracksAuthSource,
	TracksEventName,
	TracksProps,
	TracksSiteCreateFlowType,
} from '@studio/common/lib/record-tracks-event';
import type { AccountSite, RemoteSiteConnection } from '@studio/common/lib/remote-sites';
import type { SiteAgentFileOpenTarget } from '@studio/common/lib/site-agent-file-paths';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';
import type { SiteOperation } from '@studio/common/lib/site-operation';
import type { SkillDetails, SkillDraft } from '@studio/common/lib/skill-draft';
import type { SnapshotUsage } from '@studio/common/lib/snapshots';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import type { StudioAssistantTopUpPricing } from '@studio/common/lib/studio-assistant-top-up-pricing';
import type { StudioReferral } from '@studio/common/lib/studio-referral';
import type { SyncEvent } from '@studio/common/lib/sync/activity';
import type { SupportedBrowser, SystemBrowser } from '@studio/common/lib/user-settings/browser';
import type { SupportedEditor } from '@studio/common/lib/user-settings/editor';
import type { OnboardingHints } from '@studio/common/lib/user-settings/user-preferences';
import type {
	PreviewToolbarAction,
	SidebarPinnedSort,
	SidebarSiteSort,
	SidebarChatSort,
	ColorScheme,
	QuitSitesBehavior,
} from '@studio/common/lib/user-settings/preferences';
import type {
	SidebarSection,
	SidebarSectionChange,
	SidebarSiteNameChange,
} from '@studio/common/lib/user-settings/sidebar-sections';
import type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';
import type { SpeechModelId, VoiceInputStatus } from '@studio/common/lib/voice-input-format';
import type { WordPressVersion } from '@studio/common/lib/wordpress-versions';
import type { WpEnvironmentType } from '@studio/common/lib/wp-environment-type';
import type { Checkpoint } from '@studio/common/sites/checkpoints';
import type {
	Automation,
	AutomationChange,
	ChatMemberPolicies,
	ChatMembersInput,
	BotChange,
	ListedBot as OrganizationBot,
} from '@studio/common/sites/organization-bots';
import type { KnowledgeRequest, KnowledgeResult } from '@studio/common/sites/knowledge';
import type { ListedSiteAbility } from '@studio/common/sites/site-abilities';
import type {
	OrganizationChannel,
	OrganizationChannelChange,
	OrganizationChannelResult,
} from '@studio/common/sites/organization-channels';
import type { SiteDesign } from '@studio/common/sites/site-design';
import type { SiteEmail, SiteEmailSummary } from '@studio/common/sites/site-email';
import type { PreviewStatus } from '@studio/common/sites/snapshots';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';
import type { Snapshot } from '@studio/common/types/snapshot';
import type { PullSyncOptions, PushSyncOptions } from '@studio/common/types/sync';
import type { RawDirectoryEntry } from '@studio/common/types/sync-tree';
import type { WorkspaceLayout } from '@studio/common/types/workspace-layout';
import type { DesignFix } from '@studio/design-md';
import type {
	NewSite,
	SiteConversation,
	SiteConversationMessage,
	SiteConversationSummary,
	SiteMention,
	SiteCreationVisibility,
	SiteActivationStep,
	SiteActivationResult,
	SiteVisibilityDetails,
	SiteVisibility,
	AiModelId,
	AiProviderId,
	CatalogModel,
	PendingConnect,
	ProviderId,
	ProviderSites,
	SiteAgent,
	SiteLink,
	RemoteCheckpoint,
	SitesProviderId,
} from '@studio/providers';

export type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
export type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
export type { StudioChatImage } from '@studio/agent/protocol/chat-images';
export type {
	AiSessionMetadata,
	AiSessionSummary,
	ChatQueue,
	LoadedAiSession,
} from '@studio/agent/protocol/sessions/types';
export type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
export type { SessionEntry } from '@earendil-works/pi-coding-agent';
export type { StudioCustomEntry } from '@studio/agent/protocol/sessions/entry-types';
export type { AiModelId } from '@studio/providers';
export type { Snapshot } from '@studio/common/types/snapshot';
export type { SnapshotUsage } from '@studio/common/lib/snapshots';
export type { Checkpoint } from '@studio/common/sites/checkpoints';
export type { PreviewStatus } from '@studio/common/sites/snapshots';
export type { PullSyncOptions, PushSyncOptions, SyncSite } from '@studio/common/types/sync';
export type { RemoteSiteConnection } from '@studio/common/lib/remote-sites';
export type { SupportedEditor } from '@studio/common/lib/user-settings/editor';
export type { ColorScheme, QuitSitesBehavior } from '@studio/common/lib/user-settings/preferences';
export type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';
export type { SupportedLocale } from '@studio/common/lib/locale';
export type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
export type { StudioAssistantTopUpPricing } from '@studio/common/lib/studio-assistant-top-up-pricing';
export type { StudioReferral } from '@studio/common/lib/studio-referral';
export type {
	Automation,
	AutomationChange,
	BotChange,
	ListedBot as OrganizationBot,
} from '@studio/common/sites/organization-bots';
export type { SiteDesign } from '@studio/common/sites/site-design';
export type { SiteConversation, SiteConversationSummary } from '@studio/providers';
export type {
	SiteEmail,
	SiteEmailAddress,
	SiteEmailSummary,
} from '@studio/common/sites/site-email';
export type { AgentApp, AgentAppId } from '@studio/common/lib/agent-apps';

export type InstalledApps = Record<
	SupportedEditor | SupportedTerminal | SupportedBrowser,
	boolean
> & { defaultBrowser?: SystemBrowser | null };

export interface SiteDetails {
	liveCreatedAt?: string;
	liveVisibility?: 'public' | 'coming-soon' | 'private';
	agents?: SiteAgent[];
	hasChannels?: boolean;
	// What the user does on the provider before the agent can work on this live site.
	liveIssue?: { message: string; link: SiteLink };
	// The user can access channels or bots, but can't change the site.
	agentsOnly?: boolean;
	wpcomDashboardUrl?: string;
	// The provider's record of this live site, for actions taken on the provider from Studio.
	liveRemote?: { provider: SitesProviderId; site: AccountSite };
	id: string;
	name: string;
	path: string;
	port: number;
	running: boolean;
	url?: string;
	customDomain?: string;
	enableHttps?: boolean;
	phpVersion: string;
	fileAccess?: SiteFileAccess;
	isWpAutoUpdating?: boolean;
	adminUsername?: string;
	// Base64-encoded. Use encodePassword/decodePassword from
	// @studio/common/lib/passwords when reading or writing.
	adminPassword?: string;
	adminEmail?: string;
	enableXdebug?: boolean;
	enableDebugLog?: boolean;
	enableDebugDisplay?: boolean;
	enableScriptDebug?: boolean;
	environmentType?: WpEnvironmentType;
	sortOrder?: number;
	// True for sites that were running when the app quit with the
	// "Stop, restart on next launch" behavior; the renderer starts them on boot.
	autoStart?: boolean;
	hideFrontendAdminBar?: boolean;
	// False when the user switched automatic checkpoints off for this site.
	checkpointsEnabled?: boolean;
	// The Studio operation currently holding the site, from the CLI. Present
	// regardless of who started it — the user, the desktop app, or the agent.
	operation?: SiteOperation;
	// From the CLI: `pulling` or `pull-failed` while a pull has left the site partly written. Such a
	// site can't start until a pull finishes it.
	status?: 'ready' | 'pulling' | 'pull-failed';
	// The folder the email the site sends is saved in, from the CLI.
	emailPath?: string;
	phpMyAdminSupported?: boolean;
}

export interface LocalMediaFile {
	name: string;
	mimeType: string;
	data: ArrayBuffer;
}

export interface AuthUser {
	id: number;
	email: string;
	displayName: string;
}

// What native affordances the host environment offers, so the UI can choose
// between a native flow and a browser-friendly fallback (instead of branching on
// "am I in Electron"). The desktop app has them all; `studio ui` has fewer.
interface ConnectorCapabilities {
	guest?: boolean;
	siteActivation?: boolean;
	chatMentions?: boolean;
	// The host leaves Cmd/Ctrl+L available instead of focusing a browser address bar.
	selectionReplyShortcut?: boolean;
	/** A site reorder saves its position and the Manual sort setting together. */
	sidebarSiteReorder?: boolean;
	sidebarSiteInsert?: boolean;
	// A native OS folder picker is available (`selectSiteFolder`). When false,
	// the UI offers an editable path field instead.
	nativeFolderPicker: boolean;
	// The host keeps a Studio log file the user can open (`openStudioLogs`).
	// Only the desktop app does — the CLI writes site server output to
	// `~/.studio/daemon/logs` and everything else to the terminal that started
	// it, so there is no single log to point a browser user at.
	studioLogs: boolean;
	// A sign-in on a provider's site runs in the host: a `loopback` one comes back to a local port,
	// which the page can't listen on, and a `device` one waits on endpoints the page can't reach.
	loopbackSignIn: boolean;
	// The host runs on the user's computer: its sites are there, so they open in its apps (folder,
	// editor, terminal) and use what needs it (custom domains, Xdebug), and so are its accounts with
	// AI providers and hosts. A host without one works on the sites of the user's account only.
	localMachine: boolean;
	// The host initializes and saves progress for the interactive tour.
	interactiveTour?: boolean;
	// The host keeps the user's skills for all sites (`getGlobalSkills`).
	globalSkills: boolean;
	// The host saves, lists and restores sites' checkpoints.
	checkpoints?: boolean;
	// The host lists and restores the checkpoints pushes leave on a live site's server.
	serverCheckpoints?: boolean;
	// The host creates a site from a static HTML folder or website URL (`createSite`'s
	// `staticImportSource`).
	staticSiteImport?: boolean;
}

export interface AddSitePayload {
	// A backup an `import-site` link downloaded.
	backup?: { path: string; name: string };
	// The SSH form's values from a `connect-ssh-site` link: `host`, and maybe `path` and `wpUser`.
	ssh?: Record< string, string >;
}

export interface Connector {
	/**
	 * Optional hook for connector-specific setup that must run after the
	 * connector is constructed but before the UI renders.
	 */
	init?(): Promise< void >;

	// What native affordances this host offers (see ConnectorCapabilities).
	capabilities: ConnectorCapabilities;

	// Auth
	agenticRequiresAuth: boolean;
	getAuthUser(): Promise< AuthUser | null >;
	// Authentication context is shared by the Desktop and browser outcome emitters.
	authenticate(
		signup?: boolean,
		source?: TracksAuthSource,
		analytics?: AuthAnalytics
	): Promise< void >;
	logout(): Promise< void >;
	onAuthStateChanged( listener: () => void ): () => void;
	// What the host's own service keeps for the signed-in user (Studio Cloud's chats, settings and
	// images): saving a file of all of it, and its deletion, along with this browser's copy.
	exportAccountData?(): Promise< void >;
	deleteAccountData?(): Promise< void >;

	// Onboarding — whether the user has been through (or skipped) the
	// first-run welcome screen.
	getOnboardingCompleted(): Promise< boolean >;
	setOnboardingCompleted( completed: boolean, analytics?: OnboardingAnalytics ): Promise< void >;
	// Whether the one-time notice that usage statistics are linked to the WordPress.com account is
	// due: the person was onboarded before it existed and hasn't dismissed it. Until it is seen,
	// logged-in events stay anonymous.
	getUsageNoticePending(): Promise< boolean >;
	setUsageNoticeSeen(): Promise< void >;

	// Sites
	getSites(): Promise< SiteDetails[] >;
	createSite( params: CreateSiteParams ): Promise< SiteDetails >;
	// Makes a site on the user's account, where the host has no local machine, and resolves its id.
	// With a Blueprint, the site starts from it, and a site whose Blueprint fails is removed.
	createLiveSite?(
		name: string,
		blueprint?: { blueprint: Blueprint; bundleUrl?: string }
	): Promise< string >;
	// Deletes a site `createLiveSite` made that isn't launched yet.
	removeLiveSite?( siteId: string ): Promise< void >;
	// Opens the way to a live site that only its server can open, and resolves the browser session to
	// show it in, or null when any session can. Only the Desktop app has sessions.
	openLivePreview?( siteId: string ): Promise< string | null >;
	// Signs the preview in to a live site as its administrator, where the host frames the site:
	// resolves the address to load in a frame once, or null when the site can't be signed in to.
	signInLivePreview( siteId: string ): Promise< string | null >;
	// Deletes a site from Studio. When `deleteFiles` is true the site folder is
	// also removed from disk; otherwise the files stay and only the Studio entry
	// is dropped. `warnings` names what the delete left behind, such as files it
	// could not move to trash.
	deleteSite( id: string, deleteFiles?: boolean ): Promise< { warnings: string[] } >;
	// Duplicates an existing site (copies its files and admin credentials, then
	// registers it as a new site). The connector picks a numbered name and a new
	// site id internally so callers stay simple.
	copySite( sourceSiteId: string ): Promise< SiteDetails >;
	// Resolve with the site as it is once the command finishes, or nothing when
	// the caller has to read the list for it. Rejects with a `PortConflictError`
	// when another app holds a port the site's custom domain needs.
	startSite( id: string ): Promise< SiteListItem | void >;
	// Closes the app a `PortConflictError` named. Absent where the server can't.
	closePortHolder?( port: number, pid: number ): Promise< void >;
	stopSite( id: string ): Promise< SiteListItem | void >;
	// Persists edits from the site-settings screen via the CLI-backed main
	// process handler. `wpVersion` is only forwarded when the user explicitly
	// picked a pinned version — undefined means "keep auto-updating".
	updateSite( site: SiteDetails, wpVersion?: string, port?: number ): Promise< void >;
	// Persists the sidebar's manual site order (each site's `sortOrder`).
	updateSitesSortOrder( updates: { siteId: string; sortOrder: number }[] ): Promise< void >;
	setSiteFrontendAdminBar( siteId: string, hidden: boolean | null ): Promise< void >;

	// Checkpoints: save points of a site's files and database. Gated by `capabilities.checkpoints`.
	// The site's checkpoints, newest first.
	getCheckpoints( siteId: string ): Promise< Checkpoint[] >;
	// What pushes left on a connected live site's server, newest first. Gated by
	// `capabilities.serverCheckpoints`.
	getServerCheckpoints(
		siteId: string,
		provider: SitesProviderId,
		remoteSiteId: string | number
	): Promise< RemoteCheckpoint[] >;
	restoreServerCheckpoint(
		siteId: string,
		provider: SitesProviderId,
		remoteSiteId: string | number,
		checkpointId: string
	): Promise< void >;
	// Saves a manual checkpoint now, named `name` when given.
	createCheckpoint( siteId: string, name?: string ): Promise< Checkpoint >;
	// Saves the site's current state as a "Before restore" checkpoint, unless its latest checkpoint
	// already holds it, then restores this one.
	restoreCheckpoint( siteId: string, checkpointId: string ): Promise< void >;
	deleteCheckpoint( siteId: string, checkpointId: string ): Promise< void >;
	deleteAllCheckpoints( siteId: string ): Promise< void >;
	// The bytes the site's checkpoints use.
	getCheckpointStorage( siteId: string ): Promise< number >;
	// Switches automatic checkpoints on or off for one site.
	setSiteCheckpointsEnabled( siteId: string, enabled: boolean ): Promise< void >;
	// The last page of the site captured in a preview, shown while it's stopped.
	// Null when the site has not been captured yet.
	getSiteThumbnail( siteId: string ): Promise< string | null >;
	// Captures the selected area of the Desktop's preview webview, named by `guestId`. A browser's
	// preview frame captures it in the page instead.
	captureAnnotationRegion?( request: {
		selection: InspectorSelection;
		guestId: number;
	} ): Promise< StudioChatImage >;
	// Captures the preview's page as the site's thumbnail and returns it, or null
	// when that page isn't kept (sign-in and admin screens). The Desktop app
	// captures the preview webview, named by `guestId`.
	captureSitePreview(
		siteId: string,
		capture: { path: string; width: number; height: number; guestId?: number }
	): Promise< string | null >;
	// The site's DESIGN.md and its active theme's theme.json, or null when it
	// lacks either.
	getSiteDesign( siteId: string ): Promise< SiteDesign | null >;
	// The agents a running local site offers through Agents API.
	getSiteAgents( siteId: string ): Promise< SiteAgent[] >;
	// What a running local site can do through the Abilities API, for a bot to be allowed.
	getSiteAbilities( siteId: string ): Promise< ListedSiteAbility[] >;
	// Settles drifts between DESIGN.md and theme.json and resolves the result.
	fixSiteDesignDrift( siteId: string, fixes: DesignFix[] ): Promise< SiteDesign | null >;

	// Exports a site as a full backup archive (files + database). Prompts the
	// user for a destination via a save-as dialog; resolves with the chosen
	// path on success, or `null` if the user cancelled the dialog. `onStarted`
	// runs after destination selection, before the export begins.
	exportFullSite( siteId: string, options?: { onStarted?: () => void } ): Promise< string | null >;
	// Exports only the site database as a .sql dump. Same dialog/cancel
	// semantics as `exportFullSite`.
	exportDatabase( siteId: string, options?: { onStarted?: () => void } ): Promise< string | null >;

	// Site-creation helpers: folder pickers and path validation.
	generateProposedSitePath( siteName: string ): Promise< ProposedSitePath >;
	generateProposedSiteName( usedSites: SiteDetails[] ): Promise< string >;
	generateNumberedSiteName( baseName: string, usedSites: SiteDetails[] ): Promise< string >;
	selectSiteFolder(
		defaultPath: string,
		options?: { allowBlueprints?: boolean; allowSiteFiles?: boolean; usePath?: boolean }
	): Promise< SelectedSiteFolder | null >;
	// The index of the first of `paths` that is the same folder as `path`, or -1.
	findSamePath( paths: string[], path: string ): Promise< number >;

	getWordPressVersions(): Promise< WordPressVersion[] >;
	// Reads the WordPress version installed at the site's path. Resolves to
	// '-' when it can't be determined (missing files, site not found).
	getWpVersion( siteId: string ): Promise< string >;

	// Resolves the absolute filesystem path of a File handle picked or dropped
	// in the renderer. Returns an empty string when the underlying file lacks
	// a real path (synthetic blobs, non-Electron environments).
	getFilePath( file: File, signal?: AbortSignal ): Promise< string >;
	downloadChatImage?( url: string, signal?: AbortSignal ): Promise< Blob | 'too-large' | null >;
	readLocalMediaFile( path: string ): Promise< LocalMediaFile >;

	// Voice input in the composer, on hosts that can run a speech model. The preference
	// `voiceInput` says whether to offer it.
	// Both take the model chosen in Settings unless told which.
	getVoiceInputStatus?( model?: SpeechModelId ): Promise< VoiceInputStatus >;
	// Downloads the speech model unless the host has it already.
	prepareVoiceInput?( model?: SpeechModelId ): Promise< void >;
	// The text spoken in mono samples at `VOICE_INPUT_SAMPLE_RATE`. `language` is a hint.
	transcribeVoiceInput?( samples: Float32Array, language?: string ): Promise< string >;

	// A ZIP without a Blueprint returns null so Add site can offer to import it as a backup.
	readBlueprint( source: File | string ): Promise< Blueprint | null >;

	// Imports a backup into an already-created site and starts the usable site.
	// `backupPath` comes from `getFilePath` for the currently selected file.
	// Its progress and result arrive as sync activity (`onSyncActivity`).
	importSiteFromBackup(
		siteId: string,
		backupPath: string,
		options?: { suppressTracksEvent?: boolean }
	): Promise< void >;

	// Preview snapshots (WordPress.com hosted previews of local sites)
	getSnapshots(): Promise< Snapshot[] >;
	// WordPress.com preview-site quota for the signed-in account. Resolves
	// `null` when usage can't be determined (signed out, or the host has no
	// usage source) so callers can fall back to counting snapshots.
	getSnapshotUsage(): Promise< SnapshotUsage | null >;
	// Studio Code AI usage quota for the signed-in account. Resolves `null`
	// when the quota can't be determined (signed out, or the host has no
	// quota source) so callers can fall back to static copy.
	getStudioAssistantQuota(): Promise< StudioAssistantQuota | null >;
	// AI credit top-up options priced for the signed-in account. Resolves
	// `null` when pricing can't be fetched (signed out, or the host has no
	// pricing source) so callers can fall back to the single fixed top-up.
	// Prices are formatted for `locale`.
	getStudioAssistantTopUpPricing( locale?: string ): Promise< StudioAssistantTopUpPricing | null >;
	// The signed-in account's invite link and what it has earned. `null` when signed out.
	getStudioReferral?(): Promise< StudioReferral | null >;
	deleteAllSnapshots(): Promise< void >;
	// Asks the user to confirm deleting every preview site on their account.
	// Resolves `true` only when they explicitly confirm.
	confirmDeleteAllPreviewSites(): Promise< boolean >;
	// Creates a new preview snapshot for the given site (named `name` when
	// given), or refreshes the existing one when `existingHostname` is
	// supplied. Resolves with the final preview URL when the CLI command
	// completes.
	publishPreviewSite(
		siteId: string,
		existingHostname?: string,
		name?: string,
		liveSite?: string
	): Promise< { url: string } >;
	// Deletes one preview site, both on WordPress.com and from the local list.
	deleteSnapshot( hostname: string ): Promise< void >;
	renameSnapshot( hostname: string, name: string ): Promise< void >;
	// What changed on each side since the site was last pushed to the preview or pulled from it.
	getSitePublishStatus(
		siteId: string,
		remoteSiteId: string | number,
		provider?: SitesProviderId
	): Promise< { localChanged: boolean | null } >;
	getPreviewStatus( hostname: string ): Promise< PreviewStatus >;

	activateRemoteSite(
		provider: SitesProviderId,
		id: string | number,
		step: SiteActivationStep
	): Promise< SiteActivationResult >;
	// The conversations a live site's agent keeps on the site, newest first.
	listSiteConversations(
		provider: SitesProviderId,
		id: string | number,
		agentId: string
	): Promise< SiteConversationSummary[] >;
	// Resolves once every agent that answers the message is done.
	sendSiteConversationMessage(
		provider: SitesProviderId,
		id: string | number,
		agentId: string,
		conversationId: string,
		message: SiteConversationMessage
	): Promise< void >;
	// The site's agents that can take part in its conversations, or null if it cannot list them.
	listConversationAgents(
		provider: SitesProviderId,
		id: string | number
	): Promise< SiteAgent[] | null >;
	getSiteConversation(
		provider: SitesProviderId,
		id: string | number,
		agentId: string,
		conversationId: string
	): Promise< SiteConversation >;
	getSiteVisibility(
		provider: SitesProviderId,
		id: string | number
	): Promise< SiteVisibilityDetails | null >;
	setSiteVisibility(
		provider: SitesProviderId,
		id: string | number,
		value: SiteVisibility
	): Promise< SiteVisibilityDetails >;
	// Remote sites: a local site's connections to sites on a provider, and pushing to and
	// pulling from them. Every method names the provider (`SITES_PROVIDER_IDS`); what each
	// one offers is in its descriptor's `sites`.
	// The local site's connections, or every local site's when `localSiteId` is omitted.
	getRemoteSites(
		provider: SitesProviderId,
		localSiteId?: string
	): Promise< RemoteSiteConnection< SitesProviderId >[] >;
	// Whether the local site has connections that only an account the user is signed out of lists.
	hasSignedOutConnections?( provider: SitesProviderId, localSiteId: string ): Promise< boolean >;
	// Every site the provider's account can connect a local site to.
	listAccountSites( provider: SitesProviderId ): Promise< AccountSite[] >;
	// Connects the local site to a remote one, or updates the connection. The remote site is
	// unchanged; disconnecting only forgets the connection.
	connectRemoteSite(
		provider: SitesProviderId,
		localSiteId: string,
		site: ProviderSites[ SitesProviderId ]
	): Promise< void >;
	// Adds a hosted site to the sidebar independently of its publishing connections.
	addRemoteSite(
		provider: SitesProviderId,
		site: ProviderSites[ SitesProviderId ]
	): Promise< void >;
	// Takes a site out of live mode. Local sites connected to it stay connected.
	removeRemoteSite( provider: SitesProviderId, remoteSiteId: string | number ): Promise< void >;
	// The site the values of the provider's `sites.connect` form describe, once the provider reached it.
	resolveRemoteSite(
		provider: SitesProviderId,
		input: Record< string, string >
	): Promise< ProviderSites[ SitesProviderId ] >;
	// Desktop alerts for mentions and finished replies.
	notifySiteMentions?( batch: {
		siteId: string;
		account: number | null;
		// The preview covers the open conversation, so its mentions alert too.
		chatHidden: boolean;
		mentions?: ( SiteMention & { unseen: boolean } )[];
		threadReplies?: ( Omit< SiteMention, 'channel' > & {
			channel: { name: string };
			unseen: boolean;
		} )[];
		replies?: ( Pick<
			SiteMention,
			'conversationId' | 'messageId' | 'author' | 'preview' | 'createdAt'
		> & {
			unseen: boolean;
		} )[];
	} ): Promise< void >;
	onOpenSiteConversation?(
		listener: ( target: { siteId: string; conversationId: string } ) => void
	): () => void;
	runSitesAction(
		provider: SitesProviderId | 'local',
		action: string,
		input?: Record< string, string >
	): Promise< unknown >;
	// The address the app itself answers with a file on a live site, read over the connection to the
	// site. Missing where the host has no such connection.
	siteFileUrl?( provider: SitesProviderId, siteId: string, url: string ): string;
	disconnectRemoteSite(
		provider: SitesProviderId,
		localSiteId: string,
		remoteSiteId: string | number
	): Promise< void >;
	getSiteCreationVisibility(
		provider: SitesProviderId,
		input?: NewSite[ 'input' ]
	): Promise< SiteCreationVisibility | null >;
	// Creates a site on a provider whose `sites.newSite` is `create`, and connects the local
	// site to it.
	createRemoteSite(
		provider: SitesProviderId,
		localSiteId: string,
		site: NewSite,
		connect?: boolean
	): Promise< ProviderSites[ SitesProviderId ] >;
	// Pushes the local site to a connected remote site: everything, or what `options` selects.
	// Its progress and result arrive as sync activity (`onSyncActivity`).
	pushSite(
		provider: SitesProviderId,
		siteId: string,
		remoteSiteId: string | number,
		options?: PushSyncOptions
	): Promise< void >;
	// Pulls a connected remote site into the local one, for a provider with `sites.pull`.
	pullSite(
		provider: SitesProviderId,
		siteId: string,
		remoteSiteId: string | number,
		options?: PullSyncOptions
	): Promise< void >;
	// Every push, pull and preview, whoever started it, as published by the CLI.
	onSyncActivity( listener: ( event: SyncEvent ) => void ): () => void;
	// Stops an in-flight push, pull or preview, rejecting the operation with a cancelled
	// error. A no-op once the operation is past the point where stopping is safe
	// (`canCancelPush` / `canCancelPull` / `canCancelPreview`), and when nothing is running.
	cancelSync( siteId: string, remoteSiteId: string | number ): Promise< void >;
	// For a selective pull: the remote site's latest backup, or `null` when it has none, and
	// the raw entries of one of its folders, which the UI validates and maps to tree nodes.
	getRemoteBackupId(
		provider: SitesProviderId,
		remoteSiteId: string | number
	): Promise< string | null >;
	listRemoteBackupFiles(
		provider: SitesProviderId,
		remoteSiteId: string | number,
		backupId: string,
		path: string
	): Promise< Record< string, unknown > >;
	// Local-site lookups for the selective-sync dialog. The desktop answers
	// from the main process; browser connectors degrade gracefully (empty
	// tree / zero sizes / unknown versions) so category-level selection still
	// works without per-file data.
	listLocalFileTree( siteId: string, path: string, depth: number ): Promise< RawDirectoryEntry[] >;
	getDirectorySize( siteId: string, path: string[] ): Promise< number >;
	getFileSize( siteId: string, path: string[] ): Promise< number >;
	getIsMultisite( siteId: string ): Promise< boolean | undefined >;
	// URL to open in the browser when the user wants to publish a site that
	// isn't connected to WordPress.com yet (checkout + deep-link back to the
	// desktop app). Returns `undefined` when the connector can't provide one.
	getPublishCheckoutUrl( site: SiteDetails ): string | undefined;
	// Fires when a WordPress.com "Connect to Studio" flow deep-links back
	// into the app after the user picks a site on wordpress.com.
	onSyncConnectSite(
		listener: ( event: {
			remoteSiteId: number;
			studioSiteId: string;
			autoOpenPush?: boolean;
		} ) => void
	): () => void;
	// Optional: ask the backend to watch for a freshly-created WordPress.com site
	// (the "Create new" checkout) and report it via `onSyncConnectSite`. Used by
	// surfaces that can't receive the desktop's wp-studio:// deep link — the local
	// web server polls the account's sites instead.
	watchForPublishedSite?( siteId: string ): Promise< void >;

	// AI sessions (shared with the CLI — stored as JSONL on disk)
	getSessions(): Promise< AiSessionSummary[] >;
	getSession( sessionId: string ): Promise< LoadedAiSession >;
	searchMessages(
		query: string,
		sessionIds: string[],
		signal?: AbortSignal
	): Promise< MessageSearchResult[] >;
	updateSessionMetadata( sessionId: string, patch: AiSessionMetadata ): Promise< AiSessionSummary >;

	// Create an empty session file so it appears immediately. When `siteId`
	// is omitted, the session is a user chat with no owner site, unless it works on
	// `remoteSite` directly.
	createSession(
		siteId?: string,
		remoteSite?: RemoteSessionSite,
		channelId?: string,
		isChannelMain?: boolean
	): Promise< AiSessionSummary >;
	undoGalleryEdit?( sessionId: string, id: string ): Promise< boolean >;
	branchSession?( sessionId: string, entryId: string ): Promise< AiSessionSummary >;
	// Absent where the backend can't keep queues: they then live only in memory.
	getChatQueues?(): Promise< ChatQueue[] >;
	saveChatQueue?( sessionId: string, queue: Omit< ChatQueue, 'sessionId' > ): Promise< void >;

	// Continue an existing session by sending a new prompt. Returns a `runId`
	// that identifies the in-flight agent run; live events for that run stream
	// through `onAgentEvent`.
	continueSession(
		sessionId: string,
		prompt: string,
		options?: {
			turnId?: string;
			threadEntryId?: string;
			reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
			displayMessage?: string;
			images?: StudioChatImage[];
			files?: StudioChatFileAttachment[];
			visualAnnotations?: StudioVisualAnnotationSummary[];
		}
	): Promise< { runId: string; sessionId?: string } >;
	getActiveAgentRuns(): Promise< ActiveAgentRun[] >;
	// Persist a UI-driven model override for the session. The CLI picks this up
	// on the next turn; the change survives reloads because it's written to the
	// session JSONL.
	setSessionModel( sessionId: string, model: AiModelId ): Promise< void >;
	// Switch who answers the next turn, without changing the chat context.
	setSessionSiteAgent( sessionId: string, selection: SiteAgentSelection ): Promise< void >;
	// Switch the model of the chat's site agent from its next turn.
	setSessionSiteAgentModel( sessionId: string, model: string ): Promise< void >;
	// Pin the session to an AI provider, with the model it should use there.
	// Same mechanism as setSessionModel: an entry in the session JSONL the CLI
	// honors on resume.
	setSessionProvider(
		sessionId: string,
		provider: ProviderId,
		model: AiModelId,
		thinking?: ThinkingSetting
	): Promise< void >;
	// Set how much `model` thinks in the session, until it switches models.
	setSessionThinking(
		sessionId: string,
		model: AiModelId,
		thinking: ThinkingSetting
	): Promise< void >;
	steerAgentRun(
		runId: string,
		id: string,
		payload: import('@studio/agent/protocol/chat-images').StudioAiSessionInputPayload
	): Promise< boolean >;
	interruptAgentRun( runId: string ): Promise< void >;
	answerAgentQuestion(
		runId: string,
		answers: Record< string, string >,
		questionRequestId?: string
	): Promise< void >;
	// Answers a `ui.request` agent event with what the app did. Absent where the agent has no
	// tools that drive the app.
	answerAgentUiRequest?(
		runId: string,
		requestId: string,
		result: import('@studio/agent/protocol/ui-control').UiControlResult
	): Promise< void >;
	onAgentEvent( listener: ( event: AgentRunEvent ) => void ): () => void;

	// The host's terminals, which it shows next to a site's preview and the agent works in. Only
	// the desktop app has them.
	terminals?: {
		open( siteId: string, size?: { cols: number; rows: number } ): Promise< TerminalInfo >;
		snapshot( id: string ): Promise< TerminalSnapshot | null >;
		write( id: string, data: string ): void;
		resize( id: string, cols: number, rows: number ): void;
		close( id: string ): Promise< void >;
		// The font and colors of the person's own terminal app, where the host can read them.
		look(): Promise< TerminalLook | null >;
		onEvent( listener: ( event: TerminalEvent ) => void ): () => void;
	};
	// Fires when a dropped event stream reconnects, so listeners can re-read what they missed.
	onConnectionRestored?( listener: () => void ): () => void;

	// User preferences — editor, terminal, color scheme, locale. Fanned out to
	// the granular main-process handlers inside the connector so the UI has a
	// single query + mutation to work with.
	getUserPreferences(): Promise< UserPreferences >;
	// A key absent from the patch is left alone; a key present with `null` or
	// `undefined` clears the preference back to its default. Connectors differ
	// in how they encode that (IPC tests key presence, HTTP sends null), so
	// callers must not rely on one connector's leniency.
	setUserPreferences(
		partial: Partial< WritableUserPreferences >,
		source?: PreferenceChangeSource
	): Promise< void >;

	// Opens a native folder picker for the default-site-directory preference.
	// Resolves with the chosen path, or `null` when the user cancels (or the
	// host has no native picker — see capabilities.nativeFolderPicker).
	selectDefaultSiteDirectory( defaultPath: string ): Promise< string | null >;

	// False when Studio has a root certificate (which signs every HTTPS site's
	// certificate) that the OS doesn't trust, so browsers warn about those sites.
	// True before the first HTTPS site: there's no certificate to trust yet.
	isCertificateTrusted(): Promise< boolean >;
	// Trusts it (Windows and Linux ask for administrator access). macOS needs a
	// manual Keychain step, so there it reveals the certificate file instead.
	trustCertificate(): Promise< void >;

	// The user's global Studio Code instructions, a markdown file injected into
	// every agent session.
	getAgentInstructions(): Promise< string >;
	// Whether those instructions reach the agent.
	getAgentInstructionsEnabled(): Promise< boolean >;
	setAgentInstructionsEnabled( enabled: boolean ): Promise< void >;
	// `editSession` marks the save that ends an edit session and carries the value
	// it started from, so it counts as one change. Autosaves omit it.
	saveAgentInstructions(
		content: string,
		options?: { editSession?: { previousContent: string } }
	): Promise< void >;

	// What the user's bots know about them, which bots add to. `null` until the
	// bots are set up.
	getAboutYou(): Promise< string | null >;
	saveAboutYou( content: string ): Promise< void >;

	// The chat provider and each provider's account. Disconnecting the selected
	// provider falls back to WordPress.com.
	getAiSettings(): Promise< AiSettings >;
	// Connects the provider with `method` and what the user gave: a form's values, or the handoff
	// of the connection `startProviderConnect` started, which resolves once the user signed in on
	// the provider's site. Throws when it fails.
	connectProvider(
		provider: ProviderId,
		method: string,
		input: Record< string, string >
	): Promise< AiSettings >;
	// Starts connecting with a method that signs in on the provider's site (`loopback` or `device`).
	cancelProviderConnect?( provider: ProviderId, attemptId: string ): Promise< void >;
	startProviderConnect( provider: ProviderId, method: string ): Promise< PendingConnect >;
	disconnectProvider( provider: ProviderId ): Promise< AiSettings >;
	// The catalog of a provider whose account picks its models (`Provider.ai.catalog`), and
	// offering these models of it, as `listProviderModels` returned them.
	listProviderModels( provider: ProviderId ): Promise< CatalogModel[] >;
	selectProviderModels( provider: ProviderId, models: CatalogModel[] ): Promise< AiSettings >;
	// The provider new conversations use.
	setAiProvider( provider: AiProviderId ): Promise< AiSettings >;
	// The provider that generates images, or null to pick it automatically.
	setImageProvider( provider: AiProviderId | null ): Promise< AiSettings >;

	// Apps detected on disk (editors + terminals). Options in the preferences
	// form are filtered against this so users can't pick something that isn't
	// installed.
	getInstalledApps(): Promise< InstalledApps >;

	// Agent apps Settings connects to Studio, with whether each is installed.
	getAgentApps(): Promise< AgentApp[] >;
	// Installs the Studio plugin with the app's own CLI, or for Cursor opens
	// its prompt to add Studio's MCP server. Rejects with the app's error.
	connectAgentApp( id: AgentAppId ): Promise< void >;

	// Host environment facts used to gate native-only UI (e.g. the Studio CLI
	// toggle is hidden in Windows Store builds). Browser connectors report
	// platform 'browser'.
	getAppGlobals(): Promise< AppGlobals >;

	// Open the given site's folder in the system file manager, preferred
	// editor, or preferred terminal. When no editor/terminal preference is
	// set these reject — callers are expected to route the user to Settings.
	openSiteFolder( siteId: string ): Promise< void >;
	openSiteInEditor( siteId: string ): Promise< void >;
	openSiteInTerminal( siteId: string ): Promise< void >;
	// Open the folder the site's email is saved in, in the system file manager.
	openSiteEmailFolder( siteId: string ): Promise< void >;
	// The email the site sent, newest first, and one of them in full, or null
	// when it's gone.
	getSiteEmails( siteId: string ): Promise< SiteEmailSummary[] >;
	getSiteEmail( siteId: string, emailId: string ): Promise< SiteEmail | null >;

	// The site's WordPress debug log, resolved host-side from the site id. Its
	// existence is a query, not a `SiteDetails` field: the file comes and goes
	// while the UI is open.
	siteDebugLogExists( siteId: string ): Promise< boolean >;
	openSiteDebugLog( siteId: string ): Promise< void >;

	// Open Studio's own log file. Gated by `capabilities.studioLogs`.
	openStudioLogs(): Promise< void >;

	// Starts downloading the WordPress.org plugins and themes a Blueprint installs, so they are
	// on disk by the time the user creates the site. Fire and forget; a host without it
	// downloads them during the site creation, as before.
	prefetchBlueprintPackages?( blueprint: Blueprint ): void;

	// Opens a live site's connection (`remoteSite` as `<provider>:<id>`) when its chat opens or
	// regains focus, so the next turn starts without signing in. Resolves with whether the site can
	// be reached that way.
	connectLiveSite( remoteSite: string ): Promise< boolean >;

	// Analytics — record a Tracks event. The desktop wrapper attaches the surface
	// params (channel/ui_version); see `docs/design-docs/analytics-tracks.md`.
	trackEvent( eventName: TracksEventName, props?: TracksProps, siteId?: string ): Promise< void >;

	// External links. `liveSite` is the live site the page is on: the Desktop app also opens one that
	// only its server can.
	openExternalUrl( url: string, liveSite?: string ): Promise< void >;

	// Sends feedback about WordPress Studio to the WordPress Studio team and returns the ID the
	// service assigned it. Needs the WordPress.com login. Absent where the host can't send it.
	sendFeedback?( feedback: StudioFeedback ): Promise< { feedbackId: number } >;

	// Wapuu World easter-egg high score. Returns undefined when no score has
	// been recorded yet; saving keeps only the highest score seen.
	getWapuuScore(): Promise< number | undefined >;
	saveWapuuScore( score: number ): Promise< void >;

	popupAppMenu( position: { x: number; y: number } ): Promise< void >;

	// The user's skills for all sites: Studio's own, and the ones other agents on this
	// computer keep in `~/.agents/skills`. Switching one off keeps its files; only
	// Studio's own can be deleted.
	getGlobalSkills(): Promise< GlobalSkill[] >;
	setGlobalSkillEnabled( source: GlobalSkillSource, id: string, enabled: boolean ): Promise< void >;
	removeGlobalSkill( id: string ): Promise< void >;
	// Shows the skill's folder in the file manager.
	openGlobalSkill( source: GlobalSkillSource, id: string ): Promise< void >;

	// A skill of the user's, made and changed in the app: one site's when `siteId` is set,
	// otherwise one of Studio's for all sites. Both writes return the skill's id, which a new
	// name changes.
	createSkill( siteId: string | null, draft: SkillDraft ): Promise< string >;
	getSkill( siteId: string | null, id: string ): Promise< SkillDetails >;
	updateSkill( siteId: string | null, id: string, draft: SkillDraft ): Promise< string >;

	// The bots of the chats on this computer, Studio's own agent included.
	getOrganizationChannels?(): Promise< OrganizationChannel[] >;
	changeOrganizationChannel?(
		change: OrganizationChannelChange
	): Promise< OrganizationChannelResult >;
	getOrganizationBots(): Promise< OrganizationBot[] >;
	getOrganizationChatMembers?( input: ChatMembersInput ): Promise< ChatMemberPolicies >;
	// Adds a bot, or changes the one with the draft's id. Both writes return the bots there are then.
	saveOrganizationBot( draft: BotChange ): Promise< OrganizationBot[] >;
	deleteOrganizationBot( id: string ): Promise< OrganizationBot[] >;
	// The Knowledge pages that the bots on this computer share.
	requestKnowledge( request: KnowledgeRequest ): Promise< KnowledgeResult >;
	// What the bots do on a schedule. A change returns the automations there are then.
	getOrganizationAutomations(): Promise< Automation[] >;
	changeOrganizationAutomation( change: AutomationChange ): Promise< Automation[] >;
	// Moves a bot to a live site, and resolves with the bots left once it has said hello there.
	moveOrganizationBot( id: string, site: string ): Promise< OrganizationBot[] >;

	// One site's skills and instruction files. Switching one off keeps its
	// edits, out of the folders agents read.
	getSiteAgentFiles( siteId: string, kind: SiteAgentFileKind ): Promise< SiteAgentFile[] >;
	setSiteAgentFileEnabled(
		siteId: string,
		kind: SiteAgentFileKind,
		id: string,
		enabled: boolean
	): Promise< void >;
	removeSiteAgentFile( siteId: string, kind: SiteAgentFileKind, id: string ): Promise< void >;
	openSiteAgentFile(
		siteId: string,
		kind: SiteAgentFileKind,
		id: string,
		target: SiteAgentFileOpenTarget
	): Promise< void >;

	// Whether the UI should render a button that opens the app menu via
	// `popupAppMenu`. True only in the Windows/Linux desktop app, which has no
	// native menu bar; macOS has the native application menu and the browser
	// (`studio ui`) has no app menu at all.
	showsAppMenuButton: boolean;

	// Clipboard — routed to the host so it works where the renderer's
	// `navigator.clipboard` is unavailable (e.g. Electron permission denial).
	copyText( text: string ): Promise< void >;

	// Pops the host's native text context menu. Absent in the browser builds,
	// which already have a real one — there the right-click is left alone.
	showTextContextMenu?( context: {
		selectionText: string;
		isEditable: boolean;
		messageText?: string;
		codeText?: string;
		canQuoteSelection?: boolean;
		canSaveImage?: boolean;
	} ): Promise<
		{ action: 'quote-selection'; selectionText: string } | { action: 'save-image' } | undefined
	>;

	openSiteUrl(
		siteId: string,
		relativeUrl?: string,
		options?: { autoLogin?: boolean }
	): Promise< void >;

	// Whether this host overlays macOS window controls ("traffic lights") on the
	// top-left of the content, so the UI must reserve space for them. True only
	// in the macOS desktop app; false on other platforms and in the browser
	// (`studio ui`), where there are no traffic lights. Combined with
	// `isFullscreen` — macOS hides the traffic lights in fullscreen — to decide
	// when to actually leave the gap (see `useTrafficLightSpace`).
	reservesTrafficLightSpace: boolean;
	setTrafficLightState?(
		visible: boolean,
		flyoutOrigin?: { x: number; y: number }
	): Promise< void >;

	// Tells the host which surface the Windows/Linux window-controls overlay is
	// sitting on, so it can repaint them to match (see
	// `useWindowControlsSurface`). Only the Electron host has an overlay.
	setWindowControlsSurface?( surface: 'chrome' | 'content' | 'toolbar' ): Promise< void >;

	// Window state (macOS fullscreen hides traffic lights, so the UI needs
	// to reclaim the space we normally leave for them).
	isFullscreen(): Promise< boolean >;
	onFullscreenChange( listener: ( fullscreen: boolean ) => void ): () => void;

	// Fires whenever a site is created, updated, started, stopped, or deleted.
	// Consumers typically invalidate cached site data in response.
	onSiteEvent( listener: ( event: SiteEvent ) => void ): () => void;
	// Fires whenever a preview site is created, updated or deleted, by anyone.
	onSnapshotEvent( listener: ( event: SnapshotEvent ) => void ): () => void;

	// Fires when the user activates "View > Toggle Panel" (⌘⇧B) in the
	// application menu.
	onTogglePanel( listener: () => void ): () => void;

	// Desktop-only layout accelerators; browser hosts reserve these keys for tabs.
	onSetWorkspaceLayout?( listener: ( layout: WorkspaceLayout ) => void ): () => void;

	// Fires when the user activates the sidebar toggle shortcut or menu command.
	onToggleSidebar( listener: () => void ): () => void;

	// Fires when the user activates "File > Add Site…" (or its keyboard
	// shortcut) in the application menu, or follows a link that adds a site.
	onAddSite( listener: ( payload?: AddSitePayload | void ) => void ): () => void;
	onNewChat( listener: () => void ): () => void;
	onOpenFolder( listener: () => void ): () => void;
	// Desktop links and Spotlight select a site in the Studio workspace.
	onOpenSite( listener: ( payload: { siteId: string } ) => void ): () => void;
	// `pull-site` links from WordPress.com pull a remote site into Studio.
	onPullSite( listener: ( payload: { remoteSiteId: number } ) => void ): () => void;
	// `source` is what the site is created from, when it isn't the Blueprint itself.
	onAddSiteWithBlueprint(
		listener: ( payload: { blueprint: Blueprint; source?: string } ) => void
	): () => void;
	// Tells the host the app now listens for the events links send (Settings, Add
	// site, sync and checkout returns), so a link that arrived earlier opens.
	readyForDeeplinks?(): void;

	// Fires when the user activates "Settings…" (or its keyboard shortcut) in
	// the application menu, or opens a link to one setting.
	onOpenSettings( listener: ( target: { settingId?: string } ) => void ): () => void;

	// Fires when WordPress.com checkout sends the user back after an AI credits
	// top-up (wp-studio://ai-credits-purchased). Desktop only — a browser tab
	// can't receive a custom scheme.
	onAiCreditsPurchased( listener: () => void ): () => void;

	getTourProgress(): Promise< TourProgress >;
	updateTourProgress( patch: TourProgress ): Promise< void >;

	onShowWhatsNew( listener: () => void ): () => void;

	// Fires when the user picks Help ▸ Take a tour in the application menu
	// (desktop only). No-ops where there's no OS menu.
	onReplayTour( listener: () => void ): () => void;

	// Auto-updater status.
	getAppUpdateStatus(): Promise< AppUpdateStatus >;
	checkForAppUpdates(): Promise< void >;
	installAppUpdate(): Promise< void >;
	onAppUpdateStatusChanged( listener: ( status: AppUpdateStatus ) => void ): () => void;

	// Separate from the status above: "already up to date" is a transient answer to a user
	// action, not a lasting state.
	onAppUpdateNotAvailable( listener: ( info: { currentVersion: string } ) => void ): () => void;
}

// Mirrors `AppUpdateStatus` in apps/studio/src/ipc-utils.ts.
export type AppUpdateStatus = (
	| { state: 'idle' | 'checking'; currentVersion: string | null }
	// Found, but the download waits for a click because the network saves data.
	| { state: 'available'; currentVersion: string | null; newVersion: string | null }
	| { state: 'downloading'; currentVersion: string | null; newVersion: string | null }
	| { state: 'ready'; currentVersion: string | null; newVersion: string | null }
	| {
			state: 'error';
			currentVersion: string | null;
			reason: 'read-only-volume' | 'generic';
			detail?: string;
	  }
) & {
	// Set when the user asked for this check, so a dismissed card is shown again.
	requested?: boolean;
};

export interface TourProgress {
	whatsNewSeenVersion?: number;
	step?: OnboardingHints[ 'walkthroughStep' ];
	pause?: OnboardingHints[ 'walkthroughPause' ];
	gallery?: OnboardingHints[ 'walkthroughGallery' ];
}

export type {
	GlobalSkill,
	GlobalSkillSource,
	SiteAgentFile,
	SiteAgentFileKind,
	SkillDetails,
	SkillDraft,
};

export interface UserPreferences {
	editor: SupportedEditor | null;
	browser: SupportedBrowser | null;
	terminal: SupportedTerminal | null;
	colorScheme: ColorScheme;
	// `null` clears it back to "ask every time".
	quitSitesBehavior?: QuitSitesBehavior | null;
	locale: string | undefined;
	// Whether the user shares usage statistics (Tracks). Default true.
	// See `docs/design-docs/analytics-tracks.md`.
	analyticsEnabled: boolean;
	defaultSiteDirectory: string;
	defaultHostingProvider?: SitesProviderId | null;
	studioCliInstalled: boolean;
	// True when the `studio` command on PATH is a standalone (curl) install the
	// app never installs over or uninstalls — the settings toggle disables
	// itself in that case.
	studioCliExternallyManaged: boolean;
	// Ordered provider:model keys shown in the composer's Favorites group.
	pinnedModels?: string[];
	pinnedModelEfforts?: Record< string, Exclude< ThinkingSetting, 'default' > >;
	// The sidebar's Pinned group, in order, as site and chat keys.
	sidebarPins?: string[];
	sidebarSections?: SidebarSection[];
	sidebarGroupOrder?: string[];
	sidebarPinnedSort?: SidebarPinnedSort;
	sidebarSiteOrder?: string[];
	sidebarSiteSort?: SidebarSiteSort;
	sidebarChatSort?: SidebarChatSort;
	sidebarSiteNames?: Record< string, string >;
	// Each site's chats in the order the user dragged them into, by site id.
	sidebarChatOrder?: Record< string, string[] >;
	// The pinned browser shortcuts, in toolbar order.
	previewToolbar?: PreviewToolbarAction[];
	showRecentChats?: boolean;
	// Absent when the host predates the archive confirmation preference.
	followUpBehavior?: 'queue' | 'steer';
	confirmChatArchive?: boolean;
	// Opening a site's chats in the sidebar folds the others.
	autoCollapseSites?: boolean;
	// Start a stopped local site when a chat message is sent to it.
	autoStartSiteOnChat?: boolean;
	openChatOnSiteStart?: boolean;
	hideFrontendAdminBar?: boolean;
	// Save annotation notes for a combined send.
	batchAnnotations?: boolean;
	// Offer a next message in the composer once a reply ends.
	promptSuggestions?: boolean;
	// Multiplayer mode, an experimental feature. Read-only.
	multiplayer?: boolean;
	// Voice input in the composer, an experimental feature. Read-only.
	voiceInput?: boolean;
	// The microphone voice input records, by name. `null` is the system's default.
	microphone?: string | null;
	// The speech model voice input uses.
	speechModel?: SpeechModelId;
	// The experimental features the host offers in Settings, and whether each is on.
	experimentalFeatures?: Partial< Record< ExperimentalFeatureId, boolean > >;
	// Studio Code acts without asking, unless an action could do grave harm
	// beyond a site. Absent when the server predates Auto.
	agentAutoMode?: boolean;
	// Checkpoints saved before each prompt, pull and import. Absent when the server predates them.
	checkpointsEnabled?: boolean;
	// The appearance tint: a `#rrggbb` accent color, and percentages.
	accentColor?: string;
	tintIntensity?: number;
	contrast?: number;
}

export interface AppGlobals {
	platform: string;
	isWindowsStore: boolean;
	// Supplied by the desktop host; browser targets do not have an installed
	// Studio app version to report.
	appVersion?: string;
}

// Subset of UserPreferences that callers can actually mutate. `locale` is
// typed as `SupportedLocale` on the write side because only locales we ship
// translations for can be persisted.
export type WritableUserPreferences = Omit<
	UserPreferences,
	| 'locale'
	| 'studioCliExternallyManaged'
	| 'multiplayer'
	| 'voiceInput'
	| 'experimentalFeatures'
	| 'sidebarSections'
	| 'sidebarSiteNames'
	| 'pinnedModelEfforts'
	| 'pinnedModels'
> & {
	locale: SupportedLocale;
	pinnedModelChange: PinnedModelChange;
	pinnedEffortChange: { key: string; level: Exclude< ThinkingSetting, 'default' > | null };
	experimentalFeatureChange: { id: ExperimentalFeatureId; enabled: boolean };
	sidebarPinToAdd: string;
	sidebarSiteNameChange: SidebarSiteNameChange;
	sidebarSectionChange: SidebarSectionChange;
};

// Attributes a preference write to an in-app surface for settings-change Tracks
// events. `channel`/`ui_version` are attached by the desktop wrapper — not here.
export interface PreferenceChangeSource {
	surface: 'onboarding' | 'settings';
}

export interface CreateSiteParams {
	name: string;
	path: string;
	phpVersion?: SupportedPHPVersion;
	fileAccess?: SiteFileAccess;
	wpVersion?: string;
	customDomain?: string;
	enableHttps?: boolean;
	adminUsername?: string;
	adminPassword?: string;
	adminEmail?: string;
	// Creates the local shell without starting its server. Connect onboarding
	// uses this so remote content lands before the first local start.
	skipStart?: boolean;
	// The selected Library Blueprint, a path or URL, a picked file, or the Blueprint
	// itself. The site's name, domain and versions win over it.
	blueprint?: BlueprintSource;
	// A static HTML site folder or an http(s) URL, imported by `studio site create --from`.
	// It can't be combined with `blueprint`.
	staticImportSource?: string;
	// Telemetry hint for the `studio_site_created` Tracks event. `import`/`sync` are set by the
	// onboarding flows that create a blank site before populating it.
	flowType?: TracksSiteCreateFlowType;
}

export type BlueprintSource =
	| string
	| File
	| Blueprint
	| { librarySlug: string; blueprint: Blueprint; bundleUrl?: string };

export interface ProposedSitePath {
	path: string;
	isEmpty: boolean;
	isWordPress: boolean;
	isNameTooLong?: boolean;
}

export interface SelectedSiteFolder {
	file?: { path: string; name: string };
	blueprint?: Blueprint;
	path: string;
	name: string;
	isEmpty: boolean;
	isWordPress: boolean;
	// A folder of static HTML with no WordPress install, which can be imported as a new site.
	isStaticSite?: boolean;
}

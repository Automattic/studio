import type { SiteInfo } from './types';
import type { Completer } from '@studio/agent/core/completion';
import type { ImageGenerator } from '@studio/agent/core/image-generation';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { SiteListItem } from '@studio/common/lib/cli-events';
import type { StudioFeedback } from '@studio/common/lib/feedback';
import type {
	TracksAiIdentity,
	TracksEventName,
	TracksProps,
} from '@studio/common/lib/record-tracks-event';
import type { UiControlAction, UiControlResult } from '@studio/agent/protocol/ui-control';
import type {
	UserPreferences,
	UserPreferencesPatch,
} from '@studio/common/lib/user-settings/user-preferences';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';
import type { WpEnvironmentType } from '@studio/common/lib/wp-environment-type';
import type { AgentTerminals } from '@studio/common/lib/terminal/types';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';
import type { SiteStatus } from '@studio/common/types/site-status';
import type { Snapshot } from '@studio/common/types/snapshot';
import type { SyncSite } from '@studio/common/types/sync';
import type {
	DnsChanges,
	DnsRecord,
	DomainAvailability,
	DomainKind,
	DomainNameservers,
	DomainOrder,
	LiveSiteAccess,
	LiveSiteOpenOptions,
	ProviderSites,
	SitesProviderId,
	SiteDomain,
} from '@studio/providers';

type ProgressCallback = ( message: string, update?: boolean ) => void;

// A local site as the agent's tools see it.
export interface HostSite {
	id: string;
	name: string;
	path: string;
	url: string;
	phpVersion: string;
	adminUsername?: string;
	adminPassword?: string;
}

export interface WpCliOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

// What `studio create` takes besides the site's name and folder. `blueprint` is what
// `--blueprint` accepts: a URL, a file, folder or zip on this computer, or a Library slug.
interface HostSiteCreateOptions {
	wpVersion?: string;
	phpVersion?: SupportedPHPVersion;
	blueprint?: string;
	fileAccess?: SiteFileAccess;
	customDomain?: string;
	enableHttps?: boolean;
	adminUsername?: string;
	adminEmail?: string;
}

// What `studio site set` changes. An empty `customDomain` removes the site's domain.
interface HostSiteSetOptions extends Omit< HostSiteCreateOptions, 'blueprint' > {
	name?: string;
	port?: number;
	xdebug?: boolean;
	phpWorkers?: number;
	debugLog?: boolean;
	debugDisplay?: boolean;
	scriptDebug?: boolean;
	environmentType?: WpEnvironmentType;
}

// The site operations the tools run. Site operations belong to the app: the
// CLI runs its own commands, so each operation has one implementation.
interface HostSites {
	resolve( nameOrPath: string ): Promise< HostSite >;
	findByFolder( folder: string ): Promise< HostSite | undefined >;
	// The file with the certificate an HTTPS site serves. It is from Studio's own authority, which the
	// computer may not trust.
	certificate?( site: HostSite ): Promise< string | undefined >;
	all(): Promise< HostSite[] >;
	list(): Promise< Omit< SiteListItem, 'adminPassword' >[] >;
	status( site: HostSite ): Promise< SiteStatus >;
	// Without a version, the site gets the recommended PHP and an auto-updating WordPress.
	create(
		name: string,
		sitePath: string,
		onProgress: ProgressCallback,
		options?: HostSiteCreateOptions
	): Promise< void >;
	// A running site restarts when a setting needs it.
	set( site: HostSite, options: HostSiteSetOptions, onProgress: ProgressCallback ): Promise< void >;
	// `signal` stops a start that is still in progress.
	start( site: HostSite, onProgress: ProgressCallback, signal?: AbortSignal ): Promise< void >;
	stop( site: HostSite, onProgress: ProgressCallback ): Promise< void >;
	// `warnings` names what the delete left behind, such as files it could not move to trash.
	delete(
		site: HostSite,
		deleteFiles: boolean,
		onProgress: ProgressCallback
	): Promise< { warnings: string[] } >;
	isRunning( site: HostSite ): Promise< boolean >;
	// The copy is stopped.
	copy(
		site: HostSite,
		onProgress: ProgressCallback
	): Promise< Pick< HostSite, 'name' | 'path' > >;
	import( site: HostSite, file: string, onProgress: ProgressCallback ): Promise< void >;
	export(
		site: HostSite,
		file: string,
		mode: 'full' | 'db' | 'blueprint',
		onProgress: ProgressCallback
	): Promise< void >;
	// `signal` stops the command while it runs.
	wpCli( site: HostSite, args: string[], signal?: AbortSignal ): Promise< WpCliOutput >;
}

// Preview sites: temporary WordPress.com copies of a local site.
// `tracks` is the agent session making the change, for the host to add to the events it records.
interface HostPreviews {
	list( site: HostSite ): Promise< Snapshot[] >;
	create(
		site: HostSite,
		onProgress: ProgressCallback,
		tracks?: TracksAiIdentity
	): Promise< Snapshot >;
	update(
		site: HostSite,
		hostname: string,
		overwrite: boolean,
		onProgress: ProgressCallback,
		tracks?: TracksAiIdentity
	): Promise< Snapshot >;
	delete(
		hostname: string,
		onProgress: ProgressCallback,
		tracks?: TracksAiIdentity
	): Promise< void >;
}

// A remote site a local site is connected to, on any provider.
export interface HostRemoteSite {
	provider: SitesProviderId;
	site: ProviderSites[ SitesProviderId ] & {
		lastPushTimestamp?: string | null;
		lastPullTimestamp?: string | null;
	};
}

// Push and pull return the remote site they synced with, or nothing when the
// user backed out. A remote site is named as `formatRemoteSite` writes it, or by
// a WordPress.com site's URL or ID.
// `signal` asks a sync to stop, which a host that can stop one does while stopping is safe.
interface HostSync {
	// The remote sites the local site is connected to, on every provider this
	// host publishes to.
	connectedSites( site: HostSite ): Promise< HostRemoteSite[] >;
	// `overwriteLiveChanges` pushes the database even though the live site changed since the
	// last sync; without it, such a push fails and says what changed.
	push(
		site: HostSite,
		options: string,
		remoteSite: string | undefined,
		onProgress: ProgressCallback,
		signal?: AbortSignal,
		flags?: { overwriteLiveChanges?: boolean }
	): Promise<
		| ( Pick< SyncSite, 'name' | 'url' > &
				Partial< Pick< SyncSite, 'isStaging' | 'environmentType' > > )
		| undefined
	>;
	pull(
		site: HostSite,
		options: string,
		remoteSite: string | undefined,
		onProgress: ProgressCallback,
		signal?: AbortSignal
	): Promise<
		| ( Pick< SyncSite, 'name' | 'url' > &
				Partial< Pick< SyncSite, 'isStaging' | 'environmentType' > > )
		| undefined
	>;
}

// WordPress.com, as the signed-in user.
interface HostWpcom {
	// The user's access token, or nothing when signed out.
	token(): Promise< string | undefined >;
	// The signed-in user's sites; empty when signed out.
	sites(): Promise< unknown[] >;
	// A REST request; throws when signed out. An empty `apiNamespace` in `query`
	// means the WordPress.com REST API v1.1.
	request(
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		path: string,
		query: Record< string, unknown >,
		body?: Record< string, unknown >
	): Promise< unknown >;
	// The folder `wpcom_request` reads request bodies from.
	payloadsDirectory: string;
}

// Domains on WordPress.com, as the signed-in user. `remoteSite` names a WordPress.com site by
// its ID or address. Buying ends at a checkout the user opens: nothing here pays.
interface HostDomains {
	search(
		query: string,
		options: { count?: number; tlds?: string[]; remoteSite?: string }
	): Promise< DomainAvailability[] >;
	check( domains: string[], remoteSite?: string ): Promise< DomainAvailability[] >;
	// The site's domains, or every domain of the account.
	list( remoteSite?: string ): Promise< SiteDomain[] >;
	add(
		domain: string,
		options: { kind?: DomainKind; authCode?: string; remoteSite?: string },
		onProgress: ProgressCallback,
		tracks?: TracksAiIdentity
	): Promise< DomainOrder >;
	setPrimary( domain: string, remoteSite: string ): Promise< void >;
	dns( domain: string ): Promise< DnsRecord[] >;
	// `nameservers` comes back when they aren't WordPress.com's, which its records need.
	updateDns(
		domain: string,
		changes: DnsChanges
	): Promise< { records: DnsRecord[]; nameservers?: DomainNameservers } >;
	// Sets them first when given: a host's, or `wpcom` for WordPress.com's.
	nameservers( domain: string, set?: string[] | 'wpcom' ): Promise< DomainNameservers >;
}

interface HostTracks {
	record( event: TracksEventName, props: TracksProps ): Promise< void >;
}

// What an app that shows the conversation does for the agent.
export interface StudioAgentUi {
	// Shows a tool's result in the conversation, such as a site preview or an image.
	showArtifact( artifact: StudioChatArtifactData ): Promise< void > | void;
	// Reloads the site preview the app shows.
	reloadPreview(): void;
	// The terminals the app shows next to a site's preview, when it has them.
	terminals?: AgentTerminals;
	// Does something in the app as the user would, such as opening a tab or archiving a chat,
	// and returns what the app answers: the ui_* tools.
	control?( action: UiControlAction, signal?: AbortSignal ): Promise< UiControlResult >;
	// The app's settings, in the config file every Studio app shares: the ui_settings tool.
	settings?: {
		read(): Promise< UserPreferences >;
		// Saves the patches in order, then tells the app that shows the chat which keys changed.
		write( patches: UserPreferencesPatch[], keys: string[] ): Promise< void >;
	};
}

// Returns what the command prints, also when a step of it failed.
export type HostBrowserSession = (
	args: string[],
	signal?: AbortSignal
) => Promise< Record< string, unknown > >;

export interface HostDesignModel {
	// The provider that runs it.
	id: string;
	provider: string;
	label: string;
}

// What the app running the agent provides. The agent never imports an app:
// everything it needs from one comes through here. Operations return their
// result and throw when they fail; progress goes to `onProgress`.
export interface StudioAgentHost {
	// The folder Studio's sites live in. The file tools are rooted here.
	sitesRoot: string;

	sites: HostSites;
	previews: HostPreviews;
	sync: HostSync;
	wpcom: HostWpcom;
	domains: HostDomains;
	tracks: HostTracks;

	// Optional: each one a host provides turns on the tools, and the prompt text,
	// that need it.

	// A Studio UI shows the conversation: tool results show in it as chat
	// artifacts, and refresh_browser is offered.
	ui?: StudioAgentUi;
	// Where images the agent makes, such as screenshots, are saved; a temporary
	// folder when absent or null.
	imagesDirectory?(): Promise< string | null > | string | null;
	// The conversation follows a site the agent creates.
	selectSite?( site: SiteInfo ): Promise< void > | void;
	// Image generation through a connected provider that offers it, or nothing
	// when none does: generate_images and the imagery prompt sections.
	imageGenerator?(): Promise< ImageGenerator | undefined >;
	// The model that designs a site: the design model of the provider the user picked from
	// `designModels`, otherwise of the chat's.
	completer?( provider?: string ): Promise< Completer | undefined >;
	// The models the user can pick from to design a site, the recommended one first.
	designModels?(): Promise< HostDesignModel[] >;
	// The agent is another app's, whose model no tool can call: it designs a site by answering the
	// design steps' questions itself, unless the user picks from `designModels`.
	agentDesigns?: boolean;
	// Opens a live site, as `<provider>:<id>`, whose provider lets the agent change it with WP-CLI
	// and its files; nothing for another provider's. The file tools and the tools that change a site then work there.
	openLiveSite?(
		remoteSite: string,
		options?: LiveSiteOpenOptions
	): Promise< LiveSiteAccess | undefined >;
	// Runs a WP Codebox `browser-session` command, for the site_test tools; nothing while they're off.
	browserSession?(): HostBrowserSession | undefined;
	// Sends a feedback report to the WordPress Studio team as the signed-in user,
	// returning the ID the service assigned it: send_feedback and the feedback skill.
	sendFeedback?( feedback: StudioFeedback ): Promise< { feedbackId: number } >;
}

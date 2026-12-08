import type { SiteInfo } from './types';
import type { ImageGenerator } from '@studio/agent/node/image-generation';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { SiteListItem } from '@studio/common/lib/cli-events';
import type { StudioFeedback } from '@studio/common/lib/feedback';
import type {
	TracksAiIdentity,
	TracksEventName,
	TracksProps,
} from '@studio/common/lib/record-tracks-event';
import type { FrontendCreateChoice, SiteFrontend } from '@studio/common/lib/site-frontend';
import type { SiteStatus } from '@studio/common/types/site-status';
import type { Snapshot } from '@studio/common/types/snapshot';
import type { SyncSite } from '@studio/common/types/sync';
import type { ProviderSites, SitesProviderId } from '@studio/providers';

type ProgressCallback = ( message: string, update?: boolean ) => void;

// A local site as the agent's tools see it.
export interface HostSite {
	id: string;
	name: string;
	path: string;
	url: string;
	phpVersion: string;
	adminPassword?: string;
	// Present for headless sites.
	frontend?: SiteFrontend;
}

interface WpCliOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

// The site operations the tools run. Site operations belong to the app: the
// CLI runs its own commands, so each operation has one implementation.
interface HostSites {
	resolve( nameOrPath: string ): Promise< HostSite >;
	findByFolder( folder: string ): Promise< HostSite | undefined >;
	all(): Promise< HostSite[] >;
	list(): Promise< Omit< SiteListItem, 'adminPassword' >[] >;
	status( site: HostSite ): Promise< SiteStatus >;
	// With `frontend`, creates a headless site: WordPress plus a frontend project.
	create(
		name: string,
		sitePath: string,
		onProgress: ProgressCallback,
		options?: { frontend?: FrontendCreateChoice }
	): Promise< void >;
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
	import( site: HostSite, file: string, onProgress: ProgressCallback ): Promise< void >;
	export(
		site: HostSite,
		file: string,
		mode: 'full' | 'db',
		onProgress: ProgressCallback
	): Promise< void >;
	// `signal` stops the command while it runs.
	wpCli( site: HostSite, args: string[], signal?: AbortSignal ): Promise< WpCliOutput >;
	// Headless sites only: restarts the frontend process Studio supervises.
	frontendRestart( site: HostSite, onProgress: ProgressCallback ): Promise< void >;
	// Headless sites only: the last `lines` lines of the frontend's output.
	frontendLogs( site: HostSite, lines: number ): Promise< string >;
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
	push(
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

interface HostTracks {
	record( event: TracksEventName, props: TracksProps ): Promise< void >;
}

// What an app that shows the conversation does for the agent.
export interface StudioAgentUi {
	// Shows a tool's result in the conversation, such as a site preview or an image.
	showArtifact( artifact: StudioChatArtifactData ): Promise< void > | void;
	// Reloads the site preview the app shows.
	reloadPreview(): void;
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
	// Sends a feedback report to the WordPress Studio team as the signed-in user,
	// returning the ID the service assigned it: send_feedback and the feedback skill.
	sendFeedback?( feedback: StudioFeedback ): Promise< { feedbackId: number } >;
}

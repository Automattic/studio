import type { AnthropicConfig } from './anthropic/config';
import type { GeminiConfig } from './gemini/config';
import type { GithubCopilotConfig } from './github-copilot/config';
import type { LocalLlmConfig } from './local-llm/config';
import type { MetaConfig } from './meta/config';
import type { AiModelId, ThinkingLevel } from './models';
import type { OpenaiConfig } from './openai/config';
import type { OpenrouterConfig } from './openrouter/config';
import type { SpacefastConfig } from './spacefast/config';
import type { Space } from './spacefast/descriptor';
import type { SshSite } from './ssh/descriptor';
import type { WpcomConfig } from './wpcom/config';
import type { PullSyncOptions, PushSyncOptions, SyncSite } from './wpcom/sites/site';
import type { XaiConfig } from './xai/config';
import type {
	Api,
	AssistantMessageEventStream,
	Model,
	SimpleStreamOptions,
	TranscriptContext,
} from '@earendil-works/pi-ai';
import type { ComponentType, ReactNode } from 'react';
import type { z } from 'zod';

// What Studio stores for each provider.
// The app the user writes from, as an agent names it: `label` is shown, such as "WordPress Studio".
export interface AgentClient {
	name: string;
	label: string;
}

// A person or one of the site's agents, as Agents API names who a message mentions.
export interface Mention {
	type: 'user' | 'agent';
	id: string;
}

export interface SiteAgentOptions {
	agentId: string;
	sessionId: string;
	model?: string;
	client?: AgentClient;
	// Who the message mentions.
	mentions?: Mention[];
	files?: SiteConversationFile[];
	answer?: SiteQuestionAnswer;
	// What others said in the chat since the agent's last reply, which its site doesn't have.
	missed?: string;
}

export interface ProviderConfigs {
	wpcom: WpcomConfig;
	anthropic: AnthropicConfig;
	openai: OpenaiConfig;
	gemini: GeminiConfig;
	'github-copilot': GithubCopilotConfig;
	meta: MetaConfig;
	xai: XaiConfig;
	openrouter: OpenrouterConfig;
	spacefast: SpacefastConfig;
	'local-llm': LocalLlmConfig;
	// No account: the user's own SSH setup reaches the sites.
	ssh: undefined;
}

export type ProviderId = keyof ProviderConfigs;

// The providers that serve AI models: all but the ones that only host sites.
export type AiProviderId = Exclude< ProviderId, 'spacefast' | 'ssh' >;

// The remote sites of each provider that offers them.
export interface ProviderSites {
	wpcom: SyncSite;
	spacefast: Space;
	ssh: SshSite;
}

export type SitesProviderId = keyof ProviderSites;

// A provider's remote site, or the base every remote site shares.
export type ProviderSite< Id extends ProviderId > = Id extends SitesProviderId
	? ProviderSites[ Id ]
	: RemoteSite;

export interface AiModel< Id extends string = string > {
	// Stable, stored in sessions; the same id in two providers is the same model.
	id: Id;
	label: () => string;
	// Defaults to true. Text-only models must not advertise vision they lack:
	// screenshot tool results are images.
	supportsImages?: boolean;
	// UI gating only: pickers disable the model unless purchased AI credits
	// remain (Automatticians exempt). The provider enforces access.
	requiresPaidAiCredits?: boolean;
	// Defaults to true. Whether a chat can set how much the model thinks (`ThinkingLevel`).
	thinking?: boolean;
}

// The values a form asks for: a flat object of strings. Each field's metadata (`.meta()`) gives
// its `title`, `description` and `examples`, and `writeOnly: true` marks a secret, which is never
// shown back. Surfaces read it with `getFormFields`.
export type FormSchema = z.ZodObject< Record< string, z.ZodType< string > > >;

// One way a provider's account connects. Studio hands what the user gave, or
// what came back from the provider's site, to the provider's `connect` with the
// method's id, and the provider turns it into the config to store.
export type ConnectMethod = {
	// Stable: stored configs record it.
	id: string;
	// What the user picks to connect this way, such as "API key".
	label: () => string;
	// What to do before connecting, in Markdown.
	instructions?: () => string;
	// Only a process on the user's computer can run it, such as the Desktop app, `studio ui`'s
	// server or the CLI: a Studio running elsewhere can't reach what it checks.
	hostOnly?: boolean;
} & (
	| // A form rendered from `input`.
	{ kind: 'form'; input: () => FormSchema }
	// Approving access on the provider's site, which redirects back to the app:
	// the Studio sign-in, which each app receives its own way.
	| { kind: 'redirect' }
	// Signing in on the provider's site, which redirects back to an address on
	// this computer where Studio listens.
	| { kind: 'loopback'; callbackPath?: string }
	// Approving a code on the provider's site while Studio waits.
	| { kind: 'device' }
);

// What a provider looks like in the apps, from `getProviderUi` in `@studio/providers/ui`. Each part
// is optional: without it, the apps show their default.
export interface ProviderUi< Site extends RemoteSite = RemoteSite > {
	// The form describing a site of a provider with `sites.connect`.
	ConnectForm?: ComponentType< ConnectFormProps >;
	// What the publish panel shows under a connected site, such as its plan.
	SiteRows?: ComponentType< SiteRowsProps< Site > >;
	// What the publish panel asks before creating a site, such as its Spacefast team.
	NewSiteRows?: ComponentType< NewSiteRowsProps >;
}

export interface NewSiteRowsProps {
	// The choices so far, which Studio passes to the services' `create` and `creationVisibility`.
	input: Record< string, string >;
	disabled: boolean;
	onChange( input: Record< string, string > ): void;
	// Runs one of the services' actions on the computer.
	run( action: string, input?: Record< string, string > ): Promise< unknown >;
	// The panel's own picker row, so a provider's rows look like the rest.
	SelectRow: ComponentType< SelectRowProps >;
}

export interface SelectRowProps {
	icon: ReactNode;
	label: string;
	value: string;
	options: { value: string; label: string }[];
	disabled?: boolean;
	onChange( value: string ): void;
}

export interface SiteRowsProps< Site extends RemoteSite = RemoteSite > {
	site: Site;
	disabled: boolean;
	run( action: string, input?: Record< string, string > ): Promise< unknown >;
	openUrl( url: string ): void;
	// The panel's own row, so a provider's rows look like the rest.
	Row: ComponentType< SiteRowProps >;
}

interface SiteRowProps {
	icon: ReactNode;
	label: string;
	trailing?: ReactNode;
	disabled?: boolean;
	onClick(): void;
}

// What Studio gives a provider's own connect form.
export interface ConnectFormProps {
	findOnly?: boolean;
	initialValues?: Record< string, string >;
	disabled: boolean;
	// Studio is reaching the site the form described.
	pending: boolean;
	error?: string;
	// Reaches the site the values describe, with the services' `resolve`.
	onSubmit( input: Record< string, string > ): void;
	// Runs one of the services' actions on the computer.
	run( action: string, input?: Record< string, string > ): Promise< unknown >;
	// What the site is for, in place of the form's own description.
	description?: string;
}

// What surfaces show of a connected account; never the credential itself.
export interface AccountDetails {
	// The method it connected with.
	method: string;
	// Who or what is connected, such as an email or the start of a key.
	summary?: string;
	// Something to know when using it, such as whose plan pays for it.
	note?: string;
	// The provider's models this account can run, when its plan or its owner decides which:
	// surfaces offer only these. Without it, the account runs every model the provider lists.
	models?: AccountModel[];
	links?: { label: string; url: string }[];
}

// A model an account offers. One from a provider's catalog carries what surfaces show of it.
export interface AccountModel {
	id: AiModelId;
	label?: string;
	supportsImages?: boolean;
	thinking?: boolean;
}

// A model in a provider's catalog, as the account's owner picks from it.
export interface CatalogModel {
	id: AiModelId;
	label: string;
	supportsImages: boolean;
	reasoning?: boolean;
	contextWindow?: number;
	maxTokens?: number;
	// What tells it apart in a list, such as its price and context size.
	details?: string;
	// One of the models the provider lists, which run Studio Code's tools well.
	recommended?: boolean;
}

// A connection `start` began on the provider's site: the user goes to `url`,
// approving `code` when there is one, and `connect` takes `handoff` back.
export interface PendingConnect {
	url: string;
	code?: string;
	handoff: Record< string, string >;
}

// What a sign-in starts from. `hostId` stays the same on this computer, and
// `remembered` is what the provider's `remember` kept from an earlier sign-in.
export interface ConnectContext {
	// Where a loopback sign-in comes back to.
	redirectUri?: string;
	hostId: string;
	remembered?: Record< string, string >;
}

export type SiteActivationStep = 'eligibility' | 'initiate' | 'status';

export type SiteActivationResult =
	| {
			step: 'eligibility';
			eligible: boolean;
			errors: string[];
			warnings: {
				name?: string;
				description: string;
				addressChange?: { from: string; to: string };
			}[];
	  }
	| { step: 'initiate' }
	| {
			step: 'status';
			// `none` when the site has never started a transfer.
			status: 'none' | 'pending' | 'completed' | 'failed';
			startedAt?: string;
	  };

export interface SiteLink {
	title: string;
	url: string;
}

// How Studio presents a provider's remote sites, so the publish panel names no provider.
export interface ProviderSitesInfo< Site extends RemoteSite = RemoteSite > {
	// What a site there is, in a few words, for the destination picker.
	summary: () => string;
	// Who can see the provider's sites, which the services' `visibility` reads and sets.
	visibility?: {
		options(
			current?: SiteVisibilityDetails[ 'visibility' ]
		): { value: SiteVisibility; label: string; description: string; disabled?: boolean }[];
		// Where the site's access is managed on the provider, when Studio can't set all of it.
		manage( site: Site ): SiteLink | undefined;
	};

	// The provider also builds previews; an upgraded one is a site the user keeps.
	previews?: {
		isUpgraded?( site: Site ): boolean;
	};
	// The largest archive a push sends, in bytes.
	maxPushSize?: number;
	// Whether Studio pulls a site back; without it, Studio only publishes.
	pull: boolean;
	// Whether a push or pull can include only part of the site.
	selective: boolean;
	// Whether the site can list and restore checkpoints from pushes over SSH.
	serverCheckpoints?( site: Site ): boolean;
	// What a push sends: the site's WordPress archive, or a static export of its pages.
	content: 'archive' | 'static';
	// How a new site is made: a checkout on the provider's site, which then
	// connects the site to the local one, or created right away from Studio. Without it, the
	// user only connects sites they already have.
	newSite?: 'checkout' | 'create';
	// The form that describes a site the account doesn't list, which the services' `resolve` checks
	// by reaching the site. `hostOnly` as for an account's connect method.
	connect?: { input: () => FormSchema; hostOnly?: boolean };
	// What the panel says before a site is connected, and where to learn more about the provider.
	intro: { title: () => string; description: () => string; learnMoreUrl?: string };
	// Facts about a connected site, and links to manage it on the provider, in the order shown.
	describe( site: Site ): {
		details: { title: string; value: string }[];
		links: SiteLink[];
	};
	// Why the site can't be published to or pulled from now, or null.
	issue?( site: Site, direction: 'push' | 'pull' ): string | null;
	// Where the user can resolve a site issue on the provider.
	issueAction?( site: Site ): SiteLink | undefined;
	// Whether the site offers in-app hosting activation, when it is ready to use, and whether it
	// may be finishing a recent activation.
	activation?: {
		available( site: Site ): boolean;
		ready( site: Site ): boolean;
		settling( site: Site ): boolean;
	};
	// Something to know before pushing the local site, which doesn't block it.
	pushWarning?( site: Site, local: { multisite?: boolean } ): string | null;
	// Whether the site keeps backups a selective pull can browse.
	hasBackups?( site: Site ): boolean;
	// Fills stored connections in from the account's current sites.
	withDetails?< Connection extends Site >( connections: Connection[], sites: Site[] ): Connection[];
	// Whether the agent works on the account's site directly, which live mode lists. Without it,
	// live mode leaves the provider out.
	live?( site: Site ): boolean;
	// Whether the account can chat with the site's own agents but not change the site, so Studio's
	// agent can't work there.
	agentsOnly?( site: Site ): boolean;
	// What the user does on the provider before the agent can work on one of the sites `live` lists,
	// which its chats show in place of sending.
	liveIssue?( site: Site ): { message: string; link: SiteLink } | undefined;
}

// How a provider's account connects, and what surfaces show of it.
interface ProviderAccount< Config > {
	// What Studio stores.
	configSchema: z.ZodType< Config >;
	// The first is the default.
	methods: readonly [ ConnectMethod, ...ConnectMethod[] ];
	describe( config: Config ): AccountDetails;
	// When the config stops working, in milliseconds since the epoch.
	expiresAt?( config: Config ): number | undefined;
	// What to keep once the provider rejects the config, so signing in again
	// continues the same registration with it; never a credential.
	remember?( config: Config ): Record< string, string > | undefined;
	// Who the config signs in as, when connections belong to one account: Studio lists a
	// connection only while the account that made it is connected.
	owner?( config: Config ): string | undefined;
}

// A provider as surfaces show it: browser-safe data, from `getProvider`.
export interface Provider< Config = unknown, Site extends RemoteSite = RemoteSite > {
	id: ProviderId;
	// Brand name, not translated.
	label: string;
	description?: () => string;
	learnMoreUrl?: string;
	// Still being tested: surfaces mark it Beta next to its name.
	beta?: boolean;
	// The provider's mark: an SVG document, which may draw in `currentColor`.
	icon?: string;
	// The provider's logo in its brand colors: a square SVG document that fills its canvas,
	// which surfaces round into a tile like an app icon. Surfaces fall back to `icon` without one.
	logo?: string;
	ai?: {
		models: readonly AiModel< AiModelId >[];
		defaultModel: AiModelId;
		// The default when the account has paid AI credits left.
		paidDefaultModel?: AiModelId;
		// The model that designs a site, whatever model the chat is on; the chat's without one.
		designModel?: AiModelId;
		// The cheapest model, for a short call beside the chat such as suggesting the next message:
		// one model, or the one that goes with the chat's. Without one, Studio makes no such call.
		cheapModel?: AiModelId | ( ( chatModel: AiModelId ) => AiModelId | undefined );
		// Whether the account generates images; without it, the provider doesn't.
		generatesImages?( config: Config ): boolean;
		// The provider runs more models than it lists: the account's owner picks which to offer
		// from its catalog, whose ids start with one of `prefixes`, such as `openrouter/`.
		catalog?: { prefixes: readonly string[] };
		// The models run on a server the user runs: chats on them need no internet, and analytics
		// never name them, since the user does.
		local?: boolean;
	};
	sites?: ProviderSitesInfo< Site >;
	// Without one, such as SSH's, there is nothing to connect, and the provider counts as connected.
	account?: ProviderAccount< Config >;
}

// A turn failed because the provider no longer accepts the account's key or sign-in; the message
// is for the user.
export interface RefusedCredentials {
	message: string;
	refusedBy: ProviderId;
}

// A failure another try can clear, or that pi compacts the conversation for. pi decides on the
// provider's own error, so that one stays, and `message` is what the user reads if the turn ends.
export interface RetryableFailure {
	message: string;
	retryable: true;
}

// Everything the runtime needs to register one model with pi.
export interface AiConnection {
	piProvider: string;
	apiKey: string;
	headers?: Record< string, string >;
	model: Model< Api >;
	// The upstream alias sent on the wire when it differs from the model id.
	requestModelId?: string;
	// Says a stream error for the user; `undefined` keeps it. A string ends the turn, a
	// `RetryableFailure` leaves pi to retry, and `RefusedCredentials` also has the chat offer to
	// connect the provider again.
	rewriteError?: ( message: string ) => string | RefusedCredentials | RetryableFailure | undefined;
	// `model.contextWindow` is exactly the context the server runs the model with: the runtime
	// compacts to fit it and never sends a request it can't hold, and a turn that still can't fit
	// ends with `overflowMessage`.
	exactContextWindow?: { overflowMessage: string };
	// Runs the turn itself in place of pi's stream for `model.api`: a connection to an agent, which
	// keeps its own tools, memory and conversation, rather than to a model.
	stream?: (
		model: Model< Api >,
		context: TranscriptContext,
		options?: SimpleStreamOptions
	) => AssistantMessageEventStream;
}

// A picture an image request paints from.
export interface ImageReference {
	bytes: Uint8Array;
	mediaType: string;
}

export interface GenerateImageRequest {
	prompt: string;
	aspectRatio?: string;
	// Pixels, `<width>x<height>`; a provider paints the nearest canvas it renders.
	size?: string;
	quality?: 'low' | 'medium' | 'high';
	references?: ImageReference[];
}

export interface GenerateImageResult {
	ok: boolean;
	// A WebP.
	bytes?: Uint8Array;
	error?: string;
	// Rejected by a safety filter; rewriting the prompt may get it through.
	filtered?: boolean;
}

// What a push sends: the site's WordPress archive (a readable stream of the file), or a
// static export of its pages, each file read when the provider uploads it.
export type PushContent =
	| { kind: 'archive'; file: { pipe: unknown }; name: string; size: number }
	| { kind: 'files'; files: PushFile[] };

export interface PushFile {
	// Relative to the export's root, with `/` separators.
	path: string;
	size: number;
	read(): Promise< Uint8Array >;
}

// The steps of a push on the provider's side, after Studio built the content.
// `progress` is the step's own percentage, when the provider reports one.
export interface PushStatus {
	phase:
		| 'uploading'
		// Another import is running on the remote site, which takes one at a time.
		| 'waitingForRemote'
		| 'creatingRemoteBackup'
		| 'applyingChanges'
		| 'finishing'
		| 'launching';
	progress?: number;
}

// What changed on a live site since a given time: posts (of any type) and pieces of the site's
// design (templates, template parts, navigation menus, synced patterns, global styles) modified,
// and comments made.
export interface LiveChanges {
	posts: number;
	comments: number;
	siteDesign: number;
	// WooCommerce orders placed or updated, for a provider that can read them.
	orders?: number;
}

export type SiteVisibility = 'public' | 'coming-soon' | 'private';
export type SiteCreationVisibility = Extract< SiteVisibility, 'public' | 'private' >;
// A site to create on a provider. `input` is what the provider's `NewSiteRows` chose.
export interface NewSite {
	name: string;
	visibility?: SiteCreationVisibility;
	input?: Record< string, string >;
}
export interface SiteVisibilityDetails {
	visibility: SiteVisibility | 'unknown';
	availableValues?: SiteVisibility[];
	message?: string;
	// Where to fix what `message` describes, in place of `ProviderSitesInfo.visibility.manage`.
	link?: SiteLink;
	url: string;
	launchStatus?: string;
}
// What Studio reads of any provider's remote site.
export interface RemoteSite {
	visibility?: SiteVisibility;
	launchStatus?: string;
	id: string | number;
	name: string;
	url: string;
	// Whether the site can have channels independently of the user's access to a bot.
	hasChannels?: boolean;
	// The agents the site runs, which a chat can talk to in place of Studio's
	// (`SitesServices.agent`).
	agents?: SiteAgent[];
}

// An agent a site runs, with its own tools, memory and conversations.
export interface SiteAgent {
	id: string;
	// As the site names it, not translated.
	name: string;
	// The agent's avatar as a data: URL, read when the site was connected.
	icon?: string;
	// The models the agent offers to run on, when the site lets the user pick one.
	models?: { id: string; name: string }[];
	defaultModel?: string;
}

export interface SiteBotWait {
	agent: string;
	wait_id: string;
	wake_at: string;
	reason?: string | null;
}

export type SiteBotWaitAction = 'wake_now' | 'cancel';

export interface SiteConversationStatus {
	// Older sites omit these fields.
	activeAgents?: string[];
	nextAgents?: string[];
	waitingAgents?: SiteBotWait[];
	activity?: { agent: string; run_id: string; label: string }[];
	offlineAgents?: string[];
	needsYouAgents?: string[];
}

// A conversation a site's agent keeps on the site. The id is also the id of the Studio chat it
// belongs to, if it started in one.
export interface SiteConversationSummary extends SiteConversationStatus {
	id: string;
	title?: string;
	// When its latest message was written.
	updatedAt?: string;
	channelId?: string;
	// The person's own membership, when they can leave. Older sites don't say.
	access?: { viewer?: string };
	finishedReply?: {
		messageId: string;
		createdAt: string;
		preview: string;
		author?: string;
		agentId?: string;
	};
}

export type SiteChannelBotReplies = 'per-message' | 'none' | 'existing-only';

export interface SiteChannelSettings {
	name: string;
	visibility: 'members' | 'site';
	botReplies: SiteChannelBotReplies | null;
	siteUrl?: string | null;
}

export interface SiteChannelAccess {
	canUpdate: boolean;
	canDelete: boolean;
	// The person's own membership, when they can leave.
	viewer?: string;
}

export interface SiteChannel {
	id: string;
	name: string;
	visibility?: SiteChannelSettings[ 'visibility' ];
	botReplies?: SiteChannelSettings[ 'botReplies' ];
	effectiveBotReplies?: SiteChannelBotReplies | null;
	siteUrl?: SiteChannelSettings[ 'siteUrl' ];
	parentId?: string | null;
	// Between two members, which can't change.
	direct?: boolean;
	// What the person may do with it. Older sites don't say.
	access?: SiteChannelAccess;
	mainConversationId: string | null;
	mainActivityAt?: string | null;
	threads: SiteThreadSummary[];
}

export interface SiteChannels {
	channels: SiteChannel[];
	addedThreads: SiteConversationSummary[];
}

export interface SiteThreadSummary extends SiteConversationSummary {
	messageCount?: number;
	originMessageId?: string;
	lastMessage?: {
		role: 'user' | 'assistant';
		author?: string;
		authorId?: string;
		agent?: string;
		preview: string;
		createdAt?: string;
	} | null;
	participants?: { type: 'person' | 'bot'; id: string; name?: string }[];
}

export interface SiteChannelThread extends SiteThreadSummary {
	joined: boolean;
}

export interface SiteChannelThreadsPage {
	threads: SiteChannelThread[];
	nextOffset: number | null;
}

export interface SiteMention {
	conversationId: string;
	conversationTitle: string;
	channel: { id: string; name: string } | null;
	messageId: string;
	author: { id?: string; displayName?: string; isBot?: boolean; agentSlug?: string };
	preview: string;
	createdAt: string;
}

export type SiteChannelAction =
	| 'listMentions'
	| 'listChannels'
	| 'openChannel'
	| 'createChannel'
	| 'updateChannel'
	| 'deleteChannel'
	| 'newChannelThread'
	| 'startChannelThread'
	| 'postChannelMessage'
	| 'readChannelConversation'
	| 'listChannelThreads'
	| 'setThreadJoined';

export interface SiteConversation extends SiteConversationStatus {
	id: string;
	title?: string;
	updatedAt?: string;
	channelId?: string;
	isMain?: boolean;
	// Older sites omit the reader's identity; null means there is no identified reader.
	viewer?: string | null;
	// How many messages came before these, when the site has more.
	earlier?: number;
	origin?: {
		conversationId: string;
		message: SiteTranscriptMessage;
		replyCount: number;
	};
	messages: SiteTranscriptMessage[];
}

export interface SiteConversationFile {
	url: string;
	filename: string;
	mediaType: string;
}

interface SiteQuestion {
	text: string;
	choices: { label: string; description?: string }[];
	multiple: boolean;
	allow_text: boolean;
	max_files: number;
	state: 'open' | 'answered' | 'cancelled';
	taskId?: string;
}

export interface SiteQuestionAnswer {
	messageId: string;
	taskId?: string;
}

export interface SiteToolStep {
	kind: 'call' | 'result';
	callId?: string;
	name?: string;
	label?: string;
	success?: boolean;
	withheld?: boolean;
	input?: unknown;
	output?: string;
}

interface SiteTranscriptMessage {
	id: string;
	role: 'user' | 'assistant';
	text: string;
	mentions?: Mention[];
	files?: SiteConversationFile[];
	// The name and WordPress user ID of the person who wrote it.
	author?: string;
	authorId?: string;
	// The id of the agent that wrote it.
	agent?: string;
	// The turn a bot wrote it in.
	runId?: string;
	createdAt?: string;
	step?: SiteToolStep;
	// The conversation and turn a bot was in when it sent this one. Only for people who can read that one.
	sentFrom?: { conversationId: string; runId?: string };
	// What bots sent to other conversations from here, in the turn that wrote this message, or after it
	// by a turn that hasn't answered. Only for people who can read the other conversation.
	sentTo?: {
		id: string;
		conversationId: string;
		messageId: string;
		runId: string;
		agent: string;
	}[];
	thread?: SiteThreadSummary & { messageCount: number };
	question?: SiteQuestion;
	answerTo?: string;
}

export interface SiteConversationMessage {
	text: string;
	mentions: Mention[];
	files?: SiteConversationFile[];
	answer?: SiteQuestionAnswer;
}

// A bot on its way to a live site.
export interface MovingBot {
	id: string;
	// Whether an earlier move that was interrupted may have put it on the site already.
	arriving: boolean;
	setArriving( arriving: boolean ): Promise< void >;
	// Everything it is and knows by now, as Data Machine exports it. It keeps learning until it's moved.
	// Its automations are in the bundle, paused, and the lists have the chats they write in here: of
	// those to turn on there, and of those to leave paused.
	export(): Promise< {
		bundle: { files?: Record< string, string > } & Record< string, unknown >;
		running: string[];
		paused: string[];
		// When those for a single run are, in seconds, by the same chats. The bundle leaves it out.
		once: Record< string, number >;
	} >;
	// Pauses its automations here, before any runs on the site. Fails when they changed since the export.
	holdAutomations(): Promise< void >;
	// Turns those on again, once none of them can run on the site.
	releaseAutomations(): Promise< void >;
}

// A temporary site a provider built from a local site.
export interface PreviewSite extends RemoteSite {
	// The link that opens it for anyone, once the provider made one.
	shareUrl?: string;
	// When the provider takes it down, in milliseconds since the epoch.
	expiresAt?: number;
	// The connected site it shows changes to, as the provider confirmed it.
	liveSiteId?: RemoteSite[ 'id' ];
	// Where the owner makes it a site they keep.
	launchUrl?: string;
	// The title it was made with, when the provider reports one.
	title?: string;
	// The `PreviewOptions.originId` it was made with, which the provider reports only to this app.
	originId?: string;
}

// What the provider sends with each build of a preview.
export interface PreviewOptions {
	// The local site it is built from.
	originId?: string;
	// A connected site it shows changes to.
	liveSiteId?: RemoteSite[ 'id' ];
}

// How a site gets a domain: registering it, moving it from another registrar, or pointing it at
// the site while it stays with its registrar.
export type DomainKind = 'register' | 'transfer' | 'connect';

export interface DomainAvailability {
	domain: string;
	// Empty when the domain can't be had, with `reason` saying why.
	kinds: DomainKind[];
	// The first year's, of the first kind, such as "€13". It can be on sale, below `renewalPrice`.
	price?: string;
	renewalPrice?: string;
	// The site's plan pays for the first year of a registration.
	free?: boolean;
	// The provider's code for why the domain can't be had, such as `blacklisted_domain`.
	reason?: string;
}

export interface SiteDomain {
	domain: string;
	// The site it belongs to, for the account's list.
	site?: { id: RemoteSite[ 'id' ]; url: string };
	// `address` is the free address the provider gives every site.
	kind: 'registration' | 'connection' | 'transfer' | 'address';
	primary?: boolean;
	// ISO 8601.
	expires?: string;
	autoRenew?: boolean;
	// Whether its DNS sends visitors to the site.
	pointsToSite?: boolean;
	ssl?: string;
	status?: string;
}

export interface DnsRecord {
	type: string;
	// `@` for the domain itself, otherwise relative to it, such as `www`.
	name: string;
	value?: string;
	ttl?: number;
	// MX priority.
	priority?: number;
	// Set by the provider for its own sites to work. It can be removed, not edited.
	managed: boolean;
}

// Records to add, and ones to remove: all of a type and name when it has no value.
export interface DnsChanges {
	add?: ( Omit< DnsRecord, 'managed' | 'value' > & { value: string } )[];
	remove?: Pick< DnsRecord, 'type' | 'name' | 'value' >[];
}

// A domain put in the cart, and the checkout that buys it.
// `source` names the surface that sold the domain and `aiSessionId` the agent session behind it,
// both recorded on the purchase.
export interface DomainCartOrder {
	domain: string;
	kind: DomainKind;
	authCode?: string;
	source?: string;
	aiSessionId?: string;
}

export interface DomainOrder {
	domain: string;
	kind: DomainKind;
	// The site it was asked for. One the provider doesn't host gets the domain on its own.
	site?: DomainSite;
	onItsOwn: boolean;
	price?: string;
	renewalPrice?: string;
	free?: boolean;
	checkoutUrl: string;
}

export interface DomainNameservers {
	current: string[];
	// The provider's own, which its DNS records need to take effect.
	provider: string[];
	usesProvider: boolean;
}

// A site domains are bought for. One the provider doesn't host gets its domains on their own,
// pointed at its host with DNS records or nameservers.
export interface DomainSite extends RemoteSite {
	hostedElsewhere: boolean;
}

// A site to connect: by its id, or by the values of the provider's `sites.connect` form.
export type ResolveFrom = { id: string } | { input: Record< string, string > };

// A search of a live site's files, as the agent's Grep asks for it.
interface LiveSiteGrep {
	pattern: string;
	// The file or folder to search, the site's folder when absent.
	path?: string;
	// Only files whose name matches, such as `*.php`.
	glob?: string;
	ignoreCase?: boolean;
	// The pattern is plain text, not a regular expression.
	literal?: boolean;
	// Lines shown around each match.
	context?: number;
	limit: number;
}

// The files of a live site, as the agent's file tools reach them. Paths are absolute, on the server.
export interface LiveSiteFiles {
	// Throws when the file isn't there, with the code `ENOENT`, or can't be read, or with `write`,
	// changed.
	read( file: string, write?: boolean ): Promise< Uint8Array >;
	// Makes the file's folder when it's missing.
	write( file: string, content: string | Uint8Array ): Promise< void >;
	remove( file: string ): Promise< void >;
	mkdir( folder: string ): Promise< void >;
	// Undefined when nothing is there.
	type( file: string ): Promise< 'file' | 'directory' | undefined >;
	list( folder: string ): Promise< string[] >;
	glob(
		pattern: string,
		folder: string,
		options: { ignore: string[]; limit: number }
	): Promise< string[] >;
	// The matching lines, as `grep -n` prints them, with paths from the site's folder.
	grep( search: LiveSiteGrep ): Promise< string >;
}

export interface LiveSiteOpenOptions {
	// Opening the site signs in to its server, rather than reusing a connection an earlier process
	// left open.
	onConnecting?: () => void;
}

// The agent's way into one of the provider's sites, to change it live: WP-CLI and its files.
export interface LiveSiteAccess {
	// The site's folder on the server.
	path: string;
	// The site's address.
	url: string;
	// A folder for drafts, such as post content to hand WP-CLI, which the site doesn't serve.
	drafts: string;
	// With `io.stdout`, the output goes there instead of `stdout`.
	wpCli(
		args: string[],
		io?: { stdin?: ReadableStream< Uint8Array >; stdout?: WritableStream< Uint8Array > }
	): Promise< { exitCode: number; stdout: string; stderr: string } >;
	files: LiveSiteFiles;
	close(): Promise< void >;
}

// What a push replaced on a remote site, saved there so it can be restored.
export interface RemoteCheckpoint {
	id: string;
	createdAt: string;
	contents: ( 'database' | 'plugins' | 'themes' | 'drop-in' )[];
	savedBefore?: 'push' | 'restore';
	// Older backups have no record of the site they belong to and cannot be restored.
	unknownOrigin?: { path: string };
}

// Sends local sites to a provider's sites and brings them back. The provider
// owns the remote side; Studio builds the content and applies what it pulls.
export interface SitesServices< Config, Site extends RemoteSite > {
	checkpoints?: {
		validateId( id: string ): void;
		list( config: Config | undefined, site: Site ): Promise< RemoteCheckpoint[] >;
		restore(
			config: Config | undefined,
			site: Site,
			id: string,
			confirm?: ( checkpoint: RemoteCheckpoint ) => Promise< boolean >
		): Promise< string | undefined >;
	};
	activation?(
		config: Config | undefined,
		id: Site[ 'id' ],
		step: SiteActivationStep
	): Promise< SiteActivationResult >;
	visibility?: {
		get( config: Config | undefined, id: Site[ 'id' ] ): Promise< SiteVisibilityDetails >;
		set(
			config: Config | undefined,
			id: Site[ 'id' ],
			value: SiteVisibility
		): Promise< SiteVisibilityDetails >;
	};
	// A connection to one of the site's agents (`RemoteSite.agents`), which a chat can
	// talk to in place of Studio's. `sessionId` names the chat, under which the agent keeps the
	// conversation; `model` is one of the agent's `models`; `client` is the app the user writes from.
	agent?(
		config: Config | undefined,
		id: Site[ 'id' ],
		options: SiteAgentOptions & { agentId: SiteAgent[ 'id' ] }
	): AiConnection;
	// The conversations one of the site's agents keeps on the site, for the user to read.
	conversations?: {
		// The agents that can take part, under the ids the conversations use.
		// Null means the site could not list agents; an empty list means none are available.
		agents?( config: Config | undefined, id: Site[ 'id' ] ): Promise< SiteAgent[] | null >;
		list(
			config: Config | undefined,
			id: Site[ 'id' ],
			agentId: SiteAgent[ 'id' ]
		): Promise< SiteConversationSummary[] >;
		get(
			config: Config | undefined,
			id: Site[ 'id' ],
			agentId: SiteAgent[ 'id' ],
			conversationId: string
		): Promise< SiteConversation >;
	};
	// Adds a bot to the site, where it runs from then on, and resolves once it has said hello there.
	// `send` puts a message in one of the site's conversations and waits for the replies.
	addBot?(
		config: Config | undefined,
		id: Site[ 'id' ],
		bot: MovingBot,
		send: (
			agentId: SiteAgent[ 'id' ],
			conversationId: string,
			message: SiteConversationMessage
		) => Promise< void >
	): Promise< void >;
	// The sites the account can sync with. A deleted site stays in the list
	// while it is connected (`connectedIds`).
	list(
		config: Config | undefined,
		options?: { connectedIds?: Site[ 'id' ][]; planRequired?: boolean }
	): Promise< Site[] >;
	// The site with that id, as `--remote-site` names it, or the one the user described in the
	// descriptor's `connect` form, once the provider reached it.
	resolve?( config: Config | undefined, from: ResolveFrom ): Promise< Site >;
	// What the provider's connect form (`@studio/providers/ui`) asks of the computer, by name, such
	// as the hosts of the user's SSH config. An action about a site the user keeps gets that site.
	action?(
		config: Config | undefined,
		name: string,
		input: Record< string, string >,
		site?: Site,
		client?: AgentClient
	): Promise< unknown >;
	// A new site to push to, for a provider that can create one.
	create?( config: Config | undefined, site: NewSite ): Promise< Site >;
	creationVisibility?(
		config: Config | undefined,
		input?: NewSite[ 'input' ]
	): Promise< SiteCreationVisibility >;
	// A launch error means the import succeeded; callers keep the publish intent
	// for a retry and must not show the site as published yet. A push to one of
	// `previews.list`'s sites passes `preview`, and rebuilds the preview from the content.
	push(
		config: Config | undefined,
		// The connected site as Studio stored it; a preview update knows only its id.
		site: Pick< Site, 'id' | 'name' > & Partial< Site >,
		content: PushContent,
		options: PushSyncOptions & {
			preview?: PreviewOptions;
			// When Studio found nothing changed on the live site (ISO 8601): the push stops with a
			// `LiveChangedError` when something did since, before it replaces the live database.
			unchangedAt?: string;
			// The stored config, renewed if needed, for a push that outlasts its credential.
			renewConfig?: () => Promise< Config | undefined >;
		},
		onStatus: ( status: PushStatus ) => void,
		signal?: AbortSignal
	): Promise< void | { launchError: string } >;
	// What changed on the live site after `since` (ISO 8601), for a provider whose push replaces
	// the site's database: such changes would be lost.
	liveChanges?(
		config: Config | undefined,
		site: Pick< Site, 'id' | 'name' > & Partial< Site >,
		since: string
	): Promise< LiveChanges >;
	previews?: {
		// Builds a new preview from the content, and resolves once it can be opened.
		create(
			config: Config | undefined,
			content: PushContent,
			options: PreviewOptions & { name: string },
			onStatus: ( status: PushStatus ) => void,
			signal?: AbortSignal
		): Promise< PreviewSite >;
		// The account's previews the provider still has up: not bought, expired or deleted.
		list( config: Config | undefined ): Promise< PreviewSite[] >;
		// Takes the preview down; one already gone counts as deleted.
		delete( config: Config | undefined, preview: Pick< PreviewSite, 'id' > ): Promise< void >;
	};
	// Domains for the provider's sites. Getting one ends at the provider's checkout, which the user
	// completes in a browser: nothing here pays.
	domains?: {
		// The site `--remote-site` names, by its id or address, whether or not it can sync.
		find( config: Config | undefined, identifier: string ): Promise< DomainSite >;
		search(
			config: Config | undefined,
			query: string,
			options?: { count?: number; tlds?: string[]; site?: Pick< RemoteSite, 'id' > }
		): Promise< DomainAvailability[] >;
		check(
			config: Config | undefined,
			domain: string,
			site?: Pick< RemoteSite, 'id' >
		): Promise< DomainAvailability >;
		// The site's domains, or every domain of the account.
		list( config: Config | undefined, site?: Pick< RemoteSite, 'id' > ): Promise< SiteDomain[] >;
		dns( config: Config | undefined, domain: string ): Promise< DnsRecord[] >;
		// Removes the records matching `remove` (all of a type and name when it has no value) and
		// adds `add`, then returns the domain's records.
		updateDns(
			config: Config | undefined,
			domain: string,
			changes: DnsChanges
		): Promise< DnsRecord[] >;
		nameservers( config: Config | undefined, domain: string ): Promise< DomainNameservers >;
		setNameservers(
			config: Config | undefined,
			domain: string,
			nameservers: string[]
		): Promise< void >;
		setPrimary(
			config: Config | undefined,
			site: Pick< RemoteSite, 'id' >,
			domain: string
		): Promise< void >;
		// Puts the domain in the site's cart, next to what is already there, and returns the
		// checkout that buys it. Without a site, it is bought on its own. A transfer needs the code
		// the current registrar gives.
		addToCart(
			config: Config | undefined,
			site: Pick< RemoteSite, 'id' | 'url' > | undefined,
			order: DomainCartOrder
		): Promise< { checkoutUrl: string } >;
	};
	// When the site's content was last edited on the provider, in milliseconds since the epoch.
	editedAt?( config: Config | undefined, site: Pick< Site, 'id' > ): Promise< number >;
	// Writes the site to `archive` as a tar of Studio's backup format (`sql/`, `wp-content/`): the
	// pull of a provider that sends the site itself. `onProgress` gets its percentage.
	pullArchive?(
		config: Config | undefined,
		site: Site,
		options: PullSyncOptions,
		archive: WritableStream< Uint8Array >,
		onProgress: ( percent: number ) => void,
		signal?: AbortSignal
	): Promise< void >;
	// Opens one of the sites `ProviderSitesInfo.live` lists, for the agent to change it there, or
	// resolves undefined when the agent changes that site another way, such as the provider's API.
	openLive?(
		config: Config | undefined,
		site: Site,
		options?: LiveSiteOpenOptions
	): Promise< LiveSiteAccess | undefined >;
	pull?: {
		// Backs the site up remotely and resolves with where to download the
		// archive. `onProgress` gets the backup's percentage.
		backup(
			config: Config | undefined,
			site: Pick< Site, 'id' >,
			options: PullSyncOptions,
			onProgress: ( percent: number ) => void,
			signal?: AbortSignal
		): Promise< { url: string; size: number } >;
		// The site's export API, which a local Reprint reads the site through.
		// Opening it also reports whether the site has Studio's key.
		openExporter(
			config: Config | undefined,
			site: Pick< Site, 'id' | 'url' >
		): Promise< { apiUrl: string; hasKey: boolean } >;
		installExporterKey(
			config: Config | undefined,
			site: Pick< Site, 'id' >,
			publicKey: string
		): Promise< void >;
		// The latest backup's id, and the raw entries of one of its folders.
		latestBackupId( config: Config | undefined, site: Pick< Site, 'id' > ): Promise< string >;
		listBackupFiles(
			config: Config | undefined,
			site: Pick< Site, 'id' >,
			backupId: string,
			path: string
		): Promise< Record< string, unknown > >;
	};
}

// Connects and keeps up a provider's account.
export interface AccountServices< Config > {
	// Starts connecting with a method that signs in on the provider's site
	// (`loopback` or `device`).
	start?( method: string, context: ConnectContext ): Promise< PendingConnect >;
	// Checks what the user gave: a form's values, a redirect's parameters, or
	// a started connection's `handoff`, with a loopback redirect's parameters.
	// Returns the config to store; throws ConnectError when it fails.
	connect( method: string, input: Record< string, string > ): Promise< Config >;
	// A renewed config when its credential is about to expire, which Studio
	// stores; undefined while the config still works.
	refresh?( config: Config ): Promise< Config | undefined >;
	// Cleans up on the provider's side before Studio removes the config.
	disconnect?( config: Config ): Promise< void >;
}

// What a provider does, for the hosts that run operations: from `getProviderServices`.
export interface ProviderServices< Config = unknown, Site extends RemoteSite = RemoteSite > {
	id: ProviderId;
	ai?: {
		model(
			config: Config | undefined,
			model: AiModelId,
			// `thinking` is the level the chat picked; without it, the provider's default.
			options: { sessionId?: string; thinking?: ThinkingLevel }
		): Promise< AiConnection >;
		// The catalog of a provider that has one (`Provider.ai.catalog`).
		listModels?( config: Config | undefined ): Promise< CatalogModel[] >;
		// The config that offers these models of the catalog, as `listModels` returned them.
		selectModels?( config: Config, models: CatalogModel[] ): Config | Promise< Config >;
		// Results keep the requests' order; a failure never aborts the rest.
		generateImages?(
			config: Config | undefined,
			requests: GenerateImageRequest[],
			onResult?: ( index: number, result: GenerateImageResult ) => void
		): Promise< GenerateImageResult[] >;
	};
	sites?: SitesServices< Config, Site >;
	account?: AccountServices< Config >;
}

// An invite to a channel on a site and the bots named with it, as the site's Agents API returns it.
export interface SiteInvite {
	id: number;
	channel_id: number;
	agents: string[];
	role: string;
	// The only address that can accept. Empty for a link anyone can use.
	email: string;
	expires_gmt: string;
}

export interface SiteInviteChannel {
	id: number;
	name: string;
}

// In place of agent ids, every agent people can chat with on the site, now or later.
export const ALL_SITE_AGENTS = '*';

// The channels the user can invite people to, the bots to name, and the invites still open.
export interface SiteInvites {
	agents: Pick< SiteAgent, 'id' | 'name' >[];
	// Whether the user can give access to all bots, including ones added later.
	canInviteToAll: boolean;
	channels: SiteInviteChannel[];
	invites: SiteInvite[];
}

export interface CreatedSiteInvite {
	invite: SiteInvite;
	url: string;
	email_sent: boolean;
}

export type SiteInviteAction = 'invites' | 'createInviteChannel' | 'createInvite' | 'cancelInvite';

// Response settings are open-ended: a newer site can send fields or values we don't know yet.
export type SiteBotPolicy = Record< string, unknown >;

export interface SitePerson {
	type: 'person';
	id: string;
	name: string;
	avatar?: string;
}

export type SiteMember = {
	// False when added right there, true when they come from the channel or are there by default.
	// Older sites don't say.
	inherited?: boolean;
} & (
	| SitePerson
	| {
			type: 'bot';
			id: string;
			name: string;
			avatar?: string;
			/** Whether the reader can chat with this bot. Older sites omit this. */
			canChat?: boolean;
			// What applies in the conversation, and the part of it set there. The rest is inherited.
			policy: SiteBotPolicy;
			overrides: SiteBotPolicy;
			policySource?: Record< string, string >;
	  }
);

export interface SiteMembers {
	members: SiteMember[];
	// Whether the user can add and remove members, and change when the bots answer.
	canUpdate: boolean;
}

export interface SiteOrganization {
	name: string;
	/** URLs of the other sites in the organization, not including its home. */
	sites: string[];
}

export interface SiteBotAccess {
	people: { id: string; allBots: boolean }[];
}

export type SiteMemberAction =
	| 'members'
	| 'organizationMembers'
	| 'updateSiteBotDefault'
	| 'updateMember'
	| 'addMember'
	| 'removeMember'
	| 'listAgentUsers'
	| 'grantAgentAccess'
	| 'revokeAgentAccess';

export interface SiteApprovalChange {
	// What the text is or where it goes, when it doesn't replace any.
	label?: string;
	// Empty when the text is added.
	before?: string;
	after: string;
}

// Something a bot asks to do, waiting for a decision.
export interface SiteApproval {
	id: string;
	summary: string;
	changes: SiteApprovalChange[];
	canApprove: boolean;
	canDecline: boolean;
	agent?: string;
	tool?: string;
}

export type SiteApprovalAction =
	| 'approvals'
	| 'resolveApproval'
	| 'approvalMode'
	| 'setApprovalMode'
	| 'approvalTools';

/** Whether a person is asked about what a site's bot wants to change, or has it approved for them. */
export type SiteApprovalMode = 'ask' | 'approve';

export interface SiteApprovalModes {
	mode: SiteApprovalMode;
	source?: 'person' | 'agent' | 'default';
	// Only for who manages the bot: what counts for everyone, and what differs from that.
	everyone?: SiteApprovalMode;
	exceptions?: SiteApprovalException[];
}

/** What counts for one person, one tool, or one person using one tool. */
export interface SiteApprovalException {
	person?: string;
	tool?: string;
	mode: SiteApprovalMode;
}

/** A tool that can make changes a person is asked about. */
export interface SiteApprovalTool {
	name: string;
	label: string;
}

/** What a site does by itself, on a schedule or when another service asks. */
export interface SiteAutomation {
	id: string;
	name: string;
	// The step that holds what it asks a bot, or AI, each time. Not every automation asks.
	asks?: { step: string; of: 'message' | 'ai' };
	// The site's bot it messages and the conversation it answers in. Without them, a message goes elsewhere.
	bot?: string;
	conversation?: string;
	// What it reads first, by name, and its web address.
	source?: string;
	reads?: string;
	// Where the result goes: a service, or a kind of post and the status it gets.
	destination?: { name: string; postType?: string; status?: string };
	// What the site files it under, when that isn't its own name.
	group?: string;
	// Whether it runs as a person, such as whoever approved it.
	owned: boolean;
	// A cron expression on the site's clock, or one of the site's named schedules, such as `daily`.
	// `webhook` waits for another service, and `manual` for a person.
	schedule: string;
	paused: boolean;
	// Paused because the person it ran as left the site. Whoever resumes it takes their place.
	ownerLeft?: boolean;
	// In seconds.
	next: number | null;
	last: number | null;
	running: boolean;
	// Whether the last run failed.
	failed: boolean;
}

/** The automations of one site. A WordPress network answers for each of its sites. */
export interface SiteAutomations {
	// Its address, without a scheme. Changes name it.
	site: string;
	name: string;
	automations: SiteAutomation[];
	// It didn't answer.
	failed?: boolean;
}

export type SiteAutomationAction =
	| 'automations'
	| 'automationMessage'
	| 'changeAutomation'
	| 'editAutomation';

export type SiteBotAction = 'createBot' | 'readBot' | 'updateBot' | 'deleteBot';

type SiteBotSkill = { name: string; description: string; instructions: string };

export interface SiteBotDetails {
	job: string;
	// Older sites can only read and change the bot’s name and job.
	ownSkills?: SiteBotSkill[];
	shared?: { name: string; description: string; picked: boolean; available: boolean }[];
}

export interface SiteBotChanges {
	name?: string;
	job?: string;
	sharedSkills?: string[];
	ownSkills?: { save: SiteBotSkill[]; remove: string[] };
}
export type SiteBotToolsAction = 'botTools' | 'setBotTools';

import {
	branchSession,
	createHydratedAiSession,
	deleteHydratedAiSession,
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
import crypto from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdtempSync, rm } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { recordAnnotationSubmitted } from '@studio/agent/node/annotation-tracks';
import {
	getGlobalInstructionsEnabled,
	readAboutYou,
	readGlobalInstructionsFile,
	setGlobalInstructionsEnabled,
	writeAboutYou,
	writeGlobalInstructions,
} from '@studio/agent/node/global-instructions';
import { resolveLocalMediaFile } from '@studio/agent/node/local-media';
import { APP_CLIENT } from '@studio/agent/core/clients';
import { runAutomationsWhenDue } from '@studio/agent/node/automations';
import { createAgentRunManager } from '@studio/agent/node/run-manager';
import { appendModelChangeEntry, appendStudioEntry } from '@studio/agent/node/sessions/store';
import { validateStudioChatFiles } from '@studio/agent/protocol/chat-files';
import {
	STUDIO_CHAT_IMAGE_MIME_TYPES,
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	STUDIO_CHAT_MAX_TOTAL_IMAGE_BYTES,
	validateStudioChatImages,
} from '@studio/agent/protocol/chat-images';
import { RESERVED_SKILL_NAMES } from '@studio/agent/protocol/reserved-skill-names';
import { expandSkillCommandPrompt } from '@studio/agent/protocol/slash-commands';
import { THINKING_SETTINGS } from '@studio/agent/protocol/thinking';
import { isUiControlResult } from '@studio/agent/protocol/ui-control';
import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import { readBlueprintPreview } from '@studio/blueprints/node';
import type { Blueprint } from '@studio/blueprints';
import { DEBUG_LOG_RELATIVE_PATH } from '@studio/common/constants';
import { isAgentAppId } from '@studio/common/lib/agent-apps';
import {
	createSiteSkill,
	getSiteAgentFiles,
	getSiteSkillDetails,
	removeSiteAgentFile,
	setSiteAgentFileEnabled,
	updateSiteSkill,
	type SiteAgentFileKind,
} from '@studio/common/lib/agent-skills';
import {
	changeAiSettings as recordAiSettingsChange,
	type AiSettingsChange,
} from '@studio/common/lib/ai-provider-tracks';
import {
	connectProvider,
	disconnectProvider,
	listProviderModels,
	selectProviderModels,
	readAiSettings,
	setAiProvider,
	setImageProvider,
} from '@studio/common/lib/ai-settings';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { createUploadPath } from '@studio/common/lib/uploads';
import {
	getVoiceInputStatus,
	prepareVoiceInput,
	transcribeVoiceInput,
} from '@studio/common/lib/voice-input';
import { SPEECH_MODEL_IDS, VOICE_INPUT_MAX_SAMPLES } from '@studio/common/lib/voice-input-format';
import {
	onboardingAnalyticsSchema,
	authAnalyticsSchema,
	authSourceSchema,
	createAuthAttempt,
	createAuthAttemptStore,
	getAuthFailureReason,
	getAuthTracksProps,
} from '@studio/common/lib/auth-tracks';
import { getBrowserTracksProps } from '@studio/common/lib/browser-tracks';
import {
	cliAuthEventSchema,
	cliSiteEventSchema,
	cliSnapshotEventSchema,
	cliSyncEventSchema,
	siteListItemSchema,
} from '@studio/common/lib/cli-events';
import { undoSessionImage } from '@studio/common/sites/gallery-edit';
import {
	botChangeSchema,
	automationChangeSchema,
	changeOrganizationAutomation,
	deleteOrganizationBot,
	getOrganizationAutomations,
	moveOrganizationBot,
	getOrganizationBots,
	getOrganizationChatMembers,
	chatMembersInputSchema,
	saveOrganizationBot,
	stopOrganizationWhenOff,
	runOrganizationKnowledgeRequest,
} from '@studio/common/sites/organization-bots';
import { knowledgeRequestSchema } from '@studio/common/sites/knowledge';
import {
	getOrganizationChannels,
	changeOrganizationChannel,
	organizationChannelChangeSchema,
} from '@studio/common/sites/organization-channels';
import { CliCommandError, createCliRunner, runCliCommand } from '@studio/common/lib/cli-process';
import {
	connectAgentApp,
	detectAgentApps,
	refreshAgentPlugins,
} from '@studio/common/lib/connect-agent-app';
import { downloadImage } from '@studio/common/lib/download-image';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { sendStudioFeedback, STUDIO_FEEDBACK_TYPES } from '@studio/common/lib/feedback';
import {
	arePathsEqual,
	calculateDirectorySizeForArchive,
	confineToRoot,
	isEmptyDir,
	isWordPressDirectory,
} from '@studio/common/lib/fs-utils';
import { generateNumberedName, generateSiteName } from '@studio/common/lib/generate-site-name';
import { getWordPressVersion } from '@studio/common/lib/get-wordpress-version';
import {
	createGlobalSkill,
	getGlobalSkillDetails,
	getGlobalSkillDirectory,
	getGlobalSkills,
	updateGlobalSkill,
	removeGlobalSkill,
	setGlobalSkillEnabled,
	type GlobalSkillSource,
} from '@studio/common/lib/global-skills';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { isMultisite } from '@studio/common/lib/is-multisite';
import { isSupportedLocale } from '@studio/common/lib/locale';
import { closePortHolder } from '@studio/common/lib/port-holder';
import { cancelProviderConnect, startProviderConnect } from '@studio/common/lib/provider-connect';
import {
	getInstructionsLengthBucket,
	isTracksEventName,
	TRACKS_EVENTS,
} from '@studio/common/lib/record-tracks-event';
import {
	forgetRemoteSite,
	getRemoteSites,
	hasSignedOutConnections,
	connectPublishingSite,
	removeRemoteSite,
	saveRemoteSite,
} from '@studio/common/lib/remote-sites';
import {
	ROOT_CA_CERT_PATH,
	hasUntrustedRootCA,
	trustRootCA,
} from '@studio/common/lib/root-ca-trust';
import { sanitizeFolderName } from '@studio/common/lib/sanitize-folder-name';
import {
	getSiteAgentFileFolder,
	getSiteAgentFilePaths,
} from '@studio/common/lib/site-agent-file-paths';
import {
	isSitePreviewPath,
	readSitePreview,
	writeSitePreview,
} from '@studio/common/lib/site-preview-cache';
import { resolveSiteTracksEventProps } from '@studio/common/lib/site-tracks';
import { fetchSnapshotUsage } from '@studio/common/lib/snapshots';
import { requestStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import { fetchStudioAssistantTopUpPricing } from '@studio/common/lib/studio-assistant-top-up-pricing';
import { requestStudioReferral } from '@studio/common/lib/studio-referral';
import { getLocalFileSize, listLocalFileTree } from '@studio/common/lib/sync/local-file-tree';
import { getAiTracksIdentity } from '@studio/common/lib/tracks-identity';
import { getStudioUserAgent } from '@studio/common/lib/user-agent';
import { getFirstInstalledEditor } from '@studio/common/lib/user-settings/editor';
import {
	detectInstalledApps,
	detectInstalledAppsWithDefaultBrowser,
} from '@studio/common/lib/user-settings/installed-apps';
import {
	readOnboardingCompleted,
	readUsageNoticePending,
	writeOnboardingCompleted,
	writeUsageNoticeSeen,
} from '@studio/common/lib/user-settings/onboarding';
import { initializeTour } from '@studio/common/lib/user-settings/tour';
import { openSiteInBrowser } from '@studio/common/lib/user-settings/open-browser';
import { getSiteBrowserUrl } from '@studio/common/lib/user-settings/site-browser-url';
import {
	onboardingHintsSchema,
	readDefaultSiteDirectory,
	readOnboardingHints,
	readUserPreferences,
	userPreferencesPatchSchema,
	writeOnboardingHints,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';
import { prefetchBlueprintPackages } from '@studio/common/sites/blueprint-prefetch';
import { connectLiveSite, signInLivePreview } from '@studio/common/sites/live-connection';
import { readBlueprintSource } from '@studio/common/sites/blueprint-source';
import { buildSiteCreateArgs, type SiteCreateOptions } from '@studio/common/sites/create';
import { buildSiteSetArgs, getSiteEditOptions } from '@studio/common/sites/edit';
import {
	copySite,
	deleteSite,
	PortConflictError,
	startSite,
	stopSite,
} from '@studio/common/sites/lifecycle';
import { listSites } from '@studio/common/sites/list';
import {
	createCheckpoint,
	deleteAllCheckpoints,
	deleteCheckpoint,
	getCheckpoints,
	getServerCheckpoints,
	restoreServerCheckpoint,
	getCheckpointStorage,
	restoreCheckpoint,
} from '@studio/common/sites/checkpoints';
import {
	setSiteCheckpointsEnabled,
	setSiteFrontendAdminBar,
	updateSiteMetadata,
} from '@studio/common/sites/metadata';
import { getSitePublishStatus } from '@studio/common/sites/publish-status';
import {
	getSiteConversation,
	getSiteCreationVisibility,
	getSiteVisibility,
	listConversationAgents,
	listSiteConversations,
	sendSiteConversationMessage,
	activateRemoteSite,
	setSiteVisibility,
	resolveRemoteSite,
	openSiteFile,
	runSitesAction,
	createRemoteSite,
	getRemoteBackupId,
	listAccountSites,
	listRemoteBackupFiles,
} from '@studio/common/sites/remote-sites';
import { designFixesSchema, fixSiteDesign, readSiteDesign } from '@studio/common/sites/site-design';
import {
	ensureSiteEmailDirectory,
	listSiteEmails,
	readSiteEmail,
} from '@studio/common/sites/site-email';
import { readSiteAbilities } from '@studio/common/sites/site-abilities';
import { runLocalBotChatAction } from '@studio/common/sites/local-bot-chat';
import { readSiteAgents } from '@studio/common/sites/site-agents';
import { siteStyles } from '@studio/common/sites/site-identity';
import { sshAgentHost } from '@studio/common/lib/ssh-agent-host';
import { readSite, readSitePath, readSitePaths } from '@studio/common/sites/site-path';
import { readSiteSource } from '@studio/common/sites/site-source';
import {
	deleteAllPreviewSites,
	deletePreviewSite,
	fetchSnapshots,
	getPreviewStatus,
	renamePreviewSite,
} from '@studio/common/sites/snapshots';
import { createSyncRunner } from '@studio/common/sites/sync';
import { siteVisibilitySchema } from '@studio/common/types/site-visibility';
import {
	AI_PROVIDER_IDS,
	ConnectError,
	findAiModel,
	servesAiModel,
	normalizeProviderId,
	SITES_PROVIDER_IDS,
	toStoredProviderId,
	type CatalogModel,
	type SitesProviderId,
} from '@studio/providers';
import {
	getProviderServices,
	runSiteAbility,
	runSiteConversationAction,
	setSshAgentHost,
} from '@studio/providers/services';
import { getSignInUrl } from '@studio/providers/wpcom';
import { getSignInCallbackPage } from '@studio/common/lib/wpcom-sign-in-page';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
	isEditor,
	isTerminal,
	openInEditor,
	openInTerminal,
	openPath,
	openUrl,
} from './open-in-os';
import type { StudioChatFileAttachment } from '@studio/agent/protocol/chat-files';
import type { StudioChatImage } from '@studio/agent/protocol/chat-images';
import type { AiSessionMetadata, RemoteSessionSite } from '@studio/agent/protocol/sessions/types';
import type { StudioVisualAnnotationSummary } from '@studio/agent/protocol/visual-annotations';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type { SiteListItem } from '@studio/common/lib/cli-events';
import type {
	TracksEventName,
	TracksProps,
	TracksSiteCreateFlowType,
} from '@studio/common/lib/record-tracks-event';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';
import type { SkillDraft } from '@studio/common/lib/skill-draft';
import type { UserPreferencesContext } from '@studio/common/lib/user-settings/user-preferences';
import type { PullSyncOptions, PushSyncOptions } from '@studio/common/types/sync';
import type { Request, Response } from 'express';

const wpcomSites = getProviderServices( 'wpcom' ).sites!;

/**
 * The local Studio web server: the browser analog of the desktop app, exposed
 * over HTTP/SSE instead of IPC. It is bundled into the Studio CLI and started by
 * the `studio ui` command, which injects how to reach the CLI binary and where
 * sessions live.
 *
 * The business logic is NOT reimplemented here — every route delegates to the
 * same `@studio/common` code the desktop app uses (the session store, the site
 * operations, and the agent run-manager). The CLI binary is forked exactly the
 * way the desktop forks it; only the transport differs.
 */

export interface LocalServerOptions {
	// Absolute path to the CLI entry to fork for site/agent operations.
	cliBinary: string;
	// Node binary to fork the CLI with. Defaults to `process.execPath` (correct
	// when the server runs inside the CLI, which is itself a Node process).
	nodeBinary?: string;
	// Root directory where AI sessions are stored (the CLI's appdata sessions
	// dir), so the browser sees the same sessions the CLI and desktop write.
	sessionsRoot: string;
	// Default root for new site folders (the CLI's `~/Studio`), used to propose
	// paths/names in the create form.
	sitesRoot: string;
	// Port to listen on. Defaults to STUDIO_LOCAL_SERVER_PORT or 8081.
	port?: number;
	// Path to the built browser UI (apps/ui `dist-local`). Served when present
	// so the server is the only process needed; omitted in dev (Vite serves it).
	uiDist?: string;
	// Injected by `studio ui` rather than imported, so this package doesn't depend
	// on the CLI.
	recordTracksEvent?: ( event: TracksEventName, props?: TracksProps ) => Promise< void >;
	// Screenshots a page of a running site; absent when no browser is available.
	capturePreview?: ( url: string, size: { width: number; height: number } ) => Promise< Buffer >;
	// `WordPressStudio/<version>`, sent with feedback reports. Injected by `studio ui`.
	userAgent?: string;
}

export interface LocalServer {
	url: string;
	port: number;
	close(): Promise< void >;
}

const DEFAULT_PORT = 8081;

const LOCAL_HOSTNAMES = new Set( [ 'localhost', '127.0.0.1', '[::1]', 'studio.local' ] );

// The agentic UI's SiteDetails shape, from what the CLI's `site list` reports.
function toSiteDetails( site: SiteListItem ) {
	return {
		id: site.id,
		name: site.name,
		path: site.path,
		port: site.port,
		running: site.running,
		url: site.url,
		phpVersion: site.phpVersion,
		fileAccess: site.fileAccess,
		customDomain: site.customDomain,
		enableHttps: site.enableHttps,
		adminUsername: site.adminUsername,
		adminPassword: site.adminPassword,
		adminEmail: site.adminEmail,
		isWpAutoUpdating: site.isWpAutoUpdating,
		enableXdebug: site.enableXdebug,
		enableDebugLog: site.enableDebugLog,
		enableDebugDisplay: site.enableDebugDisplay,
		enableScriptDebug: site.enableScriptDebug,
		environmentType: site.environmentType,
		operation: site.operation,
		emailPath: site.emailPath,
		phpMyAdminSupported: site.phpMyAdminSupported,
		sortOrder: site.sortOrder,
		autoStart: site.autoStart,
		hideFrontendAdminBar: site.hideFrontendAdminBar,
		checkpointsEnabled: site.checkpointsEnabled,
	};
}

// `studio-backup-<site>-<timestamp>`, matching the desktop's backup naming.
function backupFilename( siteName: string ): string {
	const now = new Date();
	const pad = ( n: number ) => String( n ).padStart( 2, '0' );
	const ts =
		`${ now.getFullYear() }-${ pad( now.getMonth() + 1 ) }-${ pad( now.getDate() ) }` +
		`_${ pad( now.getHours() ) }_${ pad( now.getMinutes() ) }_${ pad( now.getSeconds() ) }`;
	return sanitizeFolderName( `studio-backup-${ siteName }-${ ts }` );
}

// Express 4 doesn't forward async rejections to the error middleware — an
// unhandled rejection would take the whole process down — so async routes go
// through this wrapper.
function asyncHandler( fn: ( req: Request, res: Response ) => Promise< void > ) {
	return ( req: Request, res: Response, next: ( e?: unknown ) => void ) => {
		fn( req, res ).catch( next );
	};
}

// The server owns these; a client that could set them would disguise its origin.
const CLIENT_RESERVED_TRACKS_PROPS = new Set( [ 'channel', 'ui_version' ] );

// Browser props arrive as untyped JSON, without the structured-clone guarantees
// IPC gives the desktop. Keep only what Tracks can send.
function sanitizeTracksProps( value: unknown ): TracksProps {
	if ( typeof value !== 'object' || value === null ) {
		return {};
	}
	const props: TracksProps = {};
	for ( const [ key, propValue ] of Object.entries( value ) ) {
		if ( CLIENT_RESERVED_TRACKS_PROPS.has( key ) ) {
			continue;
		}
		if (
			typeof propValue === 'string' ||
			typeof propValue === 'number' ||
			typeof propValue === 'boolean'
		) {
			props[ key ] = propValue;
		}
	}
	return props;
}

export async function startLocalServer( options: LocalServerOptions ): Promise< LocalServer > {
	await initializeTour();
	setSshAgentHost( sshAgentHost );
	const { cliBinary, nodeBinary, sessionsRoot, sitesRoot, uiDist } = options;
	const port = options.port ?? Number( process.env.STUDIO_LOCAL_SERVER_PORT ?? DEFAULT_PORT );

	// Analytics must never fail a user action, so every call is fire-and-forget.
	const authAttempts = createAuthAttemptStore();

	function trackEvent( event: TracksEventName, props?: TracksProps ): void {
		void options.recordTracksEvent?.( event, props ).catch( () => undefined );
	}

	function preferencesContext(): UserPreferencesContext {
		return { sitesRoot };
	}

	const cliRunner = createCliRunner( { cliBinary, nodeBinary } );
	void refreshAgentPlugins( { nodeBinary: nodeBinary ?? process.execPath, cliBinary } ).catch(
		() => undefined
	);
	const execute = cliRunner.executeCliCommand;
	const uploads = new Map< string, { path: string; directory: string } >();

	// --- Server-Sent Events: one stream carries live UI updates ----------------
	const sseClients = new Set< Response >();
	function sseSend( message: { channel: string; payload: unknown } ): void {
		if ( sseClients.size === 0 ) {
			return;
		}
		const data = JSON.stringify( message );
		for ( const client of sseClients ) {
			client.write( `data: ${ data }\n\n` );
		}
	}

	const syncRunner = createSyncRunner( execute );

	// Background watch for the WordPress.com site the user is about to create via
	// the "Create new" checkout. A browser tab can't receive the wp-studio://
	// deep link the desktop uses, so we poll the account's syncable sites and,
	// when a new one appears, report it on the `sync-connect` channel for the
	// connector's onSyncConnectSite to auto-connect. Keyed by studio site id so a
	// re-trigger supersedes the prior watch; all are cancelled on close().
	const publishWatches = new Map< string, { cancelled: boolean } >();
	function startPublishWatch(
		studioSiteId: string,
		expectedName: string,
		accessToken: string,
		knownIds: Set< number >
	): void {
		const previous = publishWatches.get( studioSiteId );
		if ( previous ) {
			previous.cancelled = true;
		}
		const watch = { cancelled: false };
		publishWatches.set( studioSiteId, watch );

		const POLL_INTERVAL_MS = 5_000;
		const slug = expectedName.toLowerCase();
		let attemptsLeft = 60; // ~5 minutes at a 5s interval.

		const poll = async (): Promise< void > => {
			// A superseded/torn-down watch bails before any map mutation so it can't
			// clobber the entry a newer watch now owns.
			if ( watch.cancelled ) {
				return;
			}
			let matchId: number | undefined;
			try {
				const sites = await wpcomSites.list( { token: accessToken } );
				const fresh = sites.filter( ( candidate ) => ! knownIds.has( candidate.id ) );
				const match =
					fresh.find(
						( candidate ) =>
							!! slug &&
							( ( candidate.name ?? '' ).toLowerCase().includes( slug ) ||
								( candidate.url ?? '' ).toLowerCase().includes( slug ) )
					) ?? ( fresh.length === 1 ? fresh[ 0 ] : undefined );
				matchId = match?.id;
			} catch {
				// Transient (token refresh, network); keep polling until the deadline.
			}
			if ( watch.cancelled ) {
				return;
			}
			if ( matchId !== undefined ) {
				publishWatches.delete( studioSiteId );
				sseSend( {
					channel: 'sync-connect',
					payload: { remoteSiteId: matchId, studioSiteId, autoOpenPush: true },
				} );
				return;
			}
			if ( --attemptsLeft <= 0 ) {
				publishWatches.delete( studioSiteId );
				return;
			}
			setTimeout( () => void poll(), POLL_INTERVAL_MS );
		};
		void poll();
	}

	const runManager = createAgentRunManager( {
		cliBinary,
		nodeBinary,
		surface: 'cliui',
		client: APP_CLIENT,
		// Agent-run events on `agent`.
		emit: ( output ) => {
			sseSend( { channel: output.kind, payload: output.event } );
			const { event } = output.event;
			// The agent saved settings in the config file: what the preferences route does beyond saving.
			if (
				event.type === 'settings.changed' &&
				event.keys.some( ( key ) => key.startsWith( 'experimental.' ) )
			) {
				void stopOrganizationWhenOff( execute ).catch( ( error ) => console.error( error ) );
			}
		},
	} );
	const stopAutomations = runAutomationsWhenDue( runManager, runManager.startAgentRun );

	// Changes made anywhere — the agent, a terminal, the Desktop app — reach the
	// browser through `_events`, listening on the socket kept for `studio ui`.
	const [ cliEvents ] = execute( [ '_events', '--listener', 'ui' ], { output: 'capture' } );
	cliEvents.on( 'error', ( { error } ) => console.error( 'CLI events subscriber failed:', error ) );
	cliEvents.on( 'data', ( { data } ) => {
		const siteEvent = cliSiteEventSchema.safeParse( data );
		if ( siteEvent.success ) {
			sseSend( { channel: 'site-event', payload: siteEvent.data.value } );
			return;
		}
		const syncEvent = cliSyncEventSchema.safeParse( data );
		if ( syncEvent.success ) {
			sseSend( { channel: 'sync-activity', payload: syncEvent.data.value } );
			return;
		}
		const snapshotEvent = cliSnapshotEventSchema.safeParse( data );
		if ( snapshotEvent.success ) {
			sseSend( { channel: 'snapshot-event', payload: snapshotEvent.data.value } );
			return;
		}
		const authEvent = cliAuthEventSchema.safeParse( data );
		if ( authEvent.success ) {
			sseSend( { channel: 'auth-event', payload: { event: authEvent.data.value.event } } );
		}
	} );

	const app = express();
	// All API routes live under `/api` so they can't collide with the SPA's
	// real-path routes (`/sessions/:id` is both an app URL and an API resource).
	const api = express.Router();

	// A website can point its own name at 127.0.0.1 (DNS rebinding) and then call
	// this unauthenticated API same-origin, so only requests addressed to a
	// local name get through.
	app.use( ( req: Request, res: Response, next ) => {
		if ( ! LOCAL_HOSTNAMES.has( req.hostname ) ) {
			res.status( 403 ).json( { error: 'Host not allowed' } );
			return;
		}
		next();
	} );

	// Restrict cross-origin access to the known `studio ui` origins. The server is
	// loopback-only, but loopback is reachable from any page in the user's
	// browser, so reflecting arbitrary origins would let any website call this
	// unauthenticated API (read data, or trigger state changes). Requests with no
	// Origin (same-origin navigations, the served SPA's same-origin fetches, curl,
	// SSE) pass through; a present-but-disallowed Origin is rejected outright.
	const allowedOrigins = new Set( [
		// Vite dev server for `npm run dev:local --workspace=apps/ui`, which proxies
		// the API but keeps the page's Origin on POSTs.
		'http://localhost:5400',
		// The studio.local custom-domain setup.
		'https://studio.local',
	] );
	app.use( ( req: Request, res: Response, next ) => {
		const origin = req.headers.origin;
		if ( origin ) {
			// The header carries the allowlist's own entry rather than echoing the request's.
			const allowed = [ ...allowedOrigins ].find( ( candidate ) => candidate === origin );
			if ( ! allowed ) {
				res.status( 403 ).json( { error: 'Origin not allowed' } );
				return;
			}
			res.setHeader( 'Access-Control-Allow-Origin', allowed );
			res.setHeader( 'Vary', 'Origin' );
		}
		res.setHeader( 'Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS' );
		res.setHeader( 'Access-Control-Allow-Headers', 'Content-Type' );
		if ( req.method === 'OPTIONS' ) {
			res.sendStatus( 204 );
			return;
		}
		next();
	} );

	// For the Tracks events recorded here and by the CLI processes forked from here, which inherit it.
	app.use( ( req: Request, _res: Response, next ) => {
		const userAgent = req.headers[ 'user-agent' ];
		if ( getBrowserTracksProps( userAgent ) ) {
			process.env.STUDIO_BROWSER_USER_AGENT = userAgent;
		}
		next();
	} );

	// Generous ceiling a single local user never hits in practice — the server
	// is loopback-only, but a runaway client shouldn't be able to hammer it.
	app.use(
		rateLimit( { windowMs: 60_000, limit: 1_000, standardHeaders: true, legacyHeaders: false } )
	);

	// Chat attachments ride along as base64 in the JSON body; size the limit for
	// the image cap (with base64 overhead) plus file metadata.
	app.use( express.json( { limit: STUDIO_CHAT_MAX_TOTAL_IMAGE_BYTES * 2 } ) );

	api.get( '/events', ( req: Request, res: Response ) => {
		res.setHeader( 'Content-Type', 'text/event-stream' );
		res.setHeader( 'Cache-Control', 'no-cache' );
		res.setHeader( 'Connection', 'keep-alive' );
		res.flushHeaders?.();
		res.write( ': connected\n\n' );
		sseClients.add( res );
		req.on( 'close', () => {
			sseClients.delete( res );
		} );
	} );

	api.get( '/health', ( _req: Request, res: Response ) => {
		res.json( { status: 'ok' } );
	} );

	// --- Analytics — the browser UI's equivalent of the desktop's IPC handler --
	// Unknown names are dropped, not forwarded, as in `recordAnalyticsEvent`.
	api.post(
		'/analytics/event',
		asyncHandler( async ( req: Request, res: Response ) => {
			const eventName = req.body?.eventName;
			if ( typeof eventName !== 'string' ) {
				res.status( 400 ).json( { error: 'eventName required' } );
				return;
			}
			if ( ! isTracksEventName( eventName ) ) {
				console.warn( `Ignoring unknown analytics event name: ${ eventName }` );
				res.status( 204 ).end();
				return;
			}
			trackEvent(
				eventName,
				await resolveSiteTracksEventProps(
					eventName,
					sanitizeTracksProps( req.body?.props ),
					req.body?.siteId
				)
			);
			res.status( 204 ).end();
		} )
	);

	// --- Auth — the WordPress.com user the CLI is already logged in as ---------
	// Read straight from the shared sign-in (`~/.studio/config.json`); the
	// stored token carries the user's id/email/displayName, so no API call.
	api.get(
		'/auth/user',
		asyncHandler( async ( _req: Request, res: Response ) => {
			const token = await readAuthToken();
			res.json(
				token ? { id: token.id, email: token.email, displayName: token.displayName } : null
			);
		} )
	);

	// Build the WordPress.com authorize URL for the browser (redirect) login flow,
	// targeting the caller-provided redirect (its own origin + /auth/callback).
	// Returns { url: null } when the caller didn't supply a redirect URI, so the
	// connector falls back to the paste flow.
	api.get( '/auth/login-url', ( req: Request, res: Response ) => {
		const redirectUri = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri : '';
		const analytics = authAnalyticsSchema.safeParse( {
			...req.query,
			journey_started_at:
				typeof req.query.journey_started_at === 'string'
					? Number( req.query.journey_started_at )
					: undefined,
		} ).data;
		const attempt = createAuthAttempt(
			authSourceSchema.catch( 'unknown' ).parse( req.query.source ),
			req.query.signup === '1',
			analytics
		);
		authAttempts.add( attempt );
		trackEvent( TRACKS_EVENTS.WPCOM_AUTH_STARTED, getAuthTracksProps( attempt ) );
		res.json( {
			url: redirectUri
				? getSignInUrl( {
						redirectUri,
						locale: 'en',
						state: attempt.auth_attempt_id,
						signup: attempt.auth_flow === 'signup',
				  } )
				: null,
			authAttemptId: attempt.auth_attempt_id,
		} );
	} );

	api.post( '/auth/cancel', ( req: Request, res: Response ) => {
		const attempt = authAttempts.take( req.body?.auth_attempt_id );
		if ( attempt )
			trackEvent(
				req.body?.launch_failed === true
					? TRACKS_EVENTS.WPCOM_AUTH_LAUNCH_FAILED
					: TRACKS_EVENTS.WPCOM_AUTH_CANCELLED,
				getAuthTracksProps( attempt )
			);
		res.status( 204 ).end();
	} );

	api.post(
		'/auth/login',
		asyncHandler( async ( req: Request, res: Response ) => {
			const attempt = authAttempts.take(
				typeof req.body?.auth_attempt_id === 'string' ? req.body.auth_attempt_id : undefined
			);
			const props = getAuthTracksProps( attempt );
			const token = typeof req.body?.token === 'string' ? req.body.token : '';
			const error = typeof req.body?.error === 'string' ? req.body.error : '';
			try {
				await connectProvider( getProviderServices( 'wpcom' ), 'sign-in', {
					access_token: token,
					error,
				} );
			} catch ( failure ) {
				trackEvent( TRACKS_EVENTS.WPCOM_AUTH, {
					...props,
					success: false,
					failure_reason: getAuthFailureReason( failure ),
				} );
				res
					.status( failure instanceof ConnectError ? 400 : 500 )
					.json( { error: 'Authentication failed' } );
				return;
			}
			trackEvent( TRACKS_EVENTS.WPCOM_AUTH, { ...props, success: true } );
			const user = await readAuthToken();
			res.json( user && { id: user.id, email: user.email, displayName: user.displayName } );
		} )
	);

	// Log out: best-effort revoke the token on WordPress.com (like the CLI), then
	// clear it from the shared config.
	api.post(
		'/auth/logout',
		asyncHandler( async ( _req: Request, res: Response ) => {
			await disconnectProvider( getProviderServices( 'wpcom' ) );
			res.status( 204 ).end();
		} )
	);

	api.get(
		'/about-you',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( { content: await readAboutYou() } );
		} )
	);

	api.put(
		'/about-you',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( typeof req.body?.content !== 'string' ) {
				res.status( 400 ).json( { error: 'content required' } );
				return;
			}
			await writeAboutYou( req.body.content );
			res.sendStatus( 204 );
		} )
	);

	// --- Agent instructions — shared by the apps on this computer --
	api.get(
		'/agent-instructions',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( { content: ( await readGlobalInstructionsFile() ) ?? '' } );
		} )
	);

	api.get(
		'/agent-instructions/enabled',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( { enabled: await getGlobalInstructionsEnabled() } );
		} )
	);

	api.put(
		'/agent-instructions/enabled',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( typeof req.body?.enabled !== 'boolean' ) {
				res.status( 400 ).json( { error: 'enabled required' } );
				return;
			}
			await setGlobalInstructionsEnabled( req.body.enabled );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/agent-instructions',
		asyncHandler( async ( req: Request, res: Response ) => {
			const content = req.body?.content;
			if ( typeof content !== 'string' ) {
				res.status( 400 ).json( { error: 'content required' } );
				return;
			}
			await writeGlobalInstructions( content );
			res.status( 204 ).end();

			// Only a save that ends an edit session counts, not the debounced autosaves.
			const previousContent = req.body?.editSession?.previousContent;
			if ( typeof previousContent === 'string' && previousContent !== content ) {
				trackEvent( TRACKS_EVENTS.SETTING_INSTRUCTIONS_CHANGE, {
					has_content: content.trim().length > 0,
					length_bucket: getInstructionsLengthBucket( content ),
					surface: 'settings',
				} );
			}
		} )
	);

	// --- AI settings — the selected provider and each provider's config ------
	api.get(
		'/ai-settings',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readAiSettings() );
		} )
	);

	async function changeAiSettings(
		res: Response,
		change: AiSettingsChange,
		run: () => Promise< AiSettings >
	) {
		res.json( await recordAiSettingsChange( change, run, trackEvent ) );
	}

	function readProviderParam( req: Request, res: Response ) {
		const provider = normalizeProviderId( String( req.params.provider ) );
		if ( ! provider ) {
			res.status( 400 ).json( { error: 'provider must be a known AI provider id' } );
		}
		return provider;
	}

	// Write-only: responses carry a summary, never the credential. Input the
	// provider rejects answers 400 and is not stored.
	api.put(
		'/ai-settings/providers/:provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readProviderParam( req, res );
			const { method, input } = req.body ?? {};
			if ( ! provider ) {
				return;
			}
			if (
				typeof method !== 'string' ||
				! input ||
				typeof input !== 'object' ||
				! Object.values( input ).every( ( value ) => typeof value === 'string' )
			) {
				res
					.status( 400 )
					.json( { error: 'method must be a string, and input an object of strings' } );
				return;
			}
			await changeAiSettings( res, { action: 'connect', provider, method }, () =>
				connectProvider( getProviderServices( provider ), method, input )
			);
		} )
	);

	// Starts signing in on the provider's site; `PUT` above then takes its handoff back and answers
	// once the user signed in.
	api.post(
		'/ai-settings/providers/:provider/start',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readProviderParam( req, res );
			const method = req.body?.method;
			if ( ! provider ) {
				return;
			}
			if ( typeof method !== 'string' || ! getProviderServices( provider ).account?.start ) {
				res.status( 400 ).json( { error: `${ provider } does not sign in on its site` } );
				return;
			}
			res.json( await startProviderConnect( getProviderServices( provider ), method ) );
		} )
	);

	api.get(
		'/ai-settings/providers/:provider/models',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readProviderParam( req, res );
			if ( provider ) {
				res.json( await listProviderModels( getProviderServices( provider ) ) );
			}
		} )
	);

	api.put(
		'/ai-settings/providers/:provider/models',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readProviderParam( req, res );
			const models = req.body?.models;
			if ( ! provider ) {
				return;
			}
			if (
				! Array.isArray( models ) ||
				! models.every(
					( model ) => typeof model?.id === 'string' && typeof model.label === 'string'
				)
			) {
				res.status( 400 ).json( { error: 'models must be an array of catalog models' } );
				return;
			}
			res.json(
				await selectProviderModels( getProviderServices( provider ), models as CatalogModel[] )
			);
		} )
	);

	api.post( '/ai-settings/providers/:provider/cancel', ( req, res ) => {
		const provider = readProviderParam( req, res );
		if ( ! provider ) return;
		const { attemptId } = req.body ?? {};
		if ( typeof attemptId !== 'string' ) {
			res.status( 400 ).json( { error: 'attemptId must be a string' } );
			return;
		}
		cancelProviderConnect( provider, attemptId );
		res.json( null );
	} );

	api.delete(
		'/ai-settings/providers/:provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readProviderParam( req, res );
			if ( provider ) {
				await changeAiSettings( res, { action: 'disconnect', provider }, () =>
					disconnectProvider( getProviderServices( provider ) )
				);
			}
		} )
	);

	// Answers 400 when the provider isn't connected, so the UI keeps its selection.
	api.put(
		'/ai-settings/provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider =
				typeof req.body?.provider === 'string'
					? normalizeProviderId( req.body.provider, AI_PROVIDER_IDS )
					: undefined;
			if ( ! provider ) {
				res.status( 400 ).json( { error: 'provider must be a known AI provider id' } );
				return;
			}
			await changeAiSettings( res, { action: 'select', provider }, () =>
				setAiProvider( provider )
			);
		} )
	);

	api.put(
		'/ai-settings/image-provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const requested = req.body?.provider;
			const provider =
				requested === null ? null : normalizeProviderId( String( requested ), AI_PROVIDER_IDS );
			if ( provider === undefined ) {
				res.status( 400 ).json( { error: 'provider must be a known AI provider id or null' } );
				return;
			}
			res.json( await setImageProvider( provider ) );
		} )
	);

	// --- Sites — the local machine's real Studio sites, via the CLI -----------
	api.get(
		'/sites',
		asyncHandler( async ( _req: Request, res: Response ) => {
			const sites = await listSites( execute );
			res.json( sites.map( toSiteDetails ) );
		} )
	);

	// Declared before `/sites/:id/*` so the literal path wins the match.
	api.post(
		'/sites/sort-order',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z
				.object( {
					updates: z.array( z.object( { siteId: z.string(), sortOrder: z.number() } ) ),
				} )
				.safeParse( req.body );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'updates required' } );
				return;
			}
			await updateSiteMetadata(
				Object.fromEntries(
					parsed.data.updates.map( ( { siteId, sortOrder } ) => [ siteId, { sortOrder } ] )
				)
			);
			res.status( 204 ).end();
		} )
	);

	api.patch(
		'/sites/:id/frontend-admin-bar',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z.object( { hidden: z.boolean().nullable() } ).safeParse( req.body );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'hidden must be a boolean or null' } );
				return;
			}
			if ( ! ( await readSite( req.params.id ) ) ) {
				res.status( 404 ).json( { error: 'Site not found.' } );
				return;
			}
			await setSiteFrontendAdminBar( req.params.id, parsed.data.hidden );
			res.sendStatus( 204 );
		} )
	);

	// --- Checkpoints ---------------------------------------------------------
	api.patch(
		'/sites/:id/checkpoints-enabled',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z.object( { enabled: z.boolean() } ).safeParse( req.body );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'enabled must be a boolean' } );
				return;
			}
			if ( ! ( await readSite( req.params.id ) ) ) {
				res.status( 404 ).json( { error: 'Site not found.' } );
				return;
			}
			await setSiteCheckpointsEnabled( req.params.id, parsed.data.enabled );
			res.sendStatus( 204 );
		} )
	);

	api.get(
		'/sites/:id/checkpoints',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await getCheckpoints( execute, req.params.id ) );
		} )
	);

	api.post(
		'/sites/:id/checkpoints',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z.object( { name: z.string().optional() } ).safeParse( req.body ?? {} );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'name must be a string' } );
				return;
			}
			res.json( await createCheckpoint( execute, req.params.id, parsed.data.name ) );
		} )
	);

	api.post(
		'/sites/:id/checkpoints/:checkpointId/restore',
		asyncHandler( async ( req: Request, res: Response ) => {
			await restoreCheckpoint( execute, req.params.id, req.params.checkpointId );
			res.sendStatus( 204 );
		} )
	);

	api.delete(
		'/sites/:id/checkpoints/:checkpointId',
		asyncHandler( async ( req: Request, res: Response ) => {
			await deleteCheckpoint( execute, req.params.id, req.params.checkpointId );
			res.sendStatus( 204 );
		} )
	);

	api.delete(
		'/sites/:id/checkpoints',
		asyncHandler( async ( req: Request, res: Response ) => {
			await deleteAllCheckpoints( execute, req.params.id );
			res.sendStatus( 204 );
		} )
	);

	api.get(
		'/sites/:id/checkpoints/storage',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( { bytes: await getCheckpointStorage( req.params.id ) } );
		} )
	);

	api.get(
		'/sites/:id/thumbnail',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( { thumbnail: await readSitePreview( req.params.id ) } );
		} )
	);

	api.post(
		'/sites/:id/capture-preview',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z
				.object( {
					path: z.string(),
					width: z.number().int().min( 1 ).max( 2400 ),
					height: z.number().int().min( 1 ).max( 2400 ),
				} )
				.safeParse( req.body );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'path, width and height required' } );
				return;
			}
			const { path: pagePath, width, height } = parsed.data;
			if ( ! options.capturePreview || ! isSitePreviewPath( pagePath ) ) {
				res.json( { thumbnail: null } );
				return;
			}
			const site = ( await listSites( execute ) ).find( ( item ) => item.id === req.params.id );
			if ( ! site?.running ) {
				res.json( { thumbnail: null } );
				return;
			}
			const url = new URL( '/?studio-hide-adminbar', site.url );
			if ( url.origin !== new URL( site.url ).origin ) {
				res.status( 400 ).json( { error: 'The page must be on the site.' } );
				return;
			}
			const png = await options
				.capturePreview( url.toString(), { width, height } )
				.catch( () => null );
			if ( ! png ) {
				res.json( { thumbnail: null } );
				return;
			}
			await writeSitePreview( site.id, png );
			res.json( { thumbnail: `data:image/png;base64,${ png.toString( 'base64' ) }` } );
		} )
	);

	api.post(
		'/sites/:id/start',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sites = await listSites( execute );
			const site = sites.find( ( candidate ) => candidate.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			try {
				res.json( await startSite( execute, site.path, site.id ) );
			} catch ( error ) {
				if ( ! ( error instanceof PortConflictError ) ) {
					throw error;
				}
				res.status( 409 ).json( error.result );
			}
		} )
	);

	api.post(
		'/port-holders/close',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { port, pid } = req.body ?? {};
			if ( ! Number.isInteger( port ) || ! Number.isInteger( pid ) ) {
				res.status( 400 ).json( { error: 'port and pid are required' } );
				return;
			}
			await closePortHolder( port, pid );
			res.status( 204 ).end();
		} )
	);

	api.post(
		'/sites/:id/stop',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sites = await listSites( execute );
			const site = sites.find( ( candidate ) => candidate.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( await stopSite( execute, site.path ) );
		} )
	);

	api.get(
		'/sites/:id/wp-version',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( { wpVersion: getWordPressVersion( sitePath ) } );
		} )
	);

	// Selective push: the dialog's file tree, size estimates and multisite warning,
	// from the helpers the desktop uses. `path` is relative to the site and
	// confined to it.
	async function resolveSitePath(
		req: Request,
		res: Response
	): Promise< { sitePath: string; fullPath: string } | null > {
		const sitePath = await readSitePath( req.params.id );
		if ( ! sitePath ) {
			res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
			return null;
		}
		const fullPath = confineToRoot( sitePath, String( req.query.path ?? '' ) );
		if ( ! fullPath ) {
			res.status( 400 ).json( { error: 'Path is outside the site' } );
			return null;
		}
		return { sitePath, fullPath };
	}

	api.get(
		'/sites/:id/file-tree',
		asyncHandler( async ( req: Request, res: Response ) => {
			const resolved = await resolveSitePath( req, res );
			if ( resolved ) {
				res.json(
					await listLocalFileTree(
						resolved.sitePath,
						path.relative( resolved.sitePath, resolved.fullPath ),
						Number( req.query.depth ) || undefined
					)
				);
			}
		} )
	);

	api.get(
		'/sites/:id/directory-size',
		asyncHandler( async ( req: Request, res: Response ) => {
			const resolved = await resolveSitePath( req, res );
			if ( resolved ) {
				res.json( await calculateDirectorySizeForArchive( resolved.fullPath ) );
			}
		} )
	);

	api.get(
		'/sites/:id/file-size',
		asyncHandler( async ( req: Request, res: Response ) => {
			const resolved = await resolveSitePath( req, res );
			if ( resolved ) {
				res.json( getLocalFileSize( resolved.fullPath ) );
			}
		} )
	);

	api.get(
		'/sites/:id/multisite',
		asyncHandler( async ( req: Request, res: Response ) => {
			const resolved = await resolveSitePath( req, res );
			if ( resolved ) {
				res.json( isMultisite( resolved.sitePath ) );
			}
		} )
	);

	api.get(
		'/sites/:id/agents',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await readSiteAgents( execute, req.params.id ) );
		} )
	);

	api.get(
		'/sites/:id/abilities',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await readSiteAbilities( execute, req.params.id ) );
		} )
	);

	api.get(
		'/sites/:id/design',
		asyncHandler( async ( req: Request, res: Response ) => {
			const site = await readSite( req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( await readSiteDesign( site.path, siteStyles( execute, site ) ) );
		} )
	);

	api.post(
		'/sites/:id/design/fixes',
		asyncHandler( async ( req: Request, res: Response ) => {
			const site = await readSite( req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			const fixes = designFixesSchema.safeParse( req.body?.fixes );
			if ( ! fixes.success ) {
				res.status( 400 ).json( { error: 'Invalid design fixes' } );
				return;
			}
			res.json( await fixSiteDesign( site.path, siteStyles( execute, site ), fixes.data ) );
		} )
	);

	// `readSitePath` for the reason above, and more so: the UI re-checks this on
	// every window focus.
	api.get(
		'/sites/:id/debug-log',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( { exists: existsSync( path.join( sitePath, DEBUG_LOG_RELATIVE_PATH ) ) } );
		} )
	);

	api.post(
		'/sites/:id/debug-log/open',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			const logPath = path.join( sitePath, DEBUG_LOG_RELATIVE_PATH );
			// `openPath` on a missing file is a silent no-op — report it instead.
			if ( ! existsSync( logPath ) ) {
				res.status( 404 ).json( { error: 'Debug log not found' } );
				return;
			}
			await openPath( logPath );
			res.status( 204 ).end();
		} )
	);

	// --- Site creation helpers + create ---------------------------------------
	// Pure server-side filesystem logic (the server runs on the user's machine),
	// plus the CLI `create`. The browser has no native folder picker, so the UI
	// proposes/edits the path as text (see capabilities.nativeFolderPicker).
	api.get(
		'/site-defaults/name',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sites = await listSites( execute );
			const baseName = typeof req.query.base === 'string' ? req.query.base : undefined;
			const usedNames = sites.map( ( site ) => site.name );
			const siteDirectory = await readDefaultSiteDirectory( sitesRoot );
			const name = baseName
				? await generateNumberedName( baseName, usedNames, siteDirectory )
				: await generateSiteName( usedNames, siteDirectory );
			res.json( { name } );
		} )
	);

	api.get(
		'/site-defaults/path',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = path.join(
				await readDefaultSiteDirectory( sitesRoot ),
				sanitizeFolderName( String( req.query.name ?? '' ) )
			);
			try {
				res.json( {
					path: sitePath,
					isEmpty: await isEmptyDir( sitePath ),
					isWordPress: isWordPressDirectory( sitePath ),
				} );
			} catch ( err ) {
				if ( isErrnoException( err ) && err.code === 'ENOENT' ) {
					res.json( { path: sitePath, isEmpty: true, isWordPress: false } );
				} else if ( isErrnoException( err ) && err.code === 'ENAMETOOLONG' ) {
					res.json( { path: sitePath, isEmpty: false, isWordPress: false, isNameTooLong: true } );
				} else {
					throw err;
				}
			}
		} )
	);

	// What a typed folder holds, the browser's stand-in for the desktop's folder picker.
	api.post(
		'/site-defaults/folder',
		asyncHandler( async ( req: Request, res: Response ) => {
			const folderPath = req.body?.path;
			if ( typeof folderPath !== 'string' || ! path.isAbsolute( folderPath ) ) {
				res.status( 400 ).json( { error: 'Enter the folder’s full path.' } );
				return;
			}
			const folder = { path: folderPath, name: path.basename( folderPath ) };
			// Only folders under the home or site directory are read; others are left to `site create`.
			let confined: string | undefined;
			for ( const root of [ os.homedir(), await readDefaultSiteDirectory( sitesRoot ) ] ) {
				const candidate = path.resolve( folderPath );
				if ( candidate.startsWith( path.resolve( root ) + path.sep ) ) {
					confined = candidate;
				}
			}
			try {
				if ( confined && req.body?.allowSiteFiles === true ) {
					res.json( await readSiteSource( confined ) );
					return;
				}
				const blueprint =
					confined && req.body?.allowBlueprints === true
						? await readBlueprintSource( confined )
						: null;
				res.json( {
					...folder,
					...( blueprint ? { blueprint } : {} ),
					isEmpty: blueprint ? false : confined ? await isEmptyDir( confined ) : true,
					isWordPress: ! blueprint && confined ? isWordPressDirectory( confined ) : false,
				} );
			} catch ( err ) {
				if ( ! isErrnoException( err ) || err.code !== 'ENOENT' ) throw err;
				res.json( { ...folder, isEmpty: true, isWordPress: false } );
			}
		} )
	);

	api.post(
		'/paths/find-same',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { paths, path: target } = req.body as { paths: string[]; path: string };
			// Confine every path to the directory new sites go to before any
			// filesystem access: proposed paths live there, so a non-match outside it
			// is the correct answer.
			const root = await readDefaultSiteDirectory( sitesRoot );
			const confinedTarget = confineToRoot( root, target );
			const index = confinedTarget
				? paths.findIndex( ( candidate ) => {
						const confined = confineToRoot( root, candidate );
						return !! confined && arePathsEqual( confined, confinedTarget );
				  } )
				: -1;
			res.json( { index } );
		} )
	);

	api.post(
		'/sites',
		asyncHandler( async ( req: Request, res: Response ) => {
			const body = req.body as {
				name?: string;
				path?: string;
				phpVersion?: string;
				fileAccess?: SiteFileAccess;
				wpVersion?: string;
				customDomain?: string;
				enableHttps?: boolean;
				adminUsername?: string;
				adminPassword?: string;
				adminEmail?: string;
				skipStart?: boolean;
				flowType?: TracksSiteCreateFlowType;
				// A Library slug, an uploaded file or a picked path, or a Blueprint itself.
				blueprint?: SiteCreateOptions[ 'blueprint' ];
				// A static site folder or an http(s) URL for `studio create --from`.
				staticImportSource?: string;
			};
			if ( ! body.name || ! body.path ) {
				res.status( 400 ).json( { error: 'name and path are required' } );
				return;
			}
			const { staticImportSource } = body;
			if (
				staticImportSource !== undefined &&
				( typeof staticImportSource !== 'string' ||
					! (
						/^https?:\/\//i.test( staticImportSource ) || path.isAbsolute( staticImportSource )
					) )
			) {
				res.status( 400 ).json( { error: 'Unsupported static site source' } );
				return;
			}
			const siteId = crypto.randomUUID();
			// Build the create args with the same shared helper the desktop uses, so
			// Blueprints (and --wp dev→nightly, etc.) are handled identically.
			let cleanupCreateArgs: () => void = () => undefined;
			let created: SiteListItem;
			// Remote Blueprints only come from Studio's Library, by slug.
			if ( typeof body.blueprint === 'string' && /^https?:/i.test( body.blueprint ) ) {
				res.status( 400 ).json( { error: 'Unsupported Blueprint source' } );
				return;
			}
			const upload = typeof body.blueprint === 'string' ? uploads.get( body.blueprint ) : undefined;
			if ( upload ) {
				uploads.delete( upload.path );
			}
			try {
				const { args, cleanup } = buildSiteCreateArgs( {
					path: body.path,
					name: body.name,
					siteId,
					wpVersion: body.wpVersion,
					phpVersion: body.phpVersion,
					fileAccess: body.fileAccess,
					customDomain: body.customDomain,
					enableHttps: body.enableHttps,
					adminUsername: body.adminUsername,
					adminPassword: body.adminPassword,
					adminEmail: body.adminEmail,
					noStart: body.skipStart,
					flowType: body.flowType,
					blueprint: staticImportSource ? undefined : body.blueprint,
					staticImportSource,
				} );
				cleanupCreateArgs = cleanup;
				created = await runCliCommand( execute, args, siteListItemSchema );
			} catch ( error ) {
				throw error instanceof CliCommandError && error.lastErrorMessage
					? new Error( error.lastErrorMessage )
					: error;
			} finally {
				cleanupCreateArgs();
				if ( upload ) {
					rm( upload.directory, { recursive: true, force: true }, () => undefined );
				}
			}

			res.json( toSiteDetails( created ) );
		} )
	);

	// Delete a site (and, by default, its files) — the CLI `site delete` the
	// desktop uses. The connector passes ?deleteFiles=false to keep the files.
	api.delete(
		'/sites/:id',
		asyncHandler( async ( req: Request, res: Response ) => {
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( await deleteSite( execute, site.path, req.query.deleteFiles !== 'false' ) );
		} )
	);

	// Edit a site's settings — the same CLI `site set` and settings diff the
	// desktop uses: only changed fields are forwarded.
	api.post(
		'/sites/:id/update',
		asyncHandler( async ( req: Request, res: Response ) => {
			const {
				site: updated,
				wpVersion,
				port,
			} = ( req.body ?? {} ) as {
				site?: Partial< SiteListItem >;
				wpVersion?: string;
				port?: number;
			};
			const current = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! current ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			if ( ! updated ) {
				res.status( 400 ).json( { error: 'Missing site payload' } );
				return;
			}

			const edits = getSiteEditOptions( current, updated, wpVersion, port );
			// More than path + siteId means a real change to apply.
			if ( Object.keys( edits ).length > 2 ) {
				await new Promise< void >( ( resolve, reject ) => {
					const [ emitter ] = execute( buildSiteSetArgs( edits ), { output: 'capture' } );
					emitter.on( 'success', () => resolve() );
					emitter.on( 'failure', ( { error } ) => reject( error ) );
					emitter.on( 'error', ( { error } ) => reject( error ) );
				} );
			}
			const refreshed = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			res.json( toSiteDetails( refreshed ?? current ) );
		} )
	);

	// Duplicate a site: copy its folder, then register the copy via the CLI
	// `create`, which adopts the existing WordPress files (only core is
	// refreshed; the copied wp-content + database are preserved).
	api.post(
		'/sites/:id/copy',
		asyncHandler( async ( req: Request, res: Response ) => {
			const source = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! source ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( toSiteDetails( await copySite( execute, source.path ) ) );
		} )
	);

	// Export a site to a backup file. The browser has no native Save-As dialog,
	// so the server exports to a temp file via the CLI and streams it back as a
	// download (the connector turns it into a browser download).
	api.get(
		'/sites/:id/export',
		asyncHandler( async ( req: Request, res: Response ) => {
			const mode = req.query.mode === 'database' ? 'db' : 'full';
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			const dir = mkdtempSync( path.join( os.tmpdir(), 'studio-export-' ) );
			const filename = `${ backupFilename( site.name ) }.${ mode === 'db' ? 'sql' : 'tar.gz' }`;
			const dest = path.join( dir, filename );
			const cleanup = () => rm( dir, { recursive: true, force: true }, () => undefined );
			try {
				await new Promise< void >( ( resolve, reject ) => {
					const [ emitter ] = execute( [ 'export', '--path', site.path, dest, '--mode', mode ], {
						output: 'capture',
					} );
					emitter.on( 'success', () => resolve() );
					emitter.on( 'failure', ( { error } ) => reject( error ) );
					emitter.on( 'error', ( { error } ) => reject( error ) );
				} );
			} catch ( error ) {
				cleanup();
				throw error;
			}
			res.download( dest, filename, () => cleanup() );
		} )
	);

	// --- File uploads + import + local media ----------------------------------
	// The browser can't hand the server a filesystem path, so it streams the file
	// bytes here; the server saves them to a temp file and returns its path. That
	// path then flows into the same path-based CLI operations the desktop uses
	// (import a backup, etc.). The raw body streams straight to disk — Express's
	// JSON parser ignores the non-JSON content type, so the stream is intact.
	api.post(
		'/uploads',
		asyncHandler( async ( req: Request, res: Response ) => {
			const rawName = typeof req.query.name === 'string' ? req.query.name : '';
			const { path: dest, directory: dir } = createUploadPath( rawName );
			try {
				await pipeline( req, createWriteStream( dest ) );
			} catch ( error ) {
				rm( dir, { recursive: true, force: true }, () => undefined );
				throw error;
			}
			uploads.set( dest, { path: dest, directory: dir } );
			res.json( { path: dest } );
		} )
	);

	// --- Voice input: speech from the browser's microphone, written by a model on this computer ---
	const speechModelParam = ( req: Request ) =>
		z.enum( SPEECH_MODEL_IDS ).optional().parse( req.query.model );

	api.get(
		'/voice-input',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await getVoiceInputStatus( speechModelParam( req ) ) );
		} )
	);

	api.post(
		'/voice-input/model',
		asyncHandler( async ( req: Request, res: Response ) => {
			await prepareVoiceInput( speechModelParam( req ) );
			res.status( 204 ).end();
		} )
	);

	// The body is the recording: mono 32-bit float samples at `VOICE_INPUT_SAMPLE_RATE`.
	api.post(
		'/voice-input/transcriptions',
		express.raw( { type: 'application/octet-stream', limit: VOICE_INPUT_MAX_SAMPLES * 4 } ),
		asyncHandler( async ( req: Request, res: Response ) => {
			const body: unknown = req.body;
			if ( ! Buffer.isBuffer( body ) || body.byteLength % 4 !== 0 ) {
				res.status( 400 ).json( { error: 'Expected 32-bit float samples.' } );
				return;
			}
			// A copy, because a Buffer can start anywhere in its pool and floats need alignment.
			const samples = new Float32Array(
				body.buffer.slice( body.byteOffset, body.byteOffset + body.byteLength )
			);
			const language = typeof req.query.language === 'string' ? req.query.language : undefined;
			res.json( { text: await transcribeVoiceInput( samples, { language } ) } );
		} )
	);

	// Opens a live site's connection ahead of a chat turn.
	api.post(
		'/live-sites/connect',
		asyncHandler( async ( req: Request, res: Response ) => {
			const remoteSite: unknown = req.body?.remoteSite;
			if ( typeof remoteSite !== 'string' || ! remoteSite.includes( ':' ) ) {
				res.status( 400 ).json( { error: 'A remote site is required' } );
				return;
			}
			const connected = await connectLiveSite( execute, remoteSite );
			res.json( { connected } );
		} )
	);

	// Signs the preview in to a live site, for the app at `origin`, which frames it.
	api.post(
		'/live-sites/sign-in-preview',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { remoteSite, origin }: { remoteSite?: unknown; origin?: unknown } = req.body ?? {};
			if ( typeof remoteSite !== 'string' || ! remoteSite.includes( ':' ) ) {
				res.status( 400 ).json( { error: 'A remote site is required' } );
				return;
			}
			if ( typeof origin !== 'string' ) {
				res.status( 400 ).json( { error: 'An origin is required' } );
				return;
			}
			const url = await signInLivePreview( execute, remoteSite, origin );
			res.json( { url } );
		} )
	);

	// Starts downloading the plugins and themes a Blueprint installs; answers before they are in.
	api.post( '/blueprints/prefetch', ( req: Request, res: Response ) => {
		const blueprint: unknown = req.body?.blueprint;
		if ( ! blueprint || typeof blueprint !== 'object' || Array.isArray( blueprint ) ) {
			res.status( 400 ).json( { error: 'A Blueprint is required' } );
			return;
		}
		prefetchBlueprintPackages( execute, blueprint as Blueprint );
		res.status( 204 ).end();
	} );

	// Reads an uploaded Blueprint file for the add-site preview, then removes the upload.
	api.post(
		'/blueprints/read',
		asyncHandler( async ( req: Request, res: Response ) => {
			const upload = uploads.get( req.body?.path );
			if ( ! upload ) {
				res.status( 400 ).json( { error: 'Unknown Blueprint upload' } );
				return;
			}
			uploads.delete( upload.path );
			try {
				res.json( await readBlueprintPreview( upload.path ) );
			} finally {
				rm( upload.directory, { recursive: true, force: true }, () => undefined );
			}
		} )
	);

	// Import a backup into an already-created site. Uploaded files are cleaned up
	// after each attempt, so a retry must upload the selected File again.
	api.post(
		'/sites/:id/import',
		asyncHandler( async ( req: Request, res: Response ) => {
			const requestedPath = req.body?.path;
			if ( typeof requestedPath !== 'string' ) {
				res.status( 400 ).json( { error: 'Missing backup path' } );
				return;
			}
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			const upload = uploads.get( requestedPath );
			if ( ! upload ) {
				res.status( 400 ).json( { error: 'Unknown backup path' } );
				return;
			}
			uploads.delete( requestedPath );
			try {
				await new Promise< void >( ( resolve, reject ) => {
					const [ emitter ] = execute(
						[
							'import',
							'--path',
							site.path,
							upload.path,
							'--start-server',
							...( req.body?.suppressTracksEvent === true ? [ '--suppress-tracks-event' ] : [] ),
						],
						{ output: 'capture' }
					);
					emitter.on( 'success', () => resolve() );
					emitter.on( 'failure', ( { error } ) => reject( error ) );
					emitter.on( 'error', ( { error } ) => reject( error ) );
				} );
			} finally {
				rm( upload.directory, { recursive: true, force: true }, () => undefined );
			}
			res.status( 204 ).end();
		} )
	);

	// Browser drags can supply an image URL whose host restricts cross-origin reads.
	api.post(
		'/media/attach-image',
		asyncHandler( async ( req: Request, res: Response ) => {
			const image = await downloadImage( req.body?.url, {
				mimeTypes: STUDIO_CHAT_IMAGE_MIME_TYPES,
				maxBytes: STUDIO_CHAT_MAX_IMAGE_BYTES,
			} );
			if ( image === 'too-large' ) {
				res.status( 413 ).end();
				return;
			}
			if ( ! image ) {
				res.status( 422 ).end();
				return;
			}
			res
				.set( 'Content-Type', image.mimeType )
				.set( 'Cache-Control', 'no-store' )
				.send( Buffer.from( image.data ) );
		} )
	);

	// Reachable cross-origin from the browser, so deliberately not a general
	// file read: raster images under the sessions root or inside a site folder
	// (where generated images go) only.
	api.get(
		'/media/read',
		asyncHandler( async ( req: Request, res: Response ) => {
			const requested = typeof req.query.path === 'string' ? req.query.path : '';
			const media = await resolveLocalMediaFile( requested, [
				sessionsRoot,
				...( await readSitePaths() ),
			] );
			if ( ! media ) {
				res.status( 404 ).json( { error: 'Media not found' } );
				return;
			}
			res.setHeader( 'Content-Type', media.mimeType );
			res.setHeader( 'Content-Length', media.size );
			// Session files never change; a site image can be regenerated in place.
			res.setHeader(
				'Cache-Control',
				media.root === sessionsRoot ? 'private, max-age=31536000, immutable' : 'no-cache'
			);
			await pipeline( createReadStream( media.path ), res );
		} )
	);

	// --- Open in OS: folder / editor / terminal + app detection ---------------
	// The browser can't reach the filesystem, but the server runs on the user's
	// machine, so it opens paths in OS apps on the browser's behalf.

	// Editors + terminals detected on disk, so the preferences picker only offers
	// what's actually installed.
	api.get(
		'/installed-apps',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await detectInstalledAppsWithDefaultBrowser() );
		} )
	);

	// Agent apps Settings installs the Studio plugin in.
	api.get(
		'/agent-apps',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json(
				await detectAgentApps( { nodeBinary: nodeBinary ?? process.execPath, cliBinary } )
			);
		} )
	);

	api.post(
		'/agent-apps/:id/connect',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { id } = req.params;
			if ( ! isAgentAppId( id ) ) {
				res.status( 400 ).json( { error: `Unknown agent app: ${ id }` } );
				return;
			}
			await connectAgentApp( id, {
				nodeBinary: nodeBinary ?? process.execPath,
				cliBinary,
				openUrl,
			} );
			res.status( 204 ).end();
		} )
	);

	// Studio's root certificate, which signs every HTTPS site's certificate.
	api.get(
		'/certificate',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( { trusted: ! ( await hasUntrustedRootCA() ) } );
		} )
	);

	api.post(
		'/certificate/trust',
		asyncHandler( async ( _req: Request, res: Response ) => {
			// macOS has no automatic trust: show the file for a manual Keychain step.
			if ( process.platform === 'darwin' ) {
				await openPath( path.dirname( ROOT_CA_CERT_PATH ) );
			} else {
				await trustRootCA();
			}
			res.status( 204 ).end();
		} )
	);

	// --- Global preferences — the same config file the desktop uses ----------
	api.get(
		'/user-preferences',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readUserPreferences( preferencesContext() ) );
		} )
	);

	api.patch(
		'/user-preferences',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = userPreferencesPatchSchema.safeParse( req.body ?? {} );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'Invalid preferences' } );
				return;
			}
			await writeUserPreferences( parsed.data, {
				sitesRoot,
				recordTracksEvent: async ( event, props ) => {
					await options.recordTracksEvent?.( event, props ).catch( () => undefined );
				},
			} );
			if ( parsed.data.experimentalFeatureChange ) {
				void stopOrganizationWhenOff( execute ).catch( ( error ) => console.error( error ) );
			}
			res.status( 204 ).end();
		} )
	);

	// --- Feedback — one report to the WordPress Studio team, through the shared sender ---
	api.post(
		'/feedback',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z
				.object( { type: z.enum( STUDIO_FEEDBACK_TYPES ), message: z.string().trim().min( 1 ) } )
				.safeParse( req.body ?? {} );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'type and message required' } );
				return;
			}
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				res.status( 401 ).json( { error: 'Log in to WordPress.com to send feedback.' } );
				return;
			}
			try {
				res.json(
					await sendStudioFeedback( parsed.data, {
						accessToken: token.accessToken,
						userAgent: options.userAgent ?? getStudioUserAgent(),
					} )
				);
			} catch ( error ) {
				res.status( 502 ).json( { error: getErrorMessage( error ) ?? String( error ) } );
			}
		} )
	);

	api.get(
		'/onboarding',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readOnboardingCompleted() );
		} )
	);

	api.patch(
		'/onboarding',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = z
				.object( { completed: z.boolean(), analytics: onboardingAnalyticsSchema.optional() } )
				.safeParse( req.body );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'Invalid onboarding state' } );
				return;
			}
			if ( await writeOnboardingCompleted( parsed.data.completed ) ) {
				trackEvent( TRACKS_EVENTS.ONBOARDING_COMPLETE, {
					authenticated: !! ( await readAuthToken() ),
					...parsed.data.analytics,
				} );
			}
			res.status( 204 ).end();
		} )
	);

	api.get(
		'/usage-notice',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readUsageNoticePending() );
		} )
	);

	api.put(
		'/usage-notice/seen',
		asyncHandler( async ( _req: Request, res: Response ) => {
			await writeUsageNoticeSeen();
			res.status( 204 ).end();
		} )
	);

	api.get(
		'/onboarding-hints',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readOnboardingHints() );
		} )
	);

	api.patch(
		'/onboarding-hints',
		asyncHandler( async ( req: Request, res: Response ) => {
			const parsed = onboardingHintsSchema.safeParse( req.body ?? {} );
			if ( ! parsed.success ) {
				res.status( 400 ).json( { error: 'Invalid onboarding hints' } );
				return;
			}
			await writeOnboardingHints( parsed.data );
			res.status( 204 ).end();
		} )
	);

	// `readSite` rather than `listSites`: the email view polls the list while it's open.
	api.get(
		'/sites/:id/emails',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( ! ( await readSite( req.params.id ) ) ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( await listSiteEmails( req.params.id ) );
		} )
	);

	api.get(
		'/sites/:id/emails/:emailId',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( ! ( await readSite( req.params.id ) ) ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			res.json( await readSiteEmail( req.params.id, req.params.emailId ) );
		} )
	);

	api.post(
		'/sites/:id/open-email-folder',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( ! ( await readSite( req.params.id ) ) ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			await openPath( await ensureSiteEmailDirectory( req.params.id ) );
			res.status( 204 ).end();
		} )
	);

	api.post(
		'/sites/:id/open-folder',
		asyncHandler( async ( req: Request, res: Response ) => {
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			await openPath( site.path );
			res.status( 204 ).end();
		} )
	);

	const readPreferredEditor = async () =>
		( await readUserPreferences( preferencesContext() ) ).editor ??
		getFirstInstalledEditor( detectInstalledApps() );
	// No preference (or an unknown one) falls back to the system terminal.
	const readPreferredTerminal = async () => {
		const terminal = ( await readUserPreferences( preferencesContext() ) ).terminal;
		return terminal && isTerminal( terminal ) ? terminal : 'terminal';
	};

	api.post(
		'/sites/:id/open-in-browser',
		asyncHandler( async ( req: Request, res: Response ) => {
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: 'Site not found' } );
				return;
			}
			const relativeUrl = typeof req.body?.relativeUrl === 'string' ? req.body.relativeUrl : '';
			await openSiteInBrowser(
				getSiteBrowserUrl( site, relativeUrl, req.body?.autoLogin !== false ),
				openUrl
			);
			res.status( 204 ).end();
		} )
	);
	api.post(
		'/sites/:id/open-in-editor',
		asyncHandler( async ( req: Request, res: Response ) => {
			const editor = req.body?.editor ?? ( await readPreferredEditor() );
			if ( typeof editor !== 'string' || ! isEditor( editor ) ) {
				res.status( 400 ).json( { error: `Unsupported editor: ${ String( editor ) }` } );
				return;
			}
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			await openInEditor( editor, site.path );
			res.status( 204 ).end();
		} )
	);

	api.post(
		'/sites/:id/open-in-terminal',
		asyncHandler( async ( req: Request, res: Response ) => {
			const requested = req.body?.terminal;
			const terminal =
				typeof requested === 'string' && isTerminal( requested )
					? requested
					: await readPreferredTerminal();
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			await openInTerminal( terminal, site.path );
			res.status( 204 ).end();
		} )
	);

	// Studio Code AI quota for the signed-in account, proxied through the
	// server so the browser UI can show usage-cap messaging (e.g. the reset
	// date) without holding the wpcom token. `null` when signed out or the
	// quota can't be fetched — callers fall back to static copy.
	api.get(
		'/quota',
		asyncHandler( async ( _req: Request, res: Response ) => {
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				res.json( null );
				return;
			}
			try {
				res.json( await requestStudioAssistantQuota( token.accessToken ) );
			} catch ( error ) {
				res.status( 502 ).json( { error: ( error as Error ).message } );
			}
		} )
	);

	// AI credit top-up options priced for the signed-in account, proxied for
	// the same reason as the quota. `null` when signed out or pricing can't be
	// fetched — callers fall back to the single fixed top-up.
	api.get(
		'/top-up-pricing',
		asyncHandler( async ( req: Request, res: Response ) => {
			const token = await readAuthToken();
			const locale = typeof req.query.locale === 'string' ? req.query.locale : undefined;
			res.json(
				token?.accessToken
					? await fetchStudioAssistantTopUpPricing(
							token.accessToken,
							isSupportedLocale( locale ) ? locale : undefined
					  )
					: null
			);
		} )
	);

	// The signed-in account's invite link, proxied for the same reason as the quota. `null` when
	// signed out.
	api.get(
		'/referral',
		asyncHandler( async ( _req: Request, res: Response ) => {
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				res.json( null );
				return;
			}
			try {
				res.json( await requestStudioReferral( token.accessToken ) );
			} catch ( error ) {
				res.status( 502 ).json( { error: ( error as Error ).message } );
			}
		} )
	);

	// --- Remote sites: connections to sites on a provider ---------------------
	// All backed by the same @studio/common code the desktop uses. Reads the
	// providers' configs from the config file (WordPress.com: `studio auth login`).
	// WordPress.com site ids are numbers; other providers' are strings.
	function remoteSiteIdParam( provider: SitesProviderId, req: Request ): string | number {
		const { remoteSiteId } = req.params;
		return provider === 'wpcom' ? Number( remoteSiteId ) : remoteSiteId;
	}

	function readSitesProvider( req: Request, res: Response ): SitesProviderId | undefined {
		const provider = normalizeProviderId( req.params.provider, SITES_PROVIDER_IDS );
		if ( ! provider ) {
			res.status( 400 ).json( { error: 'provider must be a provider with sites' } );
		}
		return provider;
	}

	api.post(
		'/remote-sites/:provider/:remoteSiteId/activation',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await activateRemoteSite(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req ),
					req.body?.step
				)
			);
		} )
	);
	api.get(
		'/remote-sites/:provider/:remoteSiteId/agents/:agentId/conversations',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await listSiteConversations(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req ),
					req.params.agentId
				)
			);
		} )
	);
	api.post(
		'/remote-sites/:provider/:remoteSiteId/agents/:agentId/conversations/:conversationId/messages',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			const message = z
				.object( {
					text: z.string(),
					answer: z
						.object( { messageId: z.string().min( 1 ), taskId: z.string().min( 1 ).optional() } )
						.optional(),
					mentions: z.array( z.object( { type: z.enum( [ 'user', 'agent' ] ), id: z.string() } ) ),
					files: z
						.array( z.object( { url: z.string(), filename: z.string(), mediaType: z.string() } ) )
						.max( 8 )
						.optional(),
				} )
				.refine( ( { text, files } ) => !! ( text.trim() || files?.length ) )
				.safeParse( req.body );
			if ( ! message.success ) {
				res.status( 400 ).json( { error: 'Invalid message' } );
				return;
			}
			await sendSiteConversationMessage(
				getProviderServices( provider ),
				remoteSiteIdParam( provider, req ),
				req.params.agentId,
				req.params.conversationId,
				message.data,
				APP_CLIENT
			);
			res.json( {} );
		} )
	);
	api.get(
		'/remote-sites/:provider/:remoteSiteId/conversation-agents',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await listConversationAgents(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req )
				)
			);
		} )
	);
	api.get(
		'/remote-sites/:provider/:remoteSiteId/agents/:agentId/conversations/:conversationId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await getSiteConversation(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req ),
					req.params.agentId,
					req.params.conversationId
				)
			);
		} )
	);
	api.get(
		'/remote-sites/:provider/:remoteSiteId/visibility',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await getSiteVisibility(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req )
				)
			);
		} )
	);
	api.post(
		'/remote-sites/:provider/:remoteSiteId/visibility',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			const visibility = siteVisibilitySchema.safeParse( req.body?.visibility );
			if ( ! visibility.success ) {
				res.status( 400 ).json( { error: 'Invalid visibility request.' } );
				return;
			}
			res.json(
				await setSiteVisibility(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req ),
					visibility.data
				)
			);
		} )
	);
	api.get(
		'/remote-sites/:provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				const { localSiteId } = req.query as { localSiteId?: string };
				res.json( await getRemoteSites( provider, localSiteId ) );
			}
		} )
	);

	// Hosted sites the user explicitly added to the sidebar.
	api.post(
		'/remote-sites/:provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				await saveRemoteSite( provider, req.body );
				res.sendStatus( 204 );
			}
		} )
	);

	api.delete(
		'/remote-sites/:provider/:remoteSiteId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				await removeRemoteSite( provider, remoteSiteIdParam( provider, req ) );
				res.sendStatus( 204 );
			}
		} )
	);

	api.get(
		'/remote-sites/:provider/account',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				res.json( await listAccountSites( getProviderServices( provider ) ) );
			}
		} )
	);

	api.get(
		'/sites/:id/remote-sites/:provider/signed-out',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				res.json( await hasSignedOutConnections( provider, req.params.id ) );
			}
		} )
	);

	api.post(
		'/sites/:id/remote-sites/:provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				await connectPublishingSite( provider, req.params.id, req.body );
				res.sendStatus( 204 );
			}
		} )
	);

	api.get(
		'/remote-sites/:provider/file',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			const file = await openSiteFile(
				getProviderServices( provider ),
				String( req.query.site ),
				String( req.query.url )
			);
			res.setHeaders( file.headers );
			await pipeline( file.body!, res );
		} )
	);

	api.post(
		'/remote-sites/:provider/actions/:action',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( req.params.provider === 'local' ) {
				res.json(
					await runLocalBotChatAction(
						execute,
						req.params.action,
						req.body,
						runSiteConversationAction,
						runSiteAbility
					)
				);
				return;
			}
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				res.json(
					await runSitesAction(
						getProviderServices( provider ),
						req.params.action,
						req.body,
						APP_CLIENT
					)
				);
			}
		} )
	);

	api.post(
		'/remote-sites/:provider/resolve',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				res.json( await resolveRemoteSite( getProviderServices( provider ), { input: req.body } ) );
			}
		} )
	);

	api.get(
		'/remote-sites/:provider/creation-visibility',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				const input = z.record( z.string(), z.string() ).catch( {} ).parse( req.query );
				res.json( await getSiteCreationVisibility( getProviderServices( provider ), input ) );
			}
		} )
	);

	api.post(
		'/sites/:id/remote-sites/:provider/new',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) {
				return;
			}
			const input = z
				.object( {
					name: z.string().min( 1 ),
					visibility: z.enum( [ 'public', 'private' ] ).optional(),
					input: z.record( z.string(), z.string() ).optional(),
					connect: z.boolean().optional(),
				} )
				.safeParse( req.body );
			if ( ! input.success ) {
				res.status( 400 ).json( { error: 'Invalid site creation request.' } );
				return;
			}
			const { connect, ...site } = input.data;
			res.json(
				await createRemoteSite( getProviderServices( provider ), req.params.id, site, connect )
			);
		} )
	);

	api.delete(
		'/sites/:id/remote-sites/:provider/:remoteSiteId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				await forgetRemoteSite( provider, req.params.id, remoteSiteIdParam( provider, req ) );
				res.sendStatus( 204 );
			}
		} )
	);

	// --- Preview sites (snapshots) --------------------------------------------
	// Publishing responds with the preview's URL once it's live; its progress
	// streams as sync activity.
	api.get(
		'/snapshots',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await fetchSnapshots( execute ) );
		} )
	);

	// Proxied like the quota, so the browser never holds the wpcom token.
	api.get(
		'/snapshots/usage',
		asyncHandler( async ( _req: Request, res: Response ) => {
			const token = await readAuthToken();
			res.json( token?.accessToken ? await fetchSnapshotUsage( token.accessToken ) : null );
		} )
	);

	api.post(
		'/sites/:id/preview',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { hostname, name, liveSite } = req.body as {
				hostname?: string;
				name?: string;
				liveSite?: string;
			};
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			// A hostname means "refresh this existing preview"; otherwise create one.
			res.json( await syncRunner.preview( req.params.id, site.path, hostname, name, liveSite ) );
		} )
	);

	api.delete(
		'/snapshots',
		asyncHandler( async ( _req: Request, res: Response ) => {
			await deleteAllPreviewSites( execute );
			res.sendStatus( 204 );
		} )
	);

	api.delete(
		'/snapshots/:hostname',
		asyncHandler( async ( req: Request, res: Response ) => {
			await deletePreviewSite( execute, req.params.hostname );
			res.sendStatus( 204 );
		} )
	);

	api.patch(
		'/snapshots/:hostname',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { name } = req.body as { name?: string };
			if ( ! name?.trim() ) {
				res.status( 400 ).json( { error: 'name is required' } );
				return;
			}
			await renamePreviewSite( execute, req.params.hostname, name );
			res.sendStatus( 204 );
		} )
	);

	api.get(
		'/snapshots/:hostname/status',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await getPreviewStatus( execute, req.params.hostname ) );
		} )
	);

	api.get(
		'/sites/:id/publish-status/:remoteSiteId',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json(
				await getSitePublishStatus(
					execute,
					req.params.id,
					req.params.remoteSiteId,
					normalizeProviderId( String( req.query.provider ?? 'wpcom' ), SITES_PROVIDER_IDS ) ??
						'wpcom'
				)
			);
		} )
	);

	api.get(
		'/sites/:id/remote-sites/:provider/:remoteSiteId/checkpoints',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			res.json(
				await getServerCheckpoints(
					execute,
					req.params.id,
					provider,
					remoteSiteIdParam( provider, req )
				)
			);
		} )
	);

	api.post(
		'/sites/:id/remote-sites/:provider/:remoteSiteId/checkpoints/:checkpointId/restore',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) return;
			await restoreServerCheckpoint(
				execute,
				req.params.id,
				provider,
				remoteSiteIdParam( provider, req ),
				req.params.checkpointId
			);
			res.sendStatus( 204 );
		} )
	);

	// --- Sync: push to and pull from a connected remote site -----------------
	// Long-running; progress streams on the SSE `sync-activity` channel, and the
	// response comes once the sync has finished.
	function syncRoute( direction: 'push' | 'pull' ) {
		return asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( ! provider ) {
				return;
			}
			const { options } = req.body as { options?: PushSyncOptions & PullSyncOptions };
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === req.params.id );
			if ( ! site ) {
				res.status( 404 ).json( { error: `Site ${ req.params.id } not found` } );
				return;
			}
			const remote = { provider, id: remoteSiteIdParam( provider, req ) as string | number };
			res.json(
				await ( direction === 'push'
					? syncRunner.push( req.params.id, site.path, remote, options )
					: syncRunner.pull( req.params.id, site.path, remote, options ) )
			);
		} );
	}
	api.post( '/sites/:id/remote-sites/:provider/:remoteSiteId/push', syncRoute( 'push' ) );
	api.post( '/sites/:id/remote-sites/:provider/:remoteSiteId/pull', syncRoute( 'pull' ) );

	// Stop an in-flight push, pull or preview. No-op when nothing is running for the site,
	// and the operation itself refuses to stop once it has moved past its point
	// of no return (see `canCancelPush` / `canCancelPull` / `canCancelPreview`).
	api.post(
		'/sites/:id/sync/cancel',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { remoteSiteId } = req.body as { remoteSiteId?: string | number };
			if ( ! remoteSiteId ) {
				res.status( 400 ).json( { error: 'remoteSiteId is required' } );
				return;
			}
			syncRunner.cancel( req.params.id, remoteSiteId );
			res.sendStatus( 204 );
		} )
	);

	// Selective-pull lookups for the sync dialog: the remote site's latest
	// backup, and the files in it.
	api.get(
		'/remote-sites/:provider/:remoteSiteId/backup',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			if ( provider ) {
				// No backup yet (or lookup failure) rejects and surfaces as a 500 via
				// the error middleware — the dialog needs the error state to disable
				// per-item selection and force a full sync.
				res.json(
					await getRemoteBackupId(
						getProviderServices( provider ),
						remoteSiteIdParam( provider, req )
					)
				);
			}
		} )
	);

	api.get(
		'/remote-sites/:provider/:remoteSiteId/backup-files',
		asyncHandler( async ( req: Request, res: Response ) => {
			const provider = readSitesProvider( req, res );
			const { backupId, path: treePath } = req.query as { backupId?: string; path?: string };
			if ( ! provider ) {
				return;
			}
			if ( ! backupId || ! treePath ) {
				res.status( 400 ).json( { error: 'backupId and path are required' } );
				return;
			}
			res.json(
				await listRemoteBackupFiles(
					getProviderServices( provider ),
					remoteSiteIdParam( provider, req ),
					backupId,
					treePath
				)
			);
		} )
	);

	// Start watching for the WordPress.com site the user is about to create in the
	// "Create new" checkout tab (the local analog of the desktop's deep link). The
	// new site, once it appears in the account, is reported on the `sync-connect`
	// SSE channel; this responds immediately while the watch runs in the background.
	api.post(
		'/sites/:id/watch-published-site',
		asyncHandler( async ( req: Request, res: Response ) => {
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				res.status( 401 ).json( { error: 'Authentication required.' } );
				return;
			}
			const studioSiteId = req.params.id;
			const site = ( await listSites( execute ) ).find( ( s ) => s.id === studioSiteId );
			const expectedName = site?.customDomain ?? site?.name ?? '';
			const knownIds = new Set(
				( await wpcomSites.list( { token: token.accessToken } ) ).map( ( s ) => s.id )
			);
			startPublishWatch( studioSiteId, expectedName, token.accessToken, knownIds );
			res.sendStatus( 202 );
		} )
	);

	// --- AI sessions ----------------------------------------------------------
	api.get(
		'/sessions',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await listHydratedAiSessions( sessionsRoot ) );
		} )
	);

	api.post(
		'/sessions/:id/undo-image',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( runManager.listActiveAgentRuns().some( ( run ) => run.sessionId === req.params.id ) ) {
				res.json( false );
				return;
			}
			res.json( await undoSessionImage( execute, req.params.id, req.body.id ) );
		} )
	);

	api.post(
		'/sessions/:id/branch',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( typeof req.body.entryId !== 'string' || ! req.body.entryId.trim() ) {
				res.status( 400 ).json( { error: 'A message is required.' } );
				return;
			}
			res.json( await branchSession( sessionsRoot, req.params.id, req.body.entryId ) );
		} )
	);

	api.post(
		'/sessions',
		asyncHandler( async ( req: Request, res: Response ) => {
			// Bind the new chat to the requested local site (the same way the
			// desktop does), so "new chat" on a site is placed under it, or to
			// the remote site it works on directly.
			const { siteId, remoteSite, channelId, isChannelMain } = req.body as {
				siteId?: string;
				channelId?: string;
				isChannelMain?: boolean;
				remoteSite?: RemoteSessionSite;
			};
			let site;
			if ( siteId ) {
				const found = ( await listSites( execute ) ).find( ( s ) => s.id === siteId );
				if ( found ) {
					site = { id: found.id, name: found.name, path: found.path };
				}
			}
			let summary;
			try {
				summary = await createHydratedAiSession( sessionsRoot, {
					site,
					remoteSite,
					channelId,
					isChannelMain: isChannelMain === true,
				} );
			} catch ( error ) {
				res.status( 400 ).json( { error: ( error as Error ).message } );
				return;
			}
			res.json( summary );

			// Created in-process here, as in the desktop's Main.
			trackEvent( TRACKS_EVENTS.CODE_SESSION_CREATED, {
				...getAiTracksIdentity( summary.id ),
				has_site: Boolean( site || remoteSite ),
			} );
		} )
	);

	api.post(
		'/sessions/search-messages',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { query, sessionIds } = req.body ?? {};
			const controller = new AbortController();
			const cancel = () => {
				if ( ! res.writableEnded ) controller.abort();
			};
			res.on( 'close', cancel );
			try {
				const results = await searchSessionMessages(
					sessionsRoot,
					query,
					sessionIds,
					controller.signal
				);
				if ( ! controller.signal.aborted ) res.json( results );
			} catch ( error ) {
				if ( ! controller.signal.aborted ) throw error;
			} finally {
				res.off( 'close', cancel );
			}
		} )
	);

	api.get(
		'/sessions/:id',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await loadHydratedAiSession( sessionsRoot, req.params.id ) );
		} )
	);

	api.get(
		'/session-queues',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await readChatQueues( sessionsRoot ) );
		} )
	);

	api.put(
		'/sessions/:id/queue',
		asyncHandler( async ( req: Request, res: Response ) => {
			await writeChatQueue( sessionsRoot, req.params.id, req.body );
			res.sendStatus( 204 );
		} )
	);

	api.delete(
		'/sessions/:id',
		asyncHandler( async ( req: Request, res: Response ) => {
			await deleteHydratedAiSession( sessionsRoot, req.params.id );
			res.sendStatus( 204 );
		} )
	);

	api.patch(
		'/sessions/:id',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json(
				await updateHydratedAiSessionMetadata(
					sessionsRoot,
					req.params.id,
					req.body as AiSessionMetadata
				)
			);
		} )
	);

	api.post(
		'/sessions/:id/model',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { model } = req.body as { model?: string };
			if ( ! model || ! findAiModel( model ) ) {
				res.status( 400 ).json( { error: `Unknown AI model: ${ model }` } );
				return;
			}
			await appendModelChangeEntry( sessionsRoot, req.params.id, '', model );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sessions/:id/site-agent',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { agentId, model } = req.body as { agentId?: unknown; model?: unknown };
			if (
				typeof agentId !== 'string' ||
				! agentId ||
				( model !== undefined && typeof model !== 'string' )
			) {
				res.status( 400 ).json( { error: 'An agent ID is required' } );
				return;
			}
			await setSessionSiteAgent( sessionsRoot, req.params.id, { agentId, model } );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sessions/:id/site-agent-model',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { model } = req.body as { model?: unknown };
			if ( typeof model !== 'string' || ! model ) {
				res.status( 400 ).json( { error: 'model is required' } );
				return;
			}
			await setSessionSiteAgentModel( sessionsRoot, req.params.id, model );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sessions/:id/provider',
		asyncHandler( async ( req: Request, res: Response ) => {
			const {
				provider: requested,
				model,
				thinking,
			} = req.body as {
				provider?: string;
				model?: string;
				thinking?: string;
			};
			const provider = requested ? normalizeProviderId( requested, AI_PROVIDER_IDS ) : undefined;
			if ( ! provider ) {
				res.status( 400 ).json( { error: `Unknown AI provider: ${ requested }` } );
				return;
			}
			if ( ! model || ! servesAiModel( provider, model ) ) {
				res.status( 400 ).json( { error: `Model ${ model } is not served by ${ provider }` } );
				return;
			}
			const level = THINKING_SETTINGS.find( ( id ) => id === thinking );
			if ( thinking !== undefined && ! level ) {
				res.status( 400 ).json( { error: `Unknown thinking level: ${ thinking }` } );
				return;
			}
			await appendStudioEntry( sessionsRoot, req.params.id, 'studio.session_context', {
				provider: toStoredProviderId( provider ),
				model,
				thinking: level,
			} );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sessions/:id/thinking',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { model, thinking } = req.body as { model?: string; thinking?: string };
			if ( ! model || ! findAiModel( model ) ) {
				res.status( 400 ).json( { error: `Unknown AI model: ${ model }` } );
				return;
			}
			const level = THINKING_SETTINGS.find( ( id ) => id === thinking );
			if ( ! level ) {
				res.status( 400 ).json( { error: `Unknown thinking level: ${ thinking }` } );
				return;
			}
			await appendStudioEntry( sessionsRoot, req.params.id, 'studio.session_context', {
				model,
				thinking: level,
			} );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sessions/:id/messages',
		asyncHandler( async ( req: Request, res: Response ) => {
			const { prompt, displayMessage, visualAnnotations } = req.body as {
				prompt?: string;
				displayMessage?: string;
				visualAnnotations?: unknown;
			};
			if ( ! prompt ) {
				res.status( 400 ).json( { error: 'prompt is required' } );
				return;
			}
			let images: StudioChatImage[];
			let files: StudioChatFileAttachment[];
			let validatedVisualAnnotations: StudioVisualAnnotationSummary[] | undefined;
			let reply: ReturnType< typeof validateReplyReference >;
			try {
				reply = validateReplyReference( req.body.reply );
				images = validateStudioChatImages( req.body.images );
				files = validateStudioChatFiles( req.body.files );
				validatedVisualAnnotations = validateStudioVisualAnnotations( visualAnnotations, images );
			} catch ( error ) {
				res.status( 400 ).json( { error: ( error as Error ).message } );
				return;
			}
			const input = {
				sessionId: req.params.id,
				prompt: expandSkillCommandPrompt( prompt ),
				turnId: typeof req.body.turnId === 'string' ? req.body.turnId : undefined,
				reply,
				displayMessage,
				images,
				files,
				visualAnnotations: validatedVisualAnnotations,
			};
			const result =
				req.body.threadEntryId !== undefined
					? await runManager.startThreadReply( sessionsRoot, req.body.threadEntryId, input )
					: { ...runManager.startAgentRun( input ), sessionId: undefined };
			void recordAnnotationSubmitted( {
				annotationCount: validatedVisualAnnotations?.length ?? 0,
				sessionsRoot,
				sessionId: result.sessionId ?? req.params.id,
				record: options.recordTracksEvent,
			} );
			res.json( result );
		} )
	);

	api.get(
		'/organization/bots',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await getOrganizationBots( execute ) );
		} )
	);

	api.put(
		'/organization/bots',
		asyncHandler( async ( req: Request, res: Response ) => {
			const draft = botChangeSchema.safeParse( req.body );
			if ( ! draft.success ) {
				res.status( 400 ).json( { error: 'Invalid bot' } );
				return;
			}
			res.json( await saveOrganizationBot( execute, draft.data ) );
		} )
	);

	api.get(
		'/organization/channels',
		asyncHandler( async ( _req, res ) => {
			res.json( await getOrganizationChannels() );
		} )
	);
	api.put(
		'/organization/channels',
		asyncHandler( async ( req, res ) => {
			res.json(
				await changeOrganizationChannel(
					execute,
					organizationChannelChangeSchema.parse( req.body )
				)
			);
		} )
	);

	api.post(
		'/organization/chat-members',
		asyncHandler( async ( req: Request, res: Response ) => {
			const input = chatMembersInputSchema.safeParse( req.body );
			if ( ! input.success ) {
				res.status( 400 ).json( { error: 'Invalid chat members request' } );
				return;
			}
			res.json( await getOrganizationChatMembers( execute, input.data ) );
		} )
	);

	api.delete(
		'/organization/bots/:id',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await deleteOrganizationBot( execute, req.params.id ) );
		} )
	);

	api.post(
		'/organization/knowledge',
		asyncHandler( async ( req, res ) => {
			res.json(
				await runOrganizationKnowledgeRequest( execute, knowledgeRequestSchema.parse( req.body ) )
			);
		} )
	);

	api.get(
		'/organization/automations',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await getOrganizationAutomations() );
		} )
	);

	api.put(
		'/organization/automations',
		asyncHandler( async ( req: Request, res: Response ) => {
			const change = automationChangeSchema.safeParse( req.body );
			if ( ! change.success ) {
				res.status( 400 ).json( { error: 'Invalid automation change' } );
				return;
			}
			res.json( await changeOrganizationAutomation( execute, change.data ) );
		} )
	);

	api.post(
		'/organization/bots/:id/move',
		asyncHandler( async ( req: Request, res: Response ) => {
			const move = z.object( { site: z.string().min( 1 ) } ).safeParse( req.body );
			if ( ! move.success ) {
				res.status( 400 ).json( { error: 'Invalid site' } );
				return;
			}
			res.json( await moveOrganizationBot( execute, req.params.id, move.data.site ) );
		} )
	);

	// --- A site's skills and instruction files ---------------------------------
	// Bundled next to the CLI entry, as the desktop app finds them.
	const bundledSkillsPath = path.join( path.dirname( cliBinary ), 'wp-files', 'skills' );

	const readAgentFileRequest = async ( req: Request, res: Response ) => {
		const kind = req.params.kind;
		const sitePath = await readSitePath( req.params.id );
		if ( ( kind !== 'skills' && kind !== 'instructions' ) || ! sitePath ) {
			res.status( 404 ).json( { error: 'Not found' } );
			return null;
		}
		return { sitePath, kind: kind as SiteAgentFileKind };
	};

	api.get(
		'/sites/:id/agent-files/:kind',
		asyncHandler( async ( req: Request, res: Response ) => {
			const target = await readAgentFileRequest( req, res );
			if ( target ) {
				res.json( await getSiteAgentFiles( target.sitePath, target.kind ) );
			}
		} )
	);

	api.put(
		'/sites/:id/agent-files/:kind/:fileId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const target = await readAgentFileRequest( req, res );
			if ( ! target ) {
				return;
			}
			if ( typeof req.body?.enabled !== 'boolean' ) {
				res.status( 400 ).json( { error: 'enabled required' } );
				return;
			}
			await setSiteAgentFileEnabled(
				target.sitePath,
				bundledSkillsPath,
				target.kind,
				req.params.fileId,
				req.body.enabled
			);
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/sites/:id/agent-files/:kind/:fileId/open',
		asyncHandler( async ( req: Request, res: Response ) => {
			const target = await readAgentFileRequest( req, res );
			if ( ! target ) {
				return;
			}
			// The path uses the catalog's id, never the requested one, so it stays inside the site.
			const file = ( await getSiteAgentFiles( target.sitePath, target.kind ) ).find(
				( candidate ) => candidate.id === req.params.fileId
			);
			const relative =
				file &&
				getSiteAgentFilePaths( target.kind, file.id ).find( ( candidate ) =>
					existsSync( path.join( target.sitePath, candidate ) )
				);
			if ( ! relative ) {
				res.status( 404 ).json( { error: 'File not found' } );
				return;
			}
			const folder = path.join( target.sitePath, getSiteAgentFileFolder( target.kind, relative ) );
			if ( req.body?.target === 'editor' ) {
				const editor = await readPreferredEditor();
				if ( ! editor ) {
					res.status( 400 ).json( { error: 'No preferred editor configured.' } );
					return;
				}
				await openInEditor( editor, path.join( target.sitePath, relative ) );
			} else if ( req.body?.target === 'terminal' ) {
				await openInTerminal( await readPreferredTerminal(), folder );
			} else {
				await openPath( folder );
			}
			res.sendStatus( 204 );
		} )
	);

	api.delete(
		'/sites/:id/agent-files/:kind/:fileId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const target = await readAgentFileRequest( req, res );
			if ( target ) {
				await removeSiteAgentFile( target.sitePath, target.kind, req.params.fileId );
				res.sendStatus( 204 );
			}
		} )
	);

	// A site's own skills, made and changed in the app.
	const readSkillDraft = ( req: Request, res: Response ): SkillDraft | null => {
		const { name, description, instructions } = req.body ?? {};
		if (
			typeof name !== 'string' ||
			typeof description !== 'string' ||
			typeof instructions !== 'string'
		) {
			res.status( 400 ).json( { error: 'name, description and instructions required' } );
			return null;
		}
		return { name, description, instructions };
	};

	api.post(
		'/sites/:id/skills',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: 'Not found' } );
				return;
			}
			const draft = readSkillDraft( req, res );
			if ( draft ) {
				res.json( { id: await createSiteSkill( sitePath, draft, RESERVED_SKILL_NAMES ) } );
			}
		} )
	);

	api.get(
		'/sites/:id/skills/:skillId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: 'Not found' } );
				return;
			}
			res.json( await getSiteSkillDetails( sitePath, req.params.skillId ) );
		} )
	);

	api.put(
		'/sites/:id/skills/:skillId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const sitePath = await readSitePath( req.params.id );
			if ( ! sitePath ) {
				res.status( 404 ).json( { error: 'Not found' } );
				return;
			}
			const draft = readSkillDraft( req, res );
			if ( draft ) {
				res.json( {
					id: await updateSiteSkill( sitePath, req.params.skillId, draft, RESERVED_SKILL_NAMES ),
				} );
			}
		} )
	);

	// --- The user's skills for all sites ---------------------------------------
	api.get(
		'/global-skills',
		asyncHandler( async ( _req: Request, res: Response ) => {
			res.json( await getGlobalSkills() );
		} )
	);

	const readGlobalSkillSource = ( req: Request, res: Response ): GlobalSkillSource | null => {
		const { source } = req.params;
		if ( source !== 'studio' && source !== 'agents' ) {
			res.status( 404 ).json( { error: 'Not found' } );
			return null;
		}
		return source;
	};

	api.put(
		'/global-skills/:source/:skillId',
		asyncHandler( async ( req: Request, res: Response ) => {
			const source = readGlobalSkillSource( req, res );
			if ( ! source ) {
				return;
			}
			if ( typeof req.body?.enabled !== 'boolean' ) {
				res.status( 400 ).json( { error: 'enabled required' } );
				return;
			}
			await setGlobalSkillEnabled( source, req.params.skillId, req.body.enabled );
			res.sendStatus( 204 );
		} )
	);

	api.post(
		'/global-skills/:source/:skillId/open',
		asyncHandler( async ( req: Request, res: Response ) => {
			const source = readGlobalSkillSource( req, res );
			if ( source ) {
				await openPath( await getGlobalSkillDirectory( source, req.params.skillId ) );
				res.sendStatus( 204 );
			}
		} )
	);

	// Studio's own are made and changed in the app; the other agents' skills in their folder.
	api.post(
		'/global-skills/studio',
		asyncHandler( async ( req: Request, res: Response ) => {
			const draft = readSkillDraft( req, res );
			if ( draft ) {
				res.json( { id: await createGlobalSkill( draft, RESERVED_SKILL_NAMES ) } );
			}
		} )
	);

	api.get(
		'/global-skills/studio/:skillId',
		asyncHandler( async ( req: Request, res: Response ) => {
			res.json( await getGlobalSkillDetails( req.params.skillId ) );
		} )
	);

	api.put(
		'/global-skills/studio/:skillId/content',
		asyncHandler( async ( req: Request, res: Response ) => {
			const draft = readSkillDraft( req, res );
			if ( draft ) {
				res.json( {
					id: await updateGlobalSkill( req.params.skillId, draft, RESERVED_SKILL_NAMES ),
				} );
			}
		} )
	);

	// Only Studio's own can be deleted: the other agents' skills are theirs too.
	api.delete(
		'/global-skills/studio/:skillId',
		asyncHandler( async ( req: Request, res: Response ) => {
			await removeGlobalSkill( req.params.skillId );
			res.sendStatus( 204 );
		} )
	);

	// --- Runs -----------------------------------------------------------------
	api.get( '/runs/active', ( _req: Request, res: Response ) => {
		res.json( runManager.listActiveAgentRuns() );
	} );

	api.post(
		'/runs/:runId/steer',
		asyncHandler( async ( req: Request, res: Response ) => {
			if ( typeof req.body.id !== 'string' || typeof req.body.payload?.prompt !== 'string' ) {
				res.status( 400 ).json( { error: 'A message and input ID are required.' } );
				return;
			}
			try {
				res.json(
					await runManager.steerAgentRun( req.params.runId, req.body.id, req.body.payload )
				);
			} catch ( error ) {
				res.status( 400 ).json( { error: ( error as Error ).message } );
			}
		} )
	);
	api.post( '/runs/:runId/interrupt', ( req: Request, res: Response ) => {
		runManager.interruptAgentRun( req.params.runId );
		res.sendStatus( 204 );
	} );

	api.post( '/runs/:runId/answer', ( req: Request, res: Response ) => {
		const { answers, questionRequestId } = req.body as {
			answers?: Record< string, string >;
			questionRequestId?: string;
		};
		try {
			runManager.answerAgentRun( req.params.runId, answers ?? {}, questionRequestId );
			res.sendStatus( 204 );
		} catch ( error ) {
			res.status( 409 ).json( { error: ( error as Error ).message } );
		}
	} );

	api.post( '/runs/:runId/ui-result', ( req: Request, res: Response ) => {
		const { requestId, result } = req.body as { requestId?: unknown; result?: unknown };
		if ( typeof requestId !== 'string' || ! isUiControlResult( result ) ) {
			res.status( 400 ).json( { error: 'A request ID and a result are required.' } );
			return;
		}
		runManager.answerAgentUiRequest( req.params.runId, requestId, result );
		res.sendStatus( 204 );
	} );

	app.use( '/api', api );

	// OAuth redirect target for the browser login flow (registered before the SPA
	// fallback so it isn't swallowed by it).
	app.get( '/auth/callback', ( _req: Request, res: Response ) => {
		res.setHeader( 'Content-Type', 'text/html; charset=utf-8' );
		res.send( getSignInCallbackPage( { returnTo: 'app' } ) );
	} );

	// --- Web UI ---------------------------------------------------------------
	const uiIndex = uiDist ? path.join( uiDist, 'index.local.html' ) : undefined;
	const hasUi = !! uiIndex && existsSync( uiIndex );
	if ( uiDist && hasUi ) {
		app.use( express.static( uiDist ) );
		// SPA fallback: the app uses real-path routing, so any unmatched HTML
		// navigation reloads into the app shell. API routes keep precedence.
		app.get( '*', ( req: Request, res: Response, next ) => {
			if ( ( req.headers.accept ?? '' ).includes( 'text/html' ) ) {
				res.sendFile( uiIndex! );
				return;
			}
			next();
		} );
	}

	app.use( ( err: unknown, _req: Request, res: Response, _next: ( e?: unknown ) => void ) => {
		if ( err instanceof ConnectError ) {
			res.status( 400 ).json( { error: err.message } );
			return;
		}
		const message = err instanceof Error ? err.message : String( err );
		res.status( 500 ).json( { error: message } );
	} );

	const server = await new Promise< ReturnType< typeof app.listen > >( ( resolve ) => {
		// Loopback only: the server is unauthenticated and must not be reachable from the network.
		const listening = app.listen( port, '127.0.0.1', () => resolve( listening ) );
	} );

	const address = server.address();
	const listeningPort = typeof address === 'object' && address ? address.port : port;
	const url = `http://localhost:${ listeningPort }`;
	// With --port 0 the OS chooses the port when the server starts listening.
	allowedOrigins.add( url );
	allowedOrigins.add( `http://127.0.0.1:${ listeningPort }` );

	return {
		url,
		port: listeningPort,
		async close() {
			stopAutomations();
			cliRunner.killAll();
			for ( const watch of publishWatches.values() ) {
				watch.cancelled = true;
			}
			publishWatches.clear();
			for ( const client of sseClients ) {
				client.end();
			}
			sseClients.clear();
			await new Promise< void >( ( resolve ) => server.close( () => resolve() ) );
		},
	};
}

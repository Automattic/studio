import { readTourProgress, tourProgressPatch } from '../tour-progress';
import { DEBUG_LOG_RELATIVE_PATH, SITE_FILE_SCHEME } from '@studio/common/constants';
import {
	getErrorMessage,
	stripCliErrorEnvelope,
	stripIpcErrorPrefix,
} from '@studio/common/lib/error-formatting';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { sanitizeFolderName } from '@studio/common/lib/sanitize-folder-name';
import {
	getSiteAgentFileFolder,
	getSiteAgentFilePaths,
} from '@studio/common/lib/site-agent-file-paths';
import { fetchSnapshotUsage } from '@studio/common/lib/snapshots';
import { requestStudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import { fetchStudioAssistantTopUpPricing } from '@studio/common/lib/studio-assistant-top-up-pricing';
import { requestStudioReferral } from '@studio/common/lib/studio-referral';
import { SyncCancelledError } from '@studio/common/lib/sync/cancel';
import { getFirstInstalledEditor } from '@studio/common/lib/user-settings/editor';
import { fetchWordPressVersions } from '@studio/common/lib/wordpress-versions';
import type { VoiceInputStatus } from '@studio/common/lib/voice-input-format';
import { __ } from '@wordpress/i18n';
import { buildPublishCheckoutUrl } from '../publish-checkout-url';
import { toPortConflictError } from '@/data/core/port-conflict';
import type {
	AddSitePayload,
	AgentApp,
	ActiveAgentRun,
	AiSessionSummary,
	AppGlobals,
	AuthUser,
	Checkpoint,
	Connector,
	InstalledApps,
	LocalMediaFile,
	LoadedAiSession,
	AppUpdateStatus,
	ProposedSitePath,
	SelectedSiteFolder,
	SiteDetails,
	SiteAgentFile,
	GlobalSkill,
	PreviewStatus,
	Snapshot,
	SnapshotUsage,
	StudioAssistantQuota,
	StudioAssistantTopUpPricing,
	SupportedEditor,
	UserPreferences,
} from '../../types';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { Blueprint } from '@studio/blueprints';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type { StoredAuthToken } from '@studio/common/lib/auth-token-schema';
import type { AuthAnalytics, OnboardingAnalytics } from '@studio/common/lib/auth-tracks';
import type { SiteEvent, SiteListItem, SnapshotEvent } from '@studio/common/lib/cli-events';
import type { TerminalEvent } from '@studio/common/lib/terminal/types';
import type { ImageDownload } from '@studio/common/lib/download-image';
import type { TracksAuthSource } from '@studio/common/lib/record-tracks-event';
import type { SyncEvent } from '@studio/common/lib/sync/activity';
import type { RawDirectoryEntry } from '@studio/common/types/sync-tree';
import type { WorkspaceLayout } from '@studio/common/types/workspace-layout';

function generateBackupFilename( siteName: string ): string {
	const now = new Date();
	const pad = ( n: number ) => String( n ).padStart( 2, '0' );
	const timestamp =
		`${ now.getFullYear() }-${ pad( now.getMonth() + 1 ) }-${ pad( now.getDate() ) }` +
		`-${ pad( now.getHours() ) }-${ pad( now.getMinutes() ) }-${ pad( now.getSeconds() ) }`;
	return sanitizeFolderName( `studio-backup-${ siteName }-${ timestamp }` );
}

/**
 * Creates a connector that delegates to the Electron IPC bridge.
 * Expects `window.ipcApi` to be exposed by the preload script.
 */
export function createIpcConnector(): Connector {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const ipcApi = ( window as any ).ipcApi;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const ipcListener = ( window as any ).ipcListener;

	if ( ! ipcApi ) {
		throw new Error(
			'IPC API not available. Are you running inside Electron with the preload script?'
		);
	}

	function getBlueprintFilePath( file: File ): string {
		const filePath = ( ipcApi.getPathForFile( file ) as string ) ?? '';
		if ( ! filePath ) {
			throw new Error(
				__( 'Unable to resolve the ZIP file path. Try choosing the file via the button.' )
			);
		}
		return filePath;
	}

	// The IPC connector only runs in Electron, so `navigator` reflects the
	// desktop OS.
	const isMacOS = /mac/i.test( navigator.platform || navigator.userAgent );

	// Unwrap Electron's IPC error envelope, and the CLI's, so user-facing
	// messages (e.g. why a key was rejected) can be shown as-is.
	async function unwrapIpcError< T >( call: Promise< T > ): Promise< T > {
		try {
			return await call;
		} catch ( error ) {
			throw new Error(
				stripCliErrorEnvelope( stripIpcErrorPrefix( getErrorMessage( error ) ?? String( error ) ) )
			);
		}
	}

	async function resolveEditor(): Promise< SupportedEditor > {
		const { editor } = ( await ipcApi.getUserPreferences() ) as { editor: SupportedEditor | null };
		const resolved =
			editor ??
			getFirstInstalledEditor( ( await ipcApi.getInstalledAppsAndTerminals() ) as InstalledApps );
		if ( ! resolved ) {
			throw new Error( 'No preferred editor configured.' );
		}
		return resolved;
	}

	// Preview CLI commands are path-based, not id-based. Look up the matching
	// site once per call so UI code can keep working with the stable site id.
	async function resolveSiteFolder( siteId: string ): Promise< string > {
		const sites = ( await ipcApi.getSiteDetails() ) as SiteDetails[];
		const site = sites.find( ( candidate ) => candidate.id === siteId );
		if ( ! site ) {
			throw new Error( `Site ${ siteId } not found` );
		}
		return site.path;
	}

	return {
		async init() {
			// Install the application menu (View > Toggle DevTools, etc.).
			await ipcApi.setupAppMenu();
		},

		// Native desktop app: every affordance is available.
		capabilities: {
			chatMentions: true,
			selectionReplyShortcut: true,
			sidebarSiteReorder: true,
			sidebarSiteInsert: true,
			siteActivation: true,
			nativeFolderPicker: true,
			studioLogs: true,
			loopbackSignIn: true,
			localMachine: true,
			interactiveTour: true,
			globalSkills: true,
			checkpoints: true,
			serverCheckpoints: true,
			staticSiteImport: true,
		},

		agenticRequiresAuth: true,

		async getAuthUser(): Promise< AuthUser | null > {
			const token = await ipcApi.getAuthenticationToken();
			if ( ! token ) {
				return null;
			}
			return {
				id: token.id,
				email: token.email,
				displayName: token.displayName,
			};
		},

		async authenticate(
			signup = false,
			source: TracksAuthSource = 'unknown',
			analytics?: AuthAnalytics
		): Promise< void > {
			await ipcApi.authenticate( signup, source, analytics );
		},

		async logout(): Promise< void > {
			await ipcApi.clearAuthenticationToken();
		},

		onAuthStateChanged( listener ) {
			return ipcListener.subscribe( 'auth-updated', () => listener() );
		},

		async getOnboardingCompleted(): Promise< boolean > {
			return ipcApi.getOnboardingData();
		},

		async setOnboardingCompleted(
			completed: boolean,
			analytics?: OnboardingAnalytics
		): Promise< void > {
			await ipcApi.saveOnboarding( completed, analytics );
		},

		async getUsageNoticePending(): Promise< boolean > {
			return ipcApi.getUsageNoticePending();
		},

		async setUsageNoticeSeen(): Promise< void > {
			await ipcApi.saveUsageNoticeSeen();
		},

		// Sites
		async getSites(): Promise< SiteDetails[] > {
			return ( await ipcApi.getSiteDetails() ) as SiteDetails[];
		},

		async createSite( params ) {
			const {
				name,
				path,
				phpVersion,
				fileAccess,
				wpVersion,
				customDomain,
				enableHttps,
				adminUsername,
				adminPassword,
				adminEmail,
				skipStart,
				blueprint,
				staticImportSource,
				flowType,
			} = params;
			const libraryEntry =
				blueprint && typeof blueprint === 'object' && 'librarySlug' in blueprint
					? blueprint
					: undefined;
			const source = libraryEntry ? libraryEntry.bundleUrl ?? libraryEntry.blueprint : blueprint;
			const created = ipcApi.createSite( path, {
				siteName: name,
				phpVersion,
				fileAccess,
				wpVersion,
				customDomain,
				enableHttps,
				adminUsername,
				adminPassword,
				adminEmail,
				noStart: skipStart,
				blueprint: source instanceof File ? getBlueprintFilePath( source ) : source,
				blueprintSlug: libraryEntry?.librarySlug,
				staticImportSource,
				flowType,
			} );
			return ( await unwrapIpcError( created ) ) as SiteDetails;
		},

		deleteSite( id, deleteFiles = true ) {
			return ipcApi.deleteSite( id, deleteFiles );
		},

		async copySite( sourceSiteId ): Promise< SiteDetails > {
			return ( await unwrapIpcError( ipcApi.copySite( sourceSiteId ) ) ) as SiteDetails;
		},

		async generateProposedSiteName( usedSites ): Promise< string > {
			return ( await ipcApi.generateSiteNameFromList( usedSites ) ) as string;
		},

		async generateNumberedSiteName( baseName, usedSites ): Promise< string > {
			return ( await ipcApi.generateNumberedNameFromList( baseName, usedSites ) ) as string;
		},

		async generateProposedSitePath( siteName ): Promise< ProposedSitePath > {
			const response = ( await ipcApi.generateProposedSitePath( siteName ) ) as {
				path: string;
				isEmpty: boolean;
				isWordPress: boolean;
				isNameTooLong?: boolean;
			};
			return {
				path: response.path,
				isEmpty: response.isEmpty,
				isWordPress: response.isWordPress,
				isNameTooLong: response.isNameTooLong,
			};
		},

		async selectSiteFolder( defaultPath, options ): Promise< SelectedSiteFolder | null > {
			const title = options?.allowSiteFiles
				? __( 'Choose a site source' )
				: options?.allowBlueprints
				? __( 'Open a site or Blueprint' )
				: __( 'Choose folder for site' );
			const response = await unwrapIpcError< SelectedSiteFolder | null >(
				ipcApi.showOpenFolderDialog( title, defaultPath, options )
			);
			return response ?? null;
		},

		async findSamePath( paths, path ) {
			return ( await ipcApi.findSamePath( paths, path ) ) as number;
		},

		getWordPressVersions: fetchWordPressVersions,

		async getWpVersion( siteId ) {
			return ( await ipcApi.getWpVersion( siteId ) ) as string;
		},

		async downloadChatImage( url ) {
			const image: ImageDownload = await ipcApi.downloadChatImage( url );
			return image && image !== 'too-large'
				? new Blob( [ image.data ], { type: image.mimeType } )
				: image;
		},
		async getFilePath( file ) {
			// A file with no path on disk (pasted text) is saved to a temporary one.
			return (
				( ipcApi.getPathForFile( file ) as string ) ||
				( ipcApi.saveUploadedFile( file.name, await file.arrayBuffer() ) as Promise< string > )
			);
		},

		async readLocalMediaFile( path ): Promise< LocalMediaFile > {
			return ( await ipcApi.readLocalMediaFile( path ) ) as LocalMediaFile;
		},

		getVoiceInputStatus: ( model ) =>
			ipcApi.getVoiceInputStatus( model ) as Promise< VoiceInputStatus >,
		prepareVoiceInput: ( model ) => ipcApi.prepareVoiceInput( model ) as Promise< void >,
		transcribeVoiceInput: ( samples, language ) =>
			ipcApi.transcribeVoiceInput(
				new Float32Array( samples ).buffer,
				language
			) as Promise< string >,

		async readBlueprint( source ) {
			return unwrapIpcError< Blueprint | null >(
				ipcApi.readBlueprint( source instanceof File ? getBlueprintFilePath( source ) : source )
			);
		},

		async importSiteFromBackup( siteId, backupPath, options ): Promise< void > {
			await ipcApi.importSite( siteId, backupPath, {
				alwaysStartServer: true,
				suppressTracksEvent: options?.suppressTracksEvent ?? false,
			} );
		},

		async startSite( id ) {
			const started = await unwrapIpcError< SiteListItem | undefined >( ipcApi.startServer( id ) );
			const conflict = toPortConflictError( started );
			if ( conflict ) {
				throw conflict;
			}
			return started;
		},

		async closePortHolder( port, pid ) {
			await unwrapIpcError( ipcApi.closePortHolder( port, pid ) );
		},

		async stopSite( id ) {
			return ipcApi.stopServer( id );
		},

		async updateSite( site, wpVersion, port ) {
			await ipcApi.updateSite( site, wpVersion, port );
		},

		async updateSitesSortOrder( updates ) {
			await ipcApi.updateSitesSortOrder( updates );
		},

		async setSiteFrontendAdminBar( siteId, hidden ) {
			await ipcApi.setSiteFrontendAdminBar( siteId, hidden );
		},

		async setSiteCheckpointsEnabled( siteId, enabled ) {
			await ipcApi.setSiteCheckpointsEnabled( siteId, enabled );
		},

		async getCheckpoints( siteId ) {
			return unwrapIpcError( ipcApi.getCheckpoints( siteId ) ) as Promise< Checkpoint[] >;
		},
		async getServerCheckpoints( ...args ) {
			return unwrapIpcError( ipcApi.getServerCheckpoints( ...args ) );
		},
		async restoreServerCheckpoint( ...args ) {
			await unwrapIpcError( ipcApi.restoreServerCheckpoint( ...args ) );
		},
		async createCheckpoint( siteId, name ) {
			return unwrapIpcError( ipcApi.createCheckpoint( siteId, name ) ) as Promise< Checkpoint >;
		},
		async restoreCheckpoint( siteId, checkpointId ) {
			await unwrapIpcError( ipcApi.restoreCheckpoint( siteId, checkpointId ) );
		},
		async deleteCheckpoint( siteId, checkpointId ) {
			await unwrapIpcError( ipcApi.deleteCheckpoint( siteId, checkpointId ) );
		},
		async deleteAllCheckpoints( siteId ) {
			await unwrapIpcError( ipcApi.deleteAllCheckpoints( siteId ) );
		},
		async getCheckpointStorage( siteId ) {
			return ( await ipcApi.getCheckpointStorage( siteId ) ) as number;
		},

		async getSiteThumbnail( siteId ): Promise< string | null > {
			return ( await ipcApi.getThumbnailData( siteId ) ) as string | null;
		},
		async captureAnnotationRegion( request ) {
			return ipcApi.captureAnnotationRegion( request );
		},
		async captureSitePreview( siteId, { path, guestId } ) {
			return guestId === undefined ? null : ipcApi.captureSitePreview( siteId, guestId, path );
		},
		async getSiteDesign( siteId ) {
			return ipcApi.getSiteDesign( siteId );
		},
		async getSiteAgents( siteId ) {
			return ipcApi.getSiteAgents( siteId );
		},
		async getSiteAbilities( siteId ) {
			return ipcApi.getSiteAbilities( siteId );
		},
		async fixSiteDesignDrift( siteId, fixes ) {
			return ipcApi.fixSiteDesignDrift( siteId, fixes );
		},

		async exportFullSite( siteId, options ): Promise< string | null > {
			const sites = ( await ipcApi.getSiteDetails() ) as SiteDetails[];
			const site = sites.find( ( candidate ) => candidate.id === siteId );
			if ( ! site ) {
				throw new Error( `Site ${ siteId } not found` );
			}
			const fileName = generateBackupFilename( site.name );
			const backupFile = ( await ipcApi.showSaveAsDialog( {
				title: __( 'Save backup file' ),
				defaultPath: `${ fileName }.zip`,
				filters: [
					{
						name: 'Compressed Backup Files',
						extensions: [ 'tar.gz', 'tgz', 'zip' ],
					},
				],
			} ) ) as string;
			if ( ! backupFile ) {
				return null;
			}
			options?.onStarted?.();
			await ipcApi.exportSite( site.id, backupFile, {
				mode: 'full',
				showItemInFolder: true,
				showNotification: true,
			} );
			return backupFile;
		},

		async exportDatabase( siteId, options ): Promise< string | null > {
			const sites = ( await ipcApi.getSiteDetails() ) as SiteDetails[];
			const site = sites.find( ( candidate ) => candidate.id === siteId );
			if ( ! site ) {
				throw new Error( `Site ${ siteId } not found` );
			}
			const fileName = generateBackupFilename( site.name );
			const backupFile = ( await ipcApi.showSaveAsDialog( {
				title: __( 'Save database file' ),
				defaultPath: `${ fileName }.sql`,
				filters: [
					{
						name: 'SQL dump file',
						extensions: [ 'sql' ],
					},
				],
			} ) ) as string;
			if ( ! backupFile ) {
				return null;
			}
			options?.onStarted?.();
			await ipcApi.exportSite( site.id, backupFile, {
				mode: 'db',
				showItemInFolder: true,
				showNotification: true,
			} );
			return backupFile;
		},

		// Preview snapshots
		async getSnapshots(): Promise< Snapshot[] > {
			return ( await ipcApi.fetchSnapshots() ) as Snapshot[];
		},

		async getSnapshotUsage(): Promise< SnapshotUsage | null > {
			const token = ( await ipcApi.getAuthenticationToken() ) as StoredAuthToken | null;
			return token ? fetchSnapshotUsage( token.accessToken ) : null;
		},

		async getStudioAssistantQuota(): Promise< StudioAssistantQuota | null > {
			const token = ( await ipcApi.getAuthenticationToken() ) as StoredAuthToken | null;
			return token ? requestStudioAssistantQuota( token.accessToken ) : null;
		},

		async getStudioAssistantTopUpPricing(
			locale?: string
		): Promise< StudioAssistantTopUpPricing | null > {
			const token = ( await ipcApi.getAuthenticationToken() ) as StoredAuthToken | null;
			return token ? fetchStudioAssistantTopUpPricing( token.accessToken, locale ) : null;
		},

		async getStudioReferral() {
			const token = ( await ipcApi.getAuthenticationToken() ) as StoredAuthToken | null;
			return token ? requestStudioReferral( token.accessToken ) : null;
		},

		async deleteAllSnapshots(): Promise< void > {
			await ipcApi.deleteAllSnapshots();
		},

		async publishPreviewSite(
			siteId,
			existingHostname,
			name,
			liveSite
		): Promise< { url: string } > {
			const siteFolder = await resolveSiteFolder( siteId );
			const result = ( await ipcApi.publishPreviewSite(
				siteId,
				siteFolder,
				existingHostname,
				name,
				liveSite
			) ) as { url: string; cancelled: false } | { cancelled: true };
			if ( result?.cancelled ) {
				throw new SyncCancelledError();
			}
			return { url: result.url };
		},

		async deleteSnapshot( hostname ): Promise< void > {
			await ipcApi.deletePreviewSite( hostname );
		},

		async renameSnapshot( hostname, name ): Promise< void > {
			await ipcApi.renamePreviewSite( hostname, name );
		},

		async getSitePublishStatus( siteId, remoteSiteId, provider ) {
			return ipcApi.getSitePublishStatus( siteId, remoteSiteId, provider );
		},
		async getPreviewStatus( hostname ): Promise< PreviewStatus > {
			return ( await ipcApi.getPreviewStatus( hostname ) ) as PreviewStatus;
		},

		// Remote sites
		async getRemoteSites( provider, localSiteId ) {
			return await ipcApi.getRemoteSites( provider, localSiteId );
		},

		async activateRemoteSite( provider, id, step ) {
			return unwrapIpcError( ipcApi.activateRemoteSite( provider, id, step ) );
		},
		async listSiteConversations( provider, id, agentId ) {
			return ipcApi.listSiteConversations( provider, id, agentId );
		},
		async sendSiteConversationMessage( provider, id, agentId, conversationId, message ) {
			return unwrapIpcError(
				ipcApi.sendSiteConversationMessage( provider, id, agentId, conversationId, message )
			);
		},
		async listConversationAgents( provider, id ) {
			return ipcApi.listConversationAgents( provider, id );
		},
		async getSiteConversation( provider, id, agentId, conversationId ) {
			return ipcApi.getSiteConversation( provider, id, agentId, conversationId );
		},
		async getSiteVisibility( provider, id ) {
			return ipcApi.getSiteVisibility( provider, id );
		},
		async setSiteVisibility( provider, id, value ) {
			return ipcApi.setSiteVisibility( provider, id, value );
		},
		async hasSignedOutConnections( provider, localSiteId ) {
			return await ipcApi.hasSignedOutConnections( provider, localSiteId );
		},
		async listAccountSites( provider ) {
			return await ipcApi.listAccountSites( provider );
		},

		async addRemoteSite( provider, site ): Promise< void > {
			await ipcApi.addRemoteSite( provider, site );
		},
		async removeRemoteSite( provider, remoteSiteId ): Promise< void > {
			await ipcApi.removeRemoteSite( provider, remoteSiteId );
		},
		async connectRemoteSite( provider, localSiteId, site ): Promise< void > {
			await ipcApi.connectRemoteSite( provider, localSiteId, site );
		},

		async notifySiteMentions( batch ) {
			await unwrapIpcError( ipcApi.notifySiteMentions( batch ) );
		},
		onOpenSiteConversation( listener ) {
			return ipcListener.subscribe(
				'open-site-conversation',
				( _event: unknown, payload: { siteId: string; conversationId: string } ) =>
					listener( payload )
			);
		},
		async runSitesAction( provider, action, input ) {
			return unwrapIpcError( ipcApi.runSitesAction( provider, action, input ) );
		},

		async resolveRemoteSite( provider, input ) {
			return unwrapIpcError( ipcApi.resolveRemoteSite( provider, input ) );
		},

		async disconnectRemoteSite( provider, localSiteId, remoteSiteId ): Promise< void > {
			await ipcApi.disconnectRemoteSite( provider, localSiteId, remoteSiteId );
		},

		async getSiteCreationVisibility( provider, input ) {
			return unwrapIpcError( ipcApi.getSiteCreationVisibility( provider, input ) );
		},
		async createRemoteSite( provider, localSiteId, site, connect ) {
			return unwrapIpcError( ipcApi.createRemoteSite( provider, localSiteId, site, connect ) );
		},

		onSyncConnectSite( listener ) {
			return ipcListener.subscribe(
				'sync-connect-site',
				(
					_event: unknown,
					payload: { remoteSiteId: number; studioSiteId: string; autoOpenPush?: boolean }
				) => listener( payload )
			);
		},

		async pushSite( provider, siteId, remoteSiteId, options ): Promise< void > {
			const result = await ipcApi.pushSite( provider, siteId, remoteSiteId, options );
			// The main process reports a cancel instead of rejecting, to keep it out
			// of the logs as an error; turn it back into one for the caller.
			if ( result?.cancelled ) {
				throw new SyncCancelledError();
			}
		},

		async cancelSync( siteId, remoteSiteId ): Promise< void > {
			ipcApi.cancelSyncOperation( siteId, remoteSiteId );
		},

		async pullSite( provider, siteId, remoteSiteId, options ): Promise< void > {
			const result = await ipcApi.pullSite( provider, siteId, remoteSiteId, options );
			if ( result?.cancelled ) {
				throw new SyncCancelledError();
			}
		},

		onSyncActivity( listener ) {
			return ipcListener.subscribe( 'sync-activity', ( _event: unknown, event: SyncEvent ) =>
				listener( event )
			);
		},

		async getRemoteBackupId( provider, remoteSiteId ): Promise< string | null > {
			return ( await ipcApi.getRemoteBackupId( provider, remoteSiteId ) ) as string | null;
		},

		async listRemoteBackupFiles(
			provider,
			remoteSiteId,
			backupId,
			path
		): Promise< Record< string, unknown > > {
			return ( await ipcApi.listRemoteBackupFiles(
				provider,
				remoteSiteId,
				backupId,
				path
			) ) as Record< string, unknown >;
		},

		async listLocalFileTree( siteId, path, depth ): Promise< RawDirectoryEntry[] > {
			return ( await ipcApi.listLocalFileTree( siteId, path, depth ) ) as RawDirectoryEntry[];
		},

		async getDirectorySize( siteId, path ): Promise< number > {
			return ( await ipcApi.getDirectorySize( siteId, path ) ) as number;
		},

		async getFileSize( siteId, path ): Promise< number > {
			return ( await ipcApi.getFileSize( siteId, path ) ) as number;
		},

		async getIsMultisite( siteId ): Promise< boolean | undefined > {
			return ( await ipcApi.getIsMultisite( siteId ) ) as boolean | undefined;
		},

		getPublishCheckoutUrl( site ): string {
			return buildPublishCheckoutUrl( site );
		},

		// AI sessions
		async getSessions(): Promise< AiSessionSummary[] > {
			return ( await ipcApi.listAiSessions() ) as AiSessionSummary[];
		},

		async searchMessages( query, sessionIds, signal ) {
			signal?.throwIfAborted();
			const requestId = crypto.randomUUID();
			const cancel = () => void ipcApi.cancelAiSessionMessageSearch( requestId ).catch( () => {} );
			signal?.addEventListener( 'abort', cancel, { once: true } );
			try {
				return await ipcApi.searchAiSessionMessages( query, sessionIds, requestId );
			} finally {
				signal?.removeEventListener( 'abort', cancel );
			}
		},
		async getSession( sessionId ): Promise< LoadedAiSession > {
			return ( await ipcApi.loadAiSession( sessionId ) ) as LoadedAiSession;
		},

		async updateSessionMetadata( sessionId, patch ): Promise< AiSessionSummary > {
			return ( await ipcApi.updateAiSessionMetadata( sessionId, patch ) ) as AiSessionSummary;
		},

		async createSession(
			siteId,
			remoteSite,
			channelId,
			isChannelMain
		): Promise< AiSessionSummary > {
			return ( await unwrapIpcError(
				ipcApi.createAiSession( siteId, remoteSite, channelId, isChannelMain )
			) ) as AiSessionSummary;
		},

		getChatQueues: () => ipcApi.listAiSessionQueues(),
		saveChatQueue: ( sessionId, queue ) => ipcApi.saveAiSessionQueue( sessionId, queue ),

		async undoGalleryEdit( sessionId, id ) {
			return unwrapIpcError( ipcApi.undoGalleryEdit( sessionId, id ) );
		},
		async branchSession( sessionId, entryId ) {
			return await ipcApi.branchAiSession( sessionId, entryId );
		},

		async continueSession(
			sessionId,
			prompt,
			options
		): Promise< { runId: string; sessionId?: string } > {
			return ( await ipcApi.continueAiSession( sessionId, prompt, options ) ) as {
				runId: string;
				sessionId?: string;
			};
		},

		async getActiveAgentRuns(): Promise< ActiveAgentRun[] > {
			return ( await ipcApi.listActiveAiAgentRuns() ) as ActiveAgentRun[];
		},

		async setSessionModel( sessionId, model ) {
			await ipcApi.setAiSessionModel( sessionId, model );
		},

		async setSessionSiteAgent( sessionId, selection ) {
			await ipcApi.setAiSessionSiteAgent( sessionId, selection );
		},
		async setSessionSiteAgentModel( sessionId, model ) {
			await ipcApi.setAiSessionSiteAgentModel( sessionId, model );
		},

		async setSessionProvider( sessionId, provider, model, thinking ) {
			await ipcApi.setAiSessionProvider( sessionId, provider, model, thinking );
		},

		async setSessionThinking( sessionId, model, thinking ) {
			await ipcApi.setAiSessionThinking( sessionId, model, thinking );
		},

		async steerAgentRun( runId, id, payload ) {
			return ( await ipcApi.steerAiAgentRun( runId, id, payload ) ) as boolean;
		},
		async interruptAgentRun( runId ) {
			await ipcApi.interruptAiAgentRun( runId );
		},

		async answerAgentQuestion( ...args ) {
			await ipcApi.answerAiAgentQuestion( ...args );
		},
		async answerAgentUiRequest( ...args ) {
			await ipcApi.answerAiAgentUiRequest( ...args );
		},

		onAgentEvent( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'ai-agent-event', ( _event: unknown, payload: AgentRunEvent ) =>
				listener( payload )
			);
		},

		terminals: {
			open: ( siteId, size ) => ipcApi.openTerminal( siteId, size ),
			snapshot: ( id ) => ipcApi.getTerminalSnapshot( id ),
			write: ( id, data ) => ipcApi.writeTerminal( id, data ),
			resize: ( id, cols, rows ) => ipcApi.resizeTerminal( id, cols, rows ),
			close: ( id ) => ipcApi.closeTerminal( id ),
			look: () => ipcApi.getTerminalLook(),
			onEvent( listener ) {
				return ipcListener.subscribe(
					'terminal-event',
					( _event: unknown, payload: TerminalEvent ) => listener( payload )
				);
			},
		},

		// User preferences — the underlying main-process handlers are split
		// per field; we fan out in parallel here so the UI can work with a
		// single query/mutation pair.
		async getUserPreferences(): Promise< UserPreferences > {
			const [ preferences, studioCliInstalled, studioCliExternallyManaged ] = await Promise.all( [
				ipcApi.getUserPreferences(),
				ipcApi.isStudioCliInstalled(),
				ipcApi.isStudioCliExternallyManaged(),
			] );
			return {
				...( preferences as Omit<
					UserPreferences,
					'studioCliInstalled' | 'studioCliExternallyManaged'
				> ),
				studioCliInstalled: studioCliInstalled as boolean,
				studioCliExternallyManaged: studioCliExternallyManaged as boolean,
			};
		},

		async setUserPreferences( { studioCliInstalled, ...partial }, source ): Promise< void > {
			const writes: Array< Promise< unknown > > = [];
			if ( Object.keys( partial ).length > 0 ) {
				writes.push(
					ipcApi.setUserPreferences( {
						...Object.fromEntries(
							Object.entries( partial ).map( ( [ key, value ] ) => [ key, value ?? null ] )
						),
						surface: source?.surface,
					} )
				);
			}
			if ( typeof studioCliInstalled === 'boolean' ) {
				writes.push( studioCliInstalled ? ipcApi.installStudioCli() : ipcApi.uninstallStudioCli() );
			}
			await Promise.all( writes );
		},

		async isCertificateTrusted(): Promise< boolean > {
			return ( await ipcApi.isCATrusted() ) as boolean;
		},
		async trustCertificate() {
			// Main reports a failure in its own error dialog.
			await ipcApi.trustCertificate();
		},
		async selectDefaultSiteDirectory( defaultPath ): Promise< string | null > {
			const response = ( await ipcApi.showOpenFolderDialog(
				__( 'Select default site directory' ),
				defaultPath
			) ) as { path?: string } | null;
			return response?.path ?? null;
		},

		async getAgentInstructions(): Promise< string > {
			return ( await ipcApi.getGlobalAgentInstructions() ) as string;
		},
		async getAgentInstructionsEnabled() {
			return ( await ipcApi.getGlobalInstructionsEnabled() ) as boolean;
		},
		async setAgentInstructionsEnabled( enabled ) {
			await ipcApi.setGlobalInstructionsEnabled( enabled );
		},
		async saveAgentInstructions(
			content: string,
			options: { editSession?: { previousContent: string } } = {}
		): Promise< void > {
			await ipcApi.saveGlobalAgentInstructions( content, options );
		},

		async getAboutYou() {
			return ( await ipcApi.getAboutYou() ) as string | null;
		},
		async saveAboutYou( content ) {
			await ipcApi.saveAboutYou( content );
		},

		async getAiSettings(): Promise< AiSettings > {
			return ( await ipcApi.getAiSettings() ) as AiSettings;
		},
		async connectProvider( provider, method, input ): Promise< AiSettings > {
			return unwrapIpcError( ipcApi.connectAiProvider( provider, method, input ) );
		},
		async disconnectProvider( provider ): Promise< AiSettings > {
			return unwrapIpcError( ipcApi.disconnectAiProvider( provider ) );
		},
		async cancelProviderConnect( provider, attemptId ) {
			return unwrapIpcError( ipcApi.cancelProviderConnect( provider, attemptId ) );
		},
		async startProviderConnect( provider, method ) {
			return unwrapIpcError( ipcApi.startProviderConnect( provider, method ) );
		},
		async listProviderModels( provider ) {
			return unwrapIpcError( ipcApi.listAiProviderModels( provider ) );
		},
		async selectProviderModels( provider, models ): Promise< AiSettings > {
			return unwrapIpcError( ipcApi.selectAiProviderModels( provider, models ) );
		},
		async setAiProvider( provider ): Promise< AiSettings > {
			return unwrapIpcError( ipcApi.setAiProvider( provider ) );
		},
		async setImageProvider( provider ): Promise< AiSettings > {
			return unwrapIpcError( ipcApi.setImageProvider( provider ) );
		},

		async getInstalledApps(): Promise< InstalledApps > {
			return ( await ipcApi.getInstalledAppsAndTerminals() ) as InstalledApps;
		},

		async getAgentApps(): Promise< AgentApp[] > {
			return ( await ipcApi.getAgentApps() ) as AgentApp[];
		},
		async connectAgentApp( id ): Promise< void > {
			await unwrapIpcError( ipcApi.connectAgentApp( id ) );
		},

		async getAppGlobals(): Promise< AppGlobals > {
			return ( await ipcApi.getAppGlobals() ) as AppGlobals;
		},

		async openSiteFolder( siteId ): Promise< void > {
			const sitePath = await resolveSiteFolder( siteId );
			ipcApi.openLocalPath( sitePath );
		},

		async openSiteEmailFolder( siteId ): Promise< void > {
			await ipcApi.openSiteEmailFolder( siteId );
		},
		async getSiteEmails( siteId ) {
			return ipcApi.getSiteEmails( siteId );
		},
		async getSiteEmail( siteId, emailId ) {
			return ipcApi.getSiteEmail( siteId, emailId );
		},

		async openSiteInEditor( siteId ): Promise< void > {
			const sitePath = await resolveSiteFolder( siteId );
			const editor = await resolveEditor();
			// Emit here rather than in Main's `openAppAtPath`, which is shared with single-file opens.
			void ipcApi.recordAnalyticsEvent( TRACKS_EVENTS.SITE_OPEN_IN_EDITOR, { editor } );
			await ipcApi.openAppAtPath( editor, sitePath );
		},

		async openSiteAgentFile( siteId, kind, id, target ): Promise< void > {
			for ( const relative of getSiteAgentFilePaths( kind, id ) ) {
				const filePath = await ipcApi.getAbsolutePathFromSite( siteId, relative );
				if ( ! filePath ) {
					continue;
				}
				const folder = await ipcApi.getAbsolutePathFromSite(
					siteId,
					getSiteAgentFileFolder( kind, relative )
				);
				if ( target === 'editor' ) {
					return ipcApi.openAppAtPath( await resolveEditor(), filePath );
				}
				return target === 'terminal'
					? ipcApi.openTerminalAtPath( folder )
					: ipcApi.openLocalPath( folder );
			}
			throw new Error( 'File not found.' );
		},

		async openSiteInTerminal( siteId ): Promise< void > {
			const sitePath = await resolveSiteFolder( siteId );
			await ipcApi.openTerminalAtPath( sitePath );
		},

		async siteDebugLogExists( siteId ): Promise< boolean > {
			return Boolean( await ipcApi.getAbsolutePathFromSite( siteId, DEBUG_LOG_RELATIVE_PATH ) );
		},

		async openSiteDebugLog( siteId ): Promise< void > {
			const logPath = await ipcApi.getAbsolutePathFromSite( siteId, DEBUG_LOG_RELATIVE_PATH );
			if ( ! logPath ) {
				throw new Error( 'Debug log not found.' );
			}
			ipcApi.openLocalPath( logPath );
		},

		connectLiveSite: ( remoteSite ) => ipcApi.connectLiveSite( remoteSite ),
		siteFileUrl: ( provider, site, url ) =>
			`${ SITE_FILE_SCHEME }://file/?${ new URLSearchParams( { provider, site, url } ) }`,
		openLivePreview: ( siteId ) => ipcApi.openLivePreview( siteId ),
		signInLivePreview: ( siteId ) => ipcApi.signInLivePreview( siteId ),
		prefetchBlueprintPackages( blueprint ) {
			ipcApi.prefetchBlueprintPackages( blueprint );
		},

		async openStudioLogs(): Promise< void > {
			ipcApi.openStudioLogs();
		},

		// Analytics. `channel` and `ui_version` are attached by the desktop Tracks wrapper's
		// `commonProps()` in Main, so callers pass only event-specific props here.
		async trackEvent( eventName, props = {}, siteId ): Promise< void > {
			await ipcApi.recordAnalyticsEvent( eventName, { ...props }, siteId ).catch( () => undefined );
		},

		// External links
		async openExternalUrl( url, liveSite ): Promise< void > {
			ipcApi.openURL( url, liveSite );
		},

		async sendFeedback( feedback ) {
			return ( await unwrapIpcError( ipcApi.sendFeedback( feedback ) ) ) as {
				feedbackId: number;
			};
		},

		async getWapuuScore(): Promise< number | undefined > {
			return ( await ipcApi.getWapuuScore() ) as number | undefined;
		},
		async saveWapuuScore( score: number ): Promise< void > {
			await ipcApi.saveWapuuScore( score );
		},

		readyForDeeplinks() {
			ipcApi.readyForDeeplinks();
		},

		async popupAppMenu( position: { x: number; y: number } ): Promise< void > {
			ipcApi.popupAppMenu( position );
		},

		// Windows/Linux have no native menu bar, so the UI provides the entry
		// point; macOS keeps the native application menu.
		showsAppMenuButton: ! isMacOS,

		async copyText( text: string ): Promise< void > {
			await ipcApi.copyText( text );
		},

		async showTextContextMenu( context ) {
			return ipcApi.showTextContextMenu( context );
		},

		async confirmDeleteAllPreviewSites(): Promise< boolean > {
			const CANCEL_BUTTON_INDEX = 0;
			const DELETE_BUTTON_INDEX = 1;
			const { response } = ( await ipcApi.showMessageBox( {
				type: 'warning',
				message: __( 'Delete all preview sites' ),
				detail: __(
					'All preview sites that exist for your WordPress.com account, along with all posts, pages, comments, and media, will be lost.'
				),
				buttons: [ __( 'Cancel' ), __( 'Delete all' ) ],
				cancelId: CANCEL_BUTTON_INDEX,
			} ) ) as { response: number };
			return response === DELETE_BUTTON_INDEX;
		},

		async openSiteUrl( siteId, relativeUrl = '', options ): Promise< void > {
			await ipcApi.openSiteURL( siteId, relativeUrl, options );
		},

		async getGlobalSkills() {
			return ( await ipcApi.getGlobalSkills() ) as GlobalSkill[];
		},
		async setGlobalSkillEnabled( source, id, enabled ) {
			await unwrapIpcError( ipcApi.setGlobalSkillEnabled( source, id, enabled ) );
		},
		async removeGlobalSkill( id ) {
			await unwrapIpcError( ipcApi.removeGlobalSkill( id ) );
		},
		async openGlobalSkill( source, id ) {
			await unwrapIpcError( ipcApi.openGlobalSkill( source, id ) );
		},
		async createSkill( siteId, draft ) {
			return unwrapIpcError( ipcApi.createSkill( siteId, draft ) );
		},
		async getSkill( siteId, id ) {
			return unwrapIpcError( ipcApi.getSkill( siteId, id ) );
		},
		async updateSkill( siteId, id, draft ) {
			return unwrapIpcError( ipcApi.updateSkill( siteId, id, draft ) );
		},
		getOrganizationChannels: () => ipcApi.getOrganizationChannels(),
		changeOrganizationChannel: ( change ) =>
			unwrapIpcError( ipcApi.changeOrganizationChannel( change ) ),
		getOrganizationBots: () => ipcApi.getOrganizationBots(),
		getOrganizationChatMembers: ( input ) =>
			unwrapIpcError( ipcApi.getOrganizationChatMembers( input ) ),
		saveOrganizationBot: ( draft ) => unwrapIpcError( ipcApi.saveOrganizationBot( draft ) ),
		deleteOrganizationBot: ( id ) => unwrapIpcError( ipcApi.deleteOrganizationBot( id ) ),
		requestKnowledge: ( request ) => unwrapIpcError( ipcApi.requestKnowledge( request ) ),
		getOrganizationAutomations: () => ipcApi.getOrganizationAutomations(),
		changeOrganizationAutomation: ( change ) =>
			unwrapIpcError( ipcApi.changeOrganizationAutomation( change ) ),
		moveOrganizationBot: ( id, site ) => unwrapIpcError( ipcApi.moveOrganizationBot( id, site ) ),
		async getSiteAgentFiles( siteId, kind ) {
			return ( await ipcApi.getSiteAgentFiles( siteId, kind ) ) as SiteAgentFile[];
		},
		async setSiteAgentFileEnabled( siteId, kind, id, enabled ) {
			await ipcApi.setSiteAgentFileEnabled( siteId, kind, id, enabled );
		},
		async removeSiteAgentFile( siteId, kind, id ) {
			await ipcApi.removeSiteAgentFile( siteId, kind, id );
		},

		// Window state
		// macOS overlays the traffic lights on the content (so we reserve
		// space for them); Windows and Linux don't.
		reservesTrafficLightSpace: isMacOS,
		setTrafficLightState: isMacOS ? ipcApi.setTrafficLightState : undefined,

		async setWindowControlsSurface( surface ) {
			await ipcApi.setWindowControlsSurface( surface );
		},

		async isFullscreen(): Promise< boolean > {
			return ipcApi.isFullscreen();
		},

		onFullscreenChange( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe(
				'window-fullscreen-change',
				( _event: unknown, fullscreen: boolean ) => listener( fullscreen )
			);
		},

		onSiteEvent( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'site-event', ( _event: unknown, siteEvent: SiteEvent ) =>
				listener( siteEvent )
			);
		},

		onSnapshotEvent( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe(
				'snapshot-event',
				( _event: unknown, snapshotEvent: SnapshotEvent ) => listener( snapshotEvent )
			);
		},

		onSetWorkspaceLayout( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe(
				'set-workspace-layout',
				( _event: unknown, layout: WorkspaceLayout ) => listener( layout )
			);
		},
		onTogglePanel( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'toggle-panel', () => listener() );
		},

		onToggleSidebar( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'toggle-sidebar', () => listener() );
		},

		onOpenFolder( listener ) {
			return ipcListener.subscribe( 'open-folder', () => listener() );
		},

		onNewChat( listener ) {
			return ipcListener.subscribe( 'new-chat', () => listener() );
		},

		onAddSite( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'add-site', ( _event: unknown, payload?: AddSitePayload ) =>
				listener( payload )
			);
		},

		onAddSiteWithBlueprint( listener ) {
			return ipcListener.subscribe(
				'add-site-with-blueprint',
				( _event: unknown, payload: { blueprint: Blueprint; source?: string } ) =>
					listener( payload )
			);
		},

		onOpenSite( listener ) {
			return ipcListener.subscribe( 'open-site', ( _event: unknown, payload: { siteId: string } ) =>
				listener( payload )
			);
		},

		onPullSite( listener ) {
			return ipcListener.subscribe(
				'pull-site',
				( _event: unknown, payload: { remoteSiteId: number } ) => listener( payload )
			);
		},

		onOpenSettings( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe(
				'user-settings',
				( _event: unknown, target?: { settingId?: string } ) =>
					listener( { settingId: target?.settingId } )
			);
		},

		onAiCreditsPurchased( listener ) {
			return ipcListener.subscribe( 'ai-credits-purchased', () => listener() );
		},

		async getTourProgress() {
			return readTourProgress( await ipcApi.getOnboardingHints() );
		},

		async updateTourProgress( patch ) {
			await ipcApi.saveOnboardingHints( tourProgressPatch( patch ) );
		},

		onShowWhatsNew( listener ) {
			return ipcListener.subscribe( 'show-whats-new', () => listener() );
		},

		onReplayTour( listener ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const ipcListener = ( window as any ).ipcListener;
			return ipcListener.subscribe( 'replay-tour', () => listener() );
		},

		async getAppUpdateStatus() {
			return ipcApi.getAppUpdateStatus();
		},

		async installAppUpdate(): Promise< void > {
			await ipcApi.installAppUpdate();
		},

		async checkForAppUpdates(): Promise< void > {
			await ipcApi.checkForAppUpdates();
		},

		onAppUpdateStatusChanged( listener ) {
			return ipcListener.subscribe( 'app-update-status', ( _event: unknown, status: unknown ) =>
				listener( status as AppUpdateStatus )
			);
		},

		onAppUpdateNotAvailable( listener ) {
			return ipcListener.subscribe(
				'app-update-not-available',
				( _event: unknown, info: unknown ) => listener( info as { currentVersion: string } )
			);
		},
	};
}

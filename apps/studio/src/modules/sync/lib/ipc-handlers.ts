import { APP_CLIENT } from '@studio/agent/core/clients';
import { IpcMainInvokeEvent } from 'electron';
import * as Sentry from '@sentry/electron/main';
import {
	editRemoteSite as editConnection,
	forgetRemoteSite,
	getRemoteSites as readRemoteSites,
	hasSignedOutConnections as readSignedOutConnections,
	connectPublishingSite,
	removeRemoteSite as forgetSavedRemoteSite,
	saveRemoteSite,
	type RemoteSiteConnection,
} from '@studio/common/lib/remote-sites';
import { isReprintPullEnabled } from '@studio/common/lib/sync/reprint-pull';
import {
	connectLiveSite as openLiveConnection,
	signInLivePreview as signInPreview,
} from '@studio/common/sites/live-connection';
import { getSitePublishStatus as getPublishStatus } from '@studio/common/sites/publish-status';
import {
	activateRemoteSite as activateProviderSite,
	getSiteCreationVisibility as readCreationVisibility,
	getSiteConversation as readSiteConversation,
	getSiteVisibility as readVisibility,
	listConversationAgents as readConversationAgents,
	listSiteConversations as readSiteConversations,
	sendSiteConversationMessage as sendMessageToSite,
	setSiteVisibility as writeVisibility,
	createRemoteSite as createRemoteSiteOnProvider,
	getRemoteBackupId as readRemoteBackupId,
	listAccountSites as listProviderAccountSites,
	listRemoteBackupFiles as readRemoteBackupFiles,
	resolveRemoteSite as resolveRemoteSiteOnProvider,
	runSitesAction as runProviderSitesAction,
	testRemoteSite as testConnection,
} from '@studio/common/sites/remote-sites';
import { sshAgentHost } from '@studio/common/lib/ssh-agent-host';
import { readSitePath } from '@studio/common/sites/site-path';
import { createSyncRunner, type SyncResult } from '@studio/common/sites/sync';
import { PullSyncOptions, PushSyncOptions } from '@studio/common/types/sync';
import {
	normalizeProviderId,
	SITES_PROVIDER_IDS,
	type NewSite,
	type ProviderSites,
	type SiteConversationMessage,
	type SitesProviderId,
	SiteVisibility,
} from '@studio/providers';
import { getProviderServices, setSshAgentHost } from '@studio/providers/services';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

export const syncRunner = createSyncRunner( executeCliCommand );
setSshAgentHost( sshAgentHost );

function parseProvider( requested: string ): SitesProviderId {
	const provider = normalizeProviderId( requested, SITES_PROVIDER_IDS );
	if ( ! provider ) {
		throw new Error( `Unknown provider with sites: ${ requested }` );
	}
	return provider;
}

async function requireSitePath( siteId: string ): Promise< string > {
	const sitePath = await readSitePath( siteId );
	if ( ! sitePath ) {
		throw new Error( 'Site not found.' );
	}
	return sitePath;
}

export async function getRemoteSites(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId?: string
): Promise< RemoteSiteConnection< SitesProviderId >[] > {
	return readRemoteSites( parseProvider( provider ), localSiteId );
}

export async function hasSignedOutConnections(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string
): Promise< boolean > {
	return readSignedOutConnections( parseProvider( provider ), localSiteId );
}

export async function listAccountSites(
	_event: IpcMainInvokeEvent,
	provider: string
): Promise< ProviderSites[ SitesProviderId ][] > {
	return listProviderAccountSites( getProviderServices( parseProvider( provider ) ) );
}

export async function activateRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number,
	step: unknown
) {
	return activateProviderSite( getProviderServices( parseProvider( provider ) ), id, step );
}

export async function connectRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string,
	site: ProviderSites[ SitesProviderId ]
): Promise< void > {
	await connectPublishingSite( parseProvider( provider ), localSiteId, site );
}

export async function editRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string,
	remoteSiteId: string | number,
	site: ProviderSites[ SitesProviderId ]
): Promise< void > {
	await editConnection( parseProvider( provider ), localSiteId, remoteSiteId, site );
}

export async function testRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string,
	remoteSiteId: string | number
): Promise< void > {
	await testConnection(
		getProviderServices( parseProvider( provider ) ),
		localSiteId,
		remoteSiteId
	);
}

export async function addRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	site: ProviderSites[ SitesProviderId ]
): Promise< void > {
	await saveRemoteSite( parseProvider( provider ), site );
}

export async function removeRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	remoteSiteId: string | number
): Promise< void > {
	await forgetSavedRemoteSite( parseProvider( provider ), remoteSiteId );
}

export async function resolveRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	input: Record< string, string >
): Promise< ProviderSites[ SitesProviderId ] > {
	return resolveRemoteSiteOnProvider( getProviderServices( parseProvider( provider ) ), { input } );
}

export async function runSitesAction(
	_event: IpcMainInvokeEvent,
	provider: string,
	action: string,
	input: Record< string, string > = {}
) {
	return runProviderSitesAction( getProviderServices( parseProvider( provider ) ), action, input );
}

export async function disconnectRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string,
	remoteSiteId: string | number
): Promise< void > {
	await forgetRemoteSite( parseProvider( provider ), localSiteId, remoteSiteId );
}

export function getSiteCreationVisibility(
	_event: IpcMainInvokeEvent,
	provider: string,
	input?: NewSite[ 'input' ]
) {
	return readCreationVisibility( getProviderServices( parseProvider( provider ) ), input );
}

export async function createRemoteSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	localSiteId: string,
	site: NewSite,
	connect = true
): Promise< ProviderSites[ SitesProviderId ] > {
	return createRemoteSiteOnProvider(
		getProviderServices( parseProvider( provider ) ),
		localSiteId,
		site,
		connect
	);
}

/**
 * The app starts pushes and pulls with `STUDIO_HOST_REPORTS_CLI_ERRORS`, so the CLI leaves their
 * failures to the app to report. Errors the CLI marks as expected, like being offline, are dropped
 * by `beforeSend`; a cancel resolves and is never reported.
 */
async function reportingSyncFailure(
	direction: 'push' | 'pull',
	provider: SitesProviderId,
	sync: () => Promise< SyncResult >
): Promise< SyncResult > {
	try {
		return await sync();
	} catch ( error ) {
		Sentry.captureException( error, {
			tags: {
				provider: 'cli',
				sync_direction: direction,
				sync_provider: provider,
				// Only WordPress.com pulls choose between Reprint and a Jetpack Backup.
				...( direction === 'pull' && provider === 'wpcom'
					? { pull_engine: isReprintPullEnabled() ? 'reprint' : 'backup' }
					: {} ),
			},
		} );
		throw error;
	}
}

// A cancel resolves rather than rejects, so it isn't logged as a handler error in
// the very log we point users at when a sync fails.
export async function pushSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	siteId: string,
	remoteSiteId: string | number,
	options?: PushSyncOptions
): Promise< SyncResult > {
	const providerId = parseProvider( provider );
	const sitePath = await requireSitePath( siteId );
	return reportingSyncFailure( 'push', providerId, () =>
		syncRunner.push( siteId, sitePath, { provider: providerId, id: remoteSiteId }, options )
	);
}

export async function pullSite(
	_event: IpcMainInvokeEvent,
	provider: string,
	siteId: string,
	remoteSiteId: string | number,
	options?: PullSyncOptions
): Promise< SyncResult > {
	const providerId = parseProvider( provider );
	const sitePath = await requireSitePath( siteId );
	return reportingSyncFailure( 'pull', providerId, () =>
		syncRunner.pull( siteId, sitePath, { provider: providerId, id: remoteSiteId }, options )
	);
}

export function cancelSyncOperation(
	_event: IpcMainInvokeEvent,
	siteId: string,
	remoteSiteId: string | number
) {
	syncRunner.cancel( siteId, remoteSiteId );
}

/**
 * The remote site's latest backup, which a selective pull browses. Rejects when the site has no
 * backup yet (or the lookup fails): the dialog relies on the error state to disable per-item
 * selection and force a full sync.
 */
export async function getRemoteBackupId(
	_event: IpcMainInvokeEvent,
	provider: string,
	remoteSiteId: string | number
): Promise< string | null > {
	return readRemoteBackupId( getProviderServices( parseProvider( provider ) ), remoteSiteId );
}

/**
 * Raw contents of a remote backup directory, keyed by entry name. The renderer maps entries to
 * tree nodes; returning the raw items preserves `has_children`/`type` used for plugin/theme
 * classification.
 */
export async function listRemoteBackupFiles(
	_event: IpcMainInvokeEvent,
	provider: string,
	remoteSiteId: string | number,
	backupId: string,
	path: string
): Promise< Record< string, unknown > > {
	return readRemoteBackupFiles(
		getProviderServices( parseProvider( provider ) ),
		remoteSiteId,
		backupId,
		path
	);
}

export function getSitePublishStatus(
	_event: IpcMainInvokeEvent,
	siteId: string,
	remoteSiteId: string | number,
	provider: SitesProviderId = 'wpcom'
) {
	return getPublishStatus( executeCliCommand, siteId, remoteSiteId, provider );
}

// Opens a live site's connection before a chat's next turn, which then starts without signing in.
export function connectLiveSite( _event: IpcMainInvokeEvent, remoteSite: string ) {
	return openLiveConnection( executeCliCommand, remoteSite );
}

// Signs the preview in to a live site. The webview shows the site itself, so no app origin frames it.
export function signInLivePreview( _event: IpcMainInvokeEvent, remoteSite: string ) {
	return signInPreview( executeCliCommand, remoteSite );
}

export function getSiteVisibility(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number
) {
	return readVisibility( getProviderServices( parseProvider( provider ) ), id );
}
export function setSiteVisibility(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number,
	value: SiteVisibility
) {
	return writeVisibility( getProviderServices( parseProvider( provider ) ), id, value );
}

export function listSiteConversations(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number,
	agentId: string
) {
	return readSiteConversations( getProviderServices( parseProvider( provider ) ), id, agentId );
}

export function sendSiteConversationMessage(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number,
	agentId: string,
	conversationId: string,
	message: SiteConversationMessage
) {
	return sendMessageToSite(
		getProviderServices( parseProvider( provider ) ),
		id,
		agentId,
		conversationId,
		message,
		APP_CLIENT
	);
}

export function listConversationAgents(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number
) {
	return readConversationAgents( getProviderServices( parseProvider( provider ) ), id );
}

export function getSiteConversation(
	_event: IpcMainInvokeEvent,
	provider: string,
	id: string | number,
	agentId: string,
	conversationId: string
) {
	return readSiteConversation(
		getProviderServices( parseProvider( provider ) ),
		id,
		agentId,
		conversationId
	);
}

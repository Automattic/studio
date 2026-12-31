import { getProvider, getProviderSites } from '@studio/providers';
import { readConfig, updateConfig } from './config/store';
import { providerAccountFrom } from './provider-config';
import { destinationConnection, recordDatabaseSync, recordTransfer } from './site-connections';
import type { Config, ConfigSite, SiteConnection } from './config/schema';
import type { ProviderSites, SitesProviderId } from '@studio/providers';

/**
 * The remote sites each local site syncs with, per provider, kept on the local site's record.
 * Connections are Studio's data, not the provider's. A connection to a provider whose account has
 * an `owner` belongs to the account that made it, so only that account's are listed.
 */

// `inSidebar` says whether the user keeps an account's site in live mode. A provider without an
// account, such as SSH, lists only the sites the user keeps and leaves it out.
export type AccountSite< Id extends SitesProviderId = SitesProviderId > = ProviderSites[ Id ] & {
	inSidebar?: boolean;
	// A site that isn't launched yet, which its provider keeps until `expiresAt`: where the owner
	// launches it, and its address with the code that shows it to a visitor.
	preview?: { expiresAt?: number; expired: boolean; launchUrl?: string; shareUrl?: string };
};

interface SyncTimes {
	localSiteId: string;
	lastPushTimestamp: string | null;
	lastPullTimestamp: string | null;
	lastDatabaseSyncTimestamp?: string | null;
	databaseRestored?: boolean;
	localVersionId?: string | null;
}

export type RemoteSiteConnection< Id extends SitesProviderId > = ProviderSites[ Id ] & SyncTimes;

// The account a provider's connections belong to; null when it needs one and none is connected.
function getAccount( config: Config, provider: SitesProviderId ): string | undefined | null {
	const owner = getProvider( provider )?.account?.owner as
		| ( ( providerConfig: unknown ) => string | undefined )
		| undefined;
	if ( ! owner ) {
		return undefined;
	}
	const providerConfig = providerAccountFrom( config, provider );
	return ( providerConfig && owner( providerConfig ) ) || null;
}

function matchesAccount(
	connection: Pick< SiteConnection, 'provider' | 'account' >,
	provider: SitesProviderId,
	account: string | undefined
): boolean {
	return connection.provider === provider && connection.account === account;
}

function remoteSiteDetails( site: object ): Record< string, unknown > {
	return Object.fromEntries(
		Object.entries( site ).filter(
			( [ key, value ] ) => key !== 'inSidebar' && key !== 'preview' && value !== undefined
		)
	);
}

// The local site's connections, or every local site's when `localSiteId` is undefined.
export async function getRemoteSites< Id extends SitesProviderId >(
	provider: Id,
	localSiteId?: string
): Promise< RemoteSiteConnection< Id >[] > {
	const config = await readConfig();
	const account = getAccount( config, provider );
	if ( account === null ) {
		return [];
	}
	return config.sites
		.filter( ( site ) => localSiteId === undefined || site.id === localSiteId )
		.flatMap( ( site ) =>
			( site.connections ?? [] )
				.filter(
					( connection ) => ! connection.preview && matchesAccount( connection, provider, account )
				)
				.map(
					( {
						site: remote,
						lastPushTimestamp,
						lastPullTimestamp,
						lastDatabaseSyncTimestamp,
						databaseRestored,
						localVersionId,
					} ) =>
						( {
							...remote,
							...( localVersionId === undefined ? {} : { localVersionId } ),
							localSiteId: site.id,
							lastPushTimestamp,
							lastPullTimestamp,
							...( lastDatabaseSyncTimestamp === undefined ? {} : { lastDatabaseSyncTimestamp } ),
							...( databaseRestored ? { databaseRestored } : {} ),
						} ) as RemoteSiteConnection< Id >
				)
		);
}

// Whether the local site has connections that only an account the user is signed out of lists.
export async function hasSignedOutConnections(
	provider: SitesProviderId,
	localSiteId: string
): Promise< boolean > {
	const config = await readConfig();
	if ( getAccount( config, provider ) !== null ) {
		return false;
	}
	return !! config.sites
		.find( ( site ) => site.id === localSiteId )
		?.connections?.some(
			( connection ) => connection.provider === provider && ! connection.preview
		);
}

async function updateConnections(
	provider: SitesProviderId,
	localSiteId: string,
	update: ( site: ConfigSite, account: string | undefined ) => void
): Promise< void > {
	await updateConfig( ( config ) => {
		const account = getAccount( config, provider );
		const site = config.sites.find( ( candidate ) => candidate.id === localSiteId );
		if ( site && account !== null ) {
			update( site, account );
			if ( ! site.connections?.length ) {
				delete site.connections;
			}
		}
	} );
}

// A bought preview becomes a hosted connection in place, keeping every recorded transfer.
export function setRemoteSiteDetails< Id extends SitesProviderId >(
	connection: SiteConnection,
	provider: Id,
	site: ProviderSites[ Id ]
) {
	const {
		localSiteId: _local,
		localVersionId: _version,
		lastPushTimestamp,
		lastPullTimestamp,
		lastDatabaseSyncTimestamp: _lastDatabaseSync,
		databaseRestored: _databaseRestored,
		...remote
	} = remoteSiteDetails( site );
	if ( provider === 'wpcom' ) remote.syncSupport = 'already-connected';
	delete connection.preview;
	Object.assign( connection.site, remote );
	if ( typeof lastPushTimestamp === 'string' ) connection.lastPushTimestamp = lastPushTimestamp;
	if ( typeof lastPullTimestamp === 'string' ) connection.lastPullTimestamp = lastPullTimestamp;
}

// Records a sync that just finished, and when it made the databases match, if it included them,
// which the live-changes check compares with. A provider that receives a static copy has no database.
function recordSync(
	connection: SiteConnection,
	provider: SitesProviderId,
	direction: 'push' | 'pull',
	localVersionId: string | null | undefined,
	databaseSyncedAt: number | undefined
) {
	const at = Date.now();
	if ( getProviderSites( provider ).content !== 'static' ) {
		recordDatabaseSync( connection, databaseSyncedAt );
	}
	recordTransfer( connection, direction, localVersionId, at );
}

export async function rememberRemoteSite< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	site: ProviderSites[ Id ],
	{
		synced,
		localVersionId,
		databaseSyncedAt,
	}: {
		synced?: 'push' | 'pull';
		localVersionId?: string | null;
		databaseSyncedAt?: number;
	} = {}
): Promise< void > {
	await updateConnections( provider, localSiteId, ( local, account ) => {
		const connection = destinationConnection( local, provider, account, site.id );
		setRemoteSiteDetails( connection, provider, site );
		if ( synced )
			recordSync( connection, provider, synced, localVersionId ?? null, databaseSyncedAt );
	} );
}

// Records that a server checkpoint is putting back an older live database, which the live-changes
// check can't tell from the content's own dates.
export async function recordDatabaseRestore< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	siteId: ProviderSites[ Id ][ 'id' ]
): Promise< void > {
	await updateConnections( provider, localSiteId, ( local, account ) => {
		const connection = local.connections?.find(
			( candidate ) =>
				matchesAccount( candidate, provider, account ) && candidate.site.id === siteId
		);
		if ( connection ) {
			connection.databaseRestored = true;
		}
	} );
}

function savedSites< Id extends SitesProviderId >(
	config: Config,
	provider: Id,
	account: string | undefined
): ProviderSites[ Id ][] {
	return config.remoteSites
		.filter( ( entry ) => matchesAccount( entry, provider, account ) )
		.map( ( entry ) => entry.site as ProviderSites[ Id ] );
}

export async function getSidebarSiteIds(
	provider: SitesProviderId,
	defaults: ( string | number )[]
) {
	const config = await readConfig();
	const account = getAccount( config, provider );
	if ( account === null ) return new Set< string | number >();
	const ids = new Set( savedSites( config, provider, account ).map( ( site ) => site.id ) );
	if ( provider === 'wpcom' && account ) {
		const hidden = new Set( config.preferences.hiddenWpcomSites?.[ account ] );
		for ( const id of defaults ) {
			if ( typeof id === 'number' && ! hidden.has( id ) ) ids.add( id );
		}
	}
	return ids;
}

// A publishing connection alone never adds the hosted site to the sidebar.
export async function getSavedRemoteSites< Id extends SitesProviderId >(
	provider: Id
): Promise< ProviderSites[ Id ][] > {
	const config = await readConfig();
	const account = getAccount( config, provider );
	return account === null ? [] : savedSites( config, provider, account );
}

export async function saveRemoteSite< Id extends SitesProviderId >(
	provider: Id,
	site: ProviderSites[ Id ]
): Promise< void > {
	const {
		localSiteId: _local,
		localVersionId: _version,
		lastPushTimestamp: _push,
		lastPullTimestamp: _pull,
		lastDatabaseSyncTimestamp: _databaseSync,
		databaseRestored: _databaseRestored,
		...details
	} = remoteSiteDetails( site );
	await updateConfig( ( config ) => {
		const account = getAccount( config, provider );
		if ( account === null ) {
			throw new Error( 'Sign in to add this site.' );
		}
		const hidden = config.preferences.hiddenWpcomSites;
		if ( provider === 'wpcom' && account && hidden?.[ account ] ) {
			hidden[ account ] = hidden[ account ].filter( ( id ) => id !== site.id );
		}
		const saved = config.remoteSites.find(
			( entry ) => matchesAccount( entry, provider, account ) && entry.site.id === details.id
		);
		if ( saved ) {
			saved.site = details;
		} else {
			config.remoteSites.push( { provider, account, site: details } );
		}
	} );
}

// SSH's account list uses the agent snapshot saved when the site was connected.
export async function refreshSavedSshBotsAfterDelete(
	siteId: string,
	agent: string,
	agents: ProviderSites[ 'ssh' ][ 'agents' ]
): Promise< void > {
	await updateConfig( ( config ) => {
		const saved = config.remoteSites.find(
			( entry ) => entry.provider === 'ssh' && String( entry.site.id ) === siteId
		);
		if ( ! saved ) return;
		const site = saved.site as Pick< ProviderSites[ 'ssh' ], 'agents' | 'agentCards' >;
		const current = agents ?? site.agents;
		if ( current ) site.agents = current.filter( ( { id } ) => id !== agent );
		if ( site.agentCards ) delete site.agentCards[ agent ];
	} );
}

// Takes a site out of live mode. Local sites connected to it stay connected.
export async function removeRemoteSite< Id extends SitesProviderId >(
	provider: Id,
	siteId: ProviderSites[ Id ][ 'id' ]
): Promise< void > {
	await updateConfig( ( config ) => {
		const account = getAccount( config, provider );
		if ( account === null ) return;
		if ( provider === 'wpcom' && account && typeof siteId === 'number' ) {
			const hidden = ( config.preferences.hiddenWpcomSites ??= {} );
			const ids = ( hidden[ account ] ??= [] );
			if ( ! ids.includes( siteId ) ) ids.push( siteId );
		}
		config.remoteSites = config.remoteSites.filter(
			( entry ) => ! matchesAccount( entry, provider, account ) || entry.site.id !== siteId
		);
	} );
}

export async function forgetRemoteSite< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	siteId: ProviderSites[ Id ][ 'id' ]
): Promise< void > {
	await updateConnections( provider, localSiteId, ( local, account ) => {
		local.connections = local.connections?.filter(
			( connection ) =>
				! matchesAccount( connection, provider, account ) || connection.site.id !== siteId
		);
	} );
}

// Another account's connections stay, for when it is connected again.
function replacePublishingDestination(
	config: Config,
	local: ConfigSite,
	destination: SiteConnection
) {
	local.connections = ( local.connections ?? [] ).filter(
		( connection ) =>
			connection === destination ||
			connection.preview ||
			( connection.account !== undefined &&
				connection.account !== getAccount( config, connection.provider as SitesProviderId ) )
	);
}

async function savePublishingSite< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	site: ProviderSites[ Id ],
	localVersionId?: string | null,
	databaseSyncedAt?: number
): Promise< void > {
	await updateConfig( ( config ) => {
		const account = getAccount( config, provider );
		if ( account === null ) {
			throw new Error( `Sign in to ${ getProvider( provider ).label } to connect this site.` );
		}
		const local = config.sites.find( ( candidate ) => candidate.id === localSiteId );
		if ( ! local ) return;
		const connection = destinationConnection( local, provider, account, site.id );
		const published = localVersionId !== undefined;
		const replacing = ! published || connection.site.launchAfterPush;
		setRemoteSiteDetails( connection, provider, site );
		if ( published ) {
			recordSync( connection, provider, 'push', localVersionId, databaseSyncedAt );
		}
		if ( replacing ) replacePublishingDestination( config, local, connection );
	} );
}

export function recordRemoteSitePublish< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	site: ProviderSites[ Id ],
	localVersionId: string | null,
	databaseSyncedAt?: number
): Promise< void > {
	return savePublishingSite( provider, localSiteId, site, localVersionId, databaseSyncedAt );
}

export function connectPublishingSite< Id extends SitesProviderId >(
	provider: Id,
	localSiteId: string,
	site: ProviderSites[ Id ]
): Promise< void > {
	return 'launchAfterPush' in site && site.launchAfterPush
		? rememberRemoteSite( provider, localSiteId, site )
		: savePublishingSite( provider, localSiteId, site );
}

import { readConfig } from '@studio/common/lib/config/store';
import { getSnapshotExpiry, isWpcomPreview, isSnapshotExpired } from '@studio/common/lib/snapshots';
import { getProvider, getProviderSites } from '@studio/providers';
import { sendToAgent } from './send-to-agent';
import { __, sprintf } from '@wordpress/i18n';
import { forgetRejectedConfig, readFreshProviderConfig } from '@studio/common/lib/provider-config';
import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import {
	type AccountSite,
	getRemoteSites,
	getSavedRemoteSites,
	getSidebarSiteIds,
	rememberRemoteSite,
} from '@studio/common/lib/remote-sites';
import { isReprintPullEnabled } from '@studio/common/lib/sync/reprint-pull';
import type {
	AgentClient,
	LiveSiteAccess,
	LiveSiteOpenOptions,
	MovingBot,
	NewSite,
	ProviderConfigs,
	ProviderServices,
	ProviderSites,
	ResolveFrom,
	SiteAgent,
	SiteConversation,
	SiteConversationMessage,
	SiteConversationSummary,
	SiteCreationVisibility,
	SiteVisibility,
	SitesProviderId,
} from '@studio/providers';

// The remote-site operations every host runs the same way. Hosts pass in the provider, from
// `@studio/providers/services`, which `@studio/common` doesn't import.

type Site = ProviderSites[ SitesProviderId ];
type SitesProvider = ProviderServices< ProviderConfigs[ SitesProviderId ], Site >;

const config = ( provider: SitesProvider ) => readFreshProviderConfig( provider );

function sites( provider: SitesProvider ) {
	if ( ! provider.sites ) {
		throw new Error( `${ getProvider( provider.id ).label } has no sites.` );
	}
	return provider.sites;
}

// The sites the account can connect a local site to. A provider without an account, such as SSH,
// has the sites the user keeps in live mode.
export async function listAccountSites( provider: SitesProvider ): Promise< AccountSite[] > {
	const id = provider.id as SitesProviderId;
	const service = sites( provider );
	const [ listed, previews ] = await forgetRejectedConfig( id, async () => {
		const credentials = await config( provider );
		return Promise.all( [
			service.list( credentials, { planRequired: ! isReprintPullEnabled() } ),
			id === 'wpcom' && service.previews
				? service.previews.list( credentials ).catch( async () => {
						const userId = credentials && 'user' in credentials ? credentials.user?.id : undefined;
						if ( ! userId ) return [];
						return ( await readConfig() ).snapshots
							.filter(
								( snapshot ) =>
									snapshot.userId === userId &&
									isWpcomPreview( snapshot ) &&
									! isSnapshotExpired( snapshot )
							)
							.map( ( snapshot ) => ( {
								id: snapshot.atomicSiteId,
								expiresAt: getSnapshotExpiry( snapshot ),
								shareUrl: snapshot.shareUrl,
								originId: snapshot.localSiteId,
								launchUrl: snapshot.launchUrl,
							} ) );
				  } )
				: [],
		] );
	} );
	if ( getProvider( id ).account ) {
		if ( ! getProvider( id ).sites?.live ) return listed;
		const now = Date.now();
		const defaults: ( string | number )[] = [];
		const byId = new Map< string | number, AccountSite[ 'preview' ] >();
		for ( const { id: siteId, originId, expiresAt, launchUrl, shareUrl } of previews ) {
			const expired = expiresAt !== undefined && expiresAt <= now;
			byId.set( siteId, { expiresAt, expired, launchUrl, shareUrl } );
			// Only cloud previews appear automatically. A local site's preview can be added explicitly.
			if ( ! expired && originId?.startsWith( 'cloud:' ) ) defaults.push( siteId );
		}
		const saved = await getSidebarSiteIds( id, defaults );
		return listed.map( ( site ) => ( {
			...site,
			inSidebar: saved.has( site.id ),
			preview: byId.get( site.id ),
		} ) );
	}
	const ids = new Set( listed.map( ( site ) => site.id ) );
	return [
		...listed,
		...( await getSavedRemoteSites( id ) ).filter( ( site ) => ! ids.has( site.id ) ),
	];
}

export async function activateRemoteSite(
	provider: SitesProvider,
	id: Site[ 'id' ],
	step: unknown
) {
	if ( step !== 'eligibility' && step !== 'initiate' && step !== 'status' ) {
		throw new Error( 'Invalid site activation step.' );
	}
	const activate = sites( provider ).activation;
	if ( ! activate ) {
		throw new Error( 'This provider does not support site activation.' );
	}
	return forgetRejectedConfig( provider.id as SitesProviderId, async () =>
		activate( await config( provider ), id, step )
	);
}

// Opens one of the provider's sites, the account's or one a local site is connected to, by its ID
// or URL, for the agent or `studio wp`. Resolves undefined when the provider's sites can't be reached
// that way.
export async function openLiveSite(
	provider: SitesProvider,
	identifier: string,
	options?: LiveSiteOpenOptions
): Promise< LiveSiteAccess | undefined > {
	const openLive = sites( provider ).openLive;
	if ( ! openLive ) {
		return undefined;
	}
	const hostname = normalizeHostname( identifier );
	const matches = ( candidate: Site ) =>
		String( candidate.id ) === identifier || normalizeHostname( candidate.url ) === hostname;
	const providerId = provider.id as SitesProviderId;
	const open = ( site: Site ) =>
		forgetRejectedConfig( providerId, async () =>
			openLive( await config( provider ), site, options )
		);
	// A site a local site is connected to is on disk, so it opens without fetching the account's
	// whole site list. A saved record the provider can't open (it may be stale) falls through to
	// the list.
	const saved = ( await getRemoteSites( providerId ) ).find( matches );
	const access = saved && ( await open( saved ) );
	if ( access ) {
		return access;
	}
	const fresh = ( await listAccountSites( provider ) ).find( matches );
	if ( ! fresh && ! saved ) {
		throw new Error(
			sprintf(
				// translators: 1: a hosting provider, such as SSH, 2: a site's ID or URL
				__( 'Studio has no %1$s site %2$s. Connect it first.' ),
				getProvider( provider.id ).label,
				identifier
			)
		);
	}
	if ( ! fresh ) {
		return undefined;
	}
	// A record saved before the provider described what opening needs, such as a WordPress.com
	// site's `hostingFeatures`, gets the fresh one, so the next turn finds it without the list.
	const [ live ] = await Promise.all( [
		open( fresh ),
		saved?.localSiteId
			? rememberRemoteSite( providerId, saved.localSiteId, fresh ).catch( () => undefined )
			: undefined,
	] );
	return live;
}

export async function getSiteCreationVisibility(
	provider: SitesProvider,
	input?: NewSite[ 'input' ]
): Promise< SiteCreationVisibility | null > {
	const id = provider.id as SitesProviderId;
	const creationVisibility = sites( provider ).creationVisibility;
	if ( ! creationVisibility ) {
		return null;
	}
	return forgetRejectedConfig( id, async () =>
		creationVisibility( await config( provider ), input )
	);
}

// Creates a site on the provider and connects the local site to it.
export async function createRemoteSite(
	provider: SitesProvider,
	localSiteId: string,
	{ name, visibility, input }: NewSite,
	connect = true
): Promise< Site > {
	if ( visibility !== undefined && visibility !== 'public' && visibility !== 'private' ) {
		throw new Error( 'Invalid visibility for a new site.' );
	}
	const id = provider.id as SitesProviderId;
	const create = sites( provider ).create;
	if ( ! create ) {
		throw new Error( `Studio can't create ${ getProvider( provider.id ).label } sites.` );
	}
	const site = await forgetRejectedConfig( id, async () =>
		create( await config( provider ), { name, visibility, input } )
	);
	if ( connect ) await rememberRemoteSite( id, localSiteId, site );
	return site;
}

// The site with that id, or the one the provider's `connect` form describes, once the provider
// reached it.
export async function resolveRemoteSite(
	provider: SitesProvider,
	from: ResolveFrom
): Promise< Site > {
	const resolve = sites( provider ).resolve;
	if ( ! resolve ) {
		throw new Error( `Studio can't connect ${ getProvider( provider.id ).label } sites by form.` );
	}
	return resolve( await config( provider ), from );
}

// Checks that a connected site can still be reached and synced, and throws what's wrong otherwise.
export async function testRemoteSite(
	provider: SitesProvider,
	localSiteId: string,
	siteId: Site[ 'id' ]
): Promise< void > {
	const id = provider.id as SitesProviderId;
	const site = ( await getRemoteSites( id, localSiteId ) ).find(
		( candidate ) => candidate.id === siteId
	);
	if ( ! site ) {
		throw new Error( __( 'This site is no longer connected.' ) );
	}
	const service = sites( provider );
	if ( service.test ) {
		return service.test( await config( provider ), site );
	}
	const listed = await forgetRejectedConfig( id, async () =>
		service.list( await config( provider ), {
			connectedIds: [ siteId ],
			planRequired: ! isReprintPullEnabled(),
		} )
	);
	const current = listed.find( ( candidate ) => candidate.id === siteId );
	const issue = current
		? getProviderSites( id ).issue?.( current, 'push' )
		: sprintf(
				// translators: %s: a hosting provider, such as WordPress.com
				__( 'Your %s account no longer lists this site.' ),
				getProvider( id ).label
		  );
	if ( issue ) {
		throw new Error( issue );
	}
}

// Runs an action the provider's connect form asks for, such as listing the user's SSH hosts, or one
// about the saved site whose id is in `site`.
export async function runSitesAction(
	provider: SitesProvider,
	action: string,
	input: Record< string, string >
): Promise< unknown > {
	const run = sites( provider ).action;
	if ( ! run ) {
		throw new Error( `${ getProvider( provider.id ).label } has no actions.` );
	}
	const { site: id, ...values } = input;
	// An account's sites aren't saved, so its provider reads the id itself.
	if ( id === undefined || getProvider( provider.id ).account ) {
		return run( await config( provider ), action, input );
	}
	const saved = await getSavedRemoteSites( provider.id as SitesProviderId );
	const site = saved.find( ( candidate ) => String( candidate.id ) === id );
	if ( ! site ) {
		throw new Error( `Studio has no ${ getProvider( provider.id ).label } site ${ id }.` );
	}
	return run( await config( provider ), action, values, site );
}

// What a selective pull needs: the latest backup, and the files in it.
export async function getRemoteBackupId(
	provider: SitesProvider,
	remoteSiteId: Site[ 'id' ]
): Promise< string > {
	const pull = sites( provider ).pull;
	if ( ! pull ) {
		throw new Error( `${ getProvider( provider.id ).label } sites can't be pulled.` );
	}
	return pull.latestBackupId( await config( provider ), {
		id: remoteSiteId,
	} );
}

export async function listRemoteBackupFiles(
	provider: SitesProvider,
	remoteSiteId: Site[ 'id' ],
	backupId: string,
	path: string
): Promise< Record< string, unknown > > {
	const pull = sites( provider ).pull;
	if ( ! pull ) {
		throw new Error( `${ getProvider( provider.id ).label } sites can't be pulled.` );
	}
	return pull.listBackupFiles( await config( provider ), { id: remoteSiteId }, backupId, path );
}

export async function getSiteVisibility( provider: SitesProvider, id: Site[ 'id' ] ) {
	const capability = sites( provider ).visibility;
	if ( ! capability ) return null;
	return capability.get( await config( provider ), id );
}
export async function setSiteVisibility(
	provider: SitesProvider,
	id: Site[ 'id' ],
	value: SiteVisibility
) {
	const capability = sites( provider ).visibility;
	if ( ! capability ) throw new Error( 'This provider does not support visibility settings.' );
	return capability.set( await config( provider ), id, value );
}

export async function listSiteConversations(
	provider: SitesProvider,
	id: Site[ 'id' ],
	agentId: string
): Promise< SiteConversationSummary[] > {
	const { conversations } = sites( provider );
	return conversations ? conversations.list( await config( provider ), id, agentId ) : [];
}

// Resolves once every agent that answers the message is done.
export async function sendSiteConversationMessage(
	provider: SitesProvider,
	id: Site[ 'id' ],
	agentId: string,
	conversationId: string,
	{ text, mentions, files, answer }: SiteConversationMessage,
	client: AgentClient
): Promise< void > {
	const { agent } = sites( provider );
	if ( ! agent ) {
		throw new Error( `${ getProvider( provider.id ).label } sites have no conversations.` );
	}
	const options = { agentId, sessionId: conversationId, client, mentions, files, answer };
	await sendToAgent( agent( await config( provider ), id, options ), text );
}

// Moves a bot to a live site, and resolves once it has said hello there.
export async function addBotToSite(
	provider: SitesProvider,
	id: Site[ 'id' ],
	bot: MovingBot,
	client: AgentClient
): Promise< void > {
	const { addBot } = sites( provider );
	if ( ! addBot ) {
		throw new Error( `${ getProvider( provider.id ).label } sites can't take a bot.` );
	}
	await addBot( await config( provider ), id, bot, ( agentId, conversationId, message ) =>
		sendSiteConversationMessage( provider, id, agentId, conversationId, message, client )
	);
}

export async function listConversationAgents(
	provider: SitesProvider,
	id: Site[ 'id' ]
): Promise< SiteAgent[] > {
	return ( await sites( provider ).conversations?.agents?.( await config( provider ), id ) ) ?? [];
}

export async function getSiteConversation(
	provider: SitesProvider,
	id: Site[ 'id' ],
	agentId: string,
	conversationId: string
): Promise< SiteConversation > {
	const { conversations } = sites( provider );
	if ( ! conversations ) {
		throw new Error( `${ getProvider( provider.id ).label } sites have no conversations.` );
	}
	return conversations.get( await config( provider ), id, agentId, conversationId );
}

import { APP_CLIENT } from '@studio/agent/core/clients';
import { parseRemoteSite, type PreviewSite, type SiteConversationMessage } from '@studio/providers';
import {
	createBlankPreview,
	createSiteAgentConnection,
	deletePreview,
	fetchSyncableSites,
	listPreviews,
	runConversationAction as runWpcomConversationAction,
	type SyncSite,
} from '@studio/providers/wpcom/browser';
import { sendToAgent } from '@studio/common/sites/send-to-agent';
import { expectedError } from './error-reporting';
import { readSidebarSites } from './user-settings';

export {
	getSiteConversation,
	getWpcomSiteVisibility as getSiteVisibility,
	isSiteConversationAction,
	listConversationAgents,
	listSiteConversations,
	setWpcomSiteVisibility as setSiteVisibility,
} from '@studio/providers/wpcom/browser';
import type { AccountSite } from '@studio/common/lib/remote-sites';

// How a preview names the app that made it, so Studio Cloud lists its own and leaves the ones a
// Studio on a computer made to that Studio.
const ORIGIN_PREFIX = 'cloud:';

const isCloudPreview = ( preview: PreviewSite ) => preview.originId?.startsWith( ORIGIN_PREFIX );

// A chat can outlast its site's launch. Only a current match can relax live-site approvals.
export async function isUnlaunchedPreview( token: string, remoteSite: string ): Promise< boolean > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	if ( provider !== 'wpcom' || ! identifier ) {
		return false;
	}
	const previews = await listPreviews( token ).catch( () => [] );
	return previews.some(
		( preview ) =>
			preview.id === Number( identifier ) &&
			isCloudPreview( preview ) &&
			( preview.expiresAt === undefined || preview.expiresAt > Date.now() )
	);
}

// A site made here is a preview WordPress.com keeps for a while, until its owner launches it.
export type LiveSite = AccountSite< 'wpcom' >;

// The account's sites as Studio Cloud lists them: the previews made here, and every other site
// that isn't another Studio's preview.
export function mergeSites( sites: SyncSite[], previews: PreviewSite[], now: number ): LiveSite[] {
	const previewOf = new Map( previews.map( ( preview ) => [ preview.id, preview ] ) );
	const info = ( preview: PreviewSite ): NonNullable< LiveSite[ 'preview' ] > => ( {
		expiresAt: preview.expiresAt,
		expired: preview.expiresAt !== undefined && preview.expiresAt <= now,
		launchUrl: preview.launchUrl,
		shareUrl: preview.shareUrl,
	} );
	const listed = sites.flatMap( ( site ): LiveSite[] => {
		const preview = previewOf.get( site.id );
		if ( ! preview ) {
			return [ site ];
		}
		// A new site's own address can read `http` for a while; the preview's is the one to open.
		return isCloudPreview( preview )
			? [ { ...site, url: preview.url, preview: info( preview ) } ]
			: [];
	} );
	// A preview WordPress.com no longer serves is gone from the account's sites, and stays here
	// until it is removed.
	const gone = previews
		.filter(
			( preview ) => isCloudPreview( preview ) && ! sites.some( ( site ) => site.id === preview.id )
		)
		.map(
			( preview ): LiveSite =>
				( {
					id: preview.id,
					localSiteId: '',
					name: preview.title ?? preview.name,
					url: preview.url,
					isStaging: false,
					isPressable: false,
					environmentType: null,
					syncSupport: 'needs-upgrade',
					lastPullTimestamp: null,
					lastPushTimestamp: null,
					preview: { ...info( preview ), expired: true },
				} ) as LiveSite
		);
	return [ ...listed, ...gone ];
}

async function listSites( token: string ): Promise< LiveSite[] > {
	const [ sites, previews ] = await Promise.all( [
		fetchSyncableSites( token ),
		listPreviews( token ).catch( () => [] ),
	] );
	return mergeSites( sites, previews, Date.now() );
}

const LIST_ATTEMPTS = 30;

/**
 * Makes a site: a preview WordPress.com makes as a new WordPress site, marked as made here, on a
 * server it is asked to open to the app's SSH key before the site is launched.
 */
// Why WordPress.com refuses a new site, which its own messages say to an agent.
const REFUSALS: Record< string, string > = {
	preview_site_rate_limited:
		'WordPress.com limits how many sites an account makes in an hour, and this account has reached that. Try again later.',
	preview_site_limit_reached:
		'This account has as many sites that aren’t launched as WordPress.com allows. Launch or delete one, then try again.',
	preview_site_busy:
		'WordPress.com is still setting up another site on your account. Try again in a moment.',
};

export class PreviewCreationRefused extends Error {}

export function creationError( error: unknown ): unknown {
	const cause = ( error as { cause?: { error?: unknown; code?: unknown } } | undefined )?.cause;
	const refusal = REFUSALS[ String( cause?.error ?? cause?.code ) ];
	return typeof refusal === 'string' ? new PreviewCreationRefused( refusal ) : error;
}

export async function createSite( token: string, name: string ): Promise< LiveSite > {
	const originId = `${ ORIGIN_PREFIX }${ crypto.randomUUID() }`;
	const id = await createBlankPreview( token, {
		name,
		originId,
		temporarySsh: true,
	} ).catch( ( error ) => {
		throw creationError( error );
	} );
	// WordPress.com lists a new site a moment before it has its share link and the account manages it.
	for ( let attempt = 0; ; attempt++ ) {
		const site = ( await listSites( token ) ).find( ( item ) => item.id === id );
		const last = attempt >= LIST_ATTEMPTS;
		const ready = site?.preview?.shareUrl && site.syncSupport !== 'missing-permissions';
		if ( site && ( ready || last ) ) {
			return site;
		}
		if ( last ) {
			throw new Error(
				'The site was made, but WordPress.com doesn’t list it yet. Reload in a moment.'
			);
		}
		await new Promise( ( resolve ) => setTimeout( resolve, 2000 ) );
	}
}

// The sites this browser discarded, which WordPress.com lists for a while yet.
const REMOVED_SITES = 'studio-live:removed-sites';

function removedSites(): number[] {
	try {
		return JSON.parse( localStorage.getItem( REMOVED_SITES ) ?? '[]' );
	} catch {
		return [];
	}
}

// Discards a preview made here: WordPress.com deletes the site.
export async function removeSite( token: string, site: LiveSite ): Promise< void > {
	if ( ! site.preview ) {
		throw expectedError( 'Only a site made here that isn’t launched yet can be removed.' );
	}
	await deletePreview( token, site.id );
	localStorage.setItem( REMOVED_SITES, JSON.stringify( [ ...removedSites(), site.id ] ) );
}

// The account's sites without the ones discarded here, each with whether the sidebar keeps it.
export async function listSidebarSites( token: string ): Promise< LiveSite[] > {
	const removed = removedSites();
	const [ listed, kept ] = await Promise.all( [
		listSites( token ),
		readSidebarSites( { fresh: true } ),
	] );
	localStorage.setItem(
		REMOVED_SITES,
		JSON.stringify( removed.filter( ( id ) => listed.some( ( site ) => site.id === id ) ) )
	);
	return listed
		.filter( ( site ) => ! removed.includes( site.id ) )
		.map( ( site ) => ( { ...site, inSidebar: kept.includes( site.id ) } ) );
}

export function runConversationAction(
	auth: { token: string; blogId: number },
	action: Parameters< typeof runWpcomConversationAction >[ 1 ],
	input: Record< string, string >
) {
	return runWpcomConversationAction( auth, action, input, APP_CLIENT );
}

// Resolves once every agent that answers the message is done.
export function sendSiteConversationMessage(
	auth: { token: string; blogId: number },
	agentId: string,
	conversationId: string,
	{ text, mentions, files, answer }: SiteConversationMessage
): Promise< void > {
	const options = {
		agentId,
		sessionId: conversationId,
		client: APP_CLIENT,
		mentions,
		files,
		answer,
	};
	return sendToAgent( createSiteAgentConnection( auth, options ), text );
}

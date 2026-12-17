import {
	createBlankPreview,
	deletePreview,
	fetchSyncableSites,
	listPreviews,
	type SyncSite,
} from '@studio/providers/wpcom/browser';
import type { PreviewSite } from '@studio/providers';

// How a preview names the app that made it, so Studio Cloud lists its own and leaves the ones a
// Studio on a computer made to that Studio.
const ORIGIN_PREFIX = 'cloud:';

// What a site made here is until its owner launches it: a preview WordPress.com keeps for a while.
export interface LivePreview {
	expiresAt?: number;
	expired: boolean;
	// Where the owner buys a plan for it.
	launchUrl?: string;
	// Its address with the code that shows it to a visitor, who otherwise sees it isn't launched.
	shareUrl?: string;
}

export type LiveSite = SyncSite & { preview?: LivePreview };

// The account's sites as Studio Cloud lists them: the previews made here, and every other site
// that isn't another Studio's preview.
export function mergeSites( sites: SyncSite[], previews: PreviewSite[], now: number ): LiveSite[] {
	const previewOf = new Map( previews.map( ( preview ) => [ preview.id, preview ] ) );
	const ours = ( preview: PreviewSite ) => preview.originId?.startsWith( ORIGIN_PREFIX );
	const info = ( preview: PreviewSite ): LivePreview => ( {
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
		return ours( preview ) ? [ { ...site, url: preview.url, preview: info( preview ) } ] : [];
	} );
	// A preview WordPress.com no longer serves is gone from the account's sites, and stays here
	// until it is removed.
	const gone = previews
		.filter( ( preview ) => ours( preview ) && ! sites.some( ( site ) => site.id === preview.id ) )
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

export async function listSites( token: string ): Promise< LiveSite[] > {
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
	preview_site_busy: 'Another site is being made on this account. Try again in a moment.',
};

export function creationError( error: unknown ): unknown {
	const cause = ( error as { cause?: { error?: unknown; code?: unknown } } | undefined )?.cause;
	const refusal = REFUSALS[ String( cause?.error ?? cause?.code ) ];
	return refusal ? new Error( refusal ) : error;
}

// `temporarySsh` false makes a site the app reaches through its own MCP server alone.
export async function createSite(
	token: string,
	name: string,
	{ temporarySsh = true }: { temporarySsh?: boolean } = {}
): Promise< LiveSite & { originId: string } > {
	const originId = `${ ORIGIN_PREFIX }${ crypto.randomUUID() }`;
	const id = await createBlankPreview( token, {
		name,
		originId,
		temporarySsh,
	} ).catch( ( error ) => {
		throw creationError( error );
	} );
	// WordPress.com lists a new site a moment before it has its share link and the account manages it.
	for ( let attempt = 0; ; attempt++ ) {
		const site = ( await listSites( token ) ).find( ( item ) => item.id === id );
		const last = attempt >= LIST_ATTEMPTS;
		const ready = site?.preview?.shareUrl && site.syncSupport !== 'missing-permissions';
		if ( site && ( ready || last ) ) {
			return { ...site, originId };
		}
		if ( last ) {
			throw new Error(
				'The site was made, but WordPress.com doesn’t list it yet. Reload in a moment.'
			);
		}
		await new Promise( ( resolve ) => setTimeout( resolve, 2000 ) );
	}
}

// Discards a preview made here: WordPress.com deletes the site.
export async function removeSite( token: string, site: LiveSite ): Promise< void > {
	if ( ! site.preview ) {
		throw new Error( 'Only a site made here that isn’t launched yet can be removed.' );
	}
	await deletePreview( token, site.id );
}

import {
	createPreviewFromAttachment,
	deletePreview,
	fetchSyncableSites,
	listPreviews,
	wpcomClient,
	type SyncSite,
} from '@studio/providers/wpcom/browser';
import { edgeTicket } from './service';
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
		return ours( preview ) ? [ { ...site, preview: info( preview ) } ] : [];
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

export type CreateSiteStatus = 'uploading' | 'creating' | 'finishing';

const LIST_ATTEMPTS = 30;

/**
 * Makes a site: a preview WordPress.com builds from the starter archive the app ships. The archive
 * goes up through the edge Worker, since WordPress.com takes browser uploads from Studio's own
 * address only; the token passes through it for that one call.
 */
export async function createSite(
	token: string,
	{ name, starterUrl }: { name: string; starterUrl: string },
	onStatus: ( status: CreateSiteStatus ) => void = () => undefined
): Promise< LiveSite > {
	onStatus( 'uploading' );
	const [ starter, { ticket, edgeUrl } ] = await Promise.all( [
		fetch( starterUrl ).then( ( response ) => {
			if ( ! response.ok ) {
				throw new Error( 'The starter site could not be loaded.' );
			}
			return response.arrayBuffer();
		} ),
		edgeTicket(),
	] );
	const upload = await fetch( new URL( '/upload', edgeUrl ), {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${ ticket }`,
			'X-Wpcom-Token': token,
			'X-Upload-Filename': 'starter.zip',
		},
		body: starter,
	} );
	const { attachmentId, error } = await upload
		.json()
		.catch( () => ( {} ) as { attachmentId?: string; error?: string } );
	if ( ! upload.ok || ! attachmentId ) {
		throw new Error( error ?? `The upload failed (${ upload.status }).` );
	}
	const preview = await createPreviewFromAttachment(
		token,
		attachmentId,
		{ name, originId: `${ ORIGIN_PREFIX }${ crypto.randomUUID() }` },
		( { phase } ) => onStatus( phase === 'finishing' ? 'finishing' : 'creating' )
	);
	// WordPress.com lists a new site a moment before it says the account manages it.
	for ( let attempt = 0; ; attempt++ ) {
		const site = ( await listSites( token ) ).find( ( item ) => item.id === preview.id );
		const last = attempt >= LIST_ATTEMPTS;
		if ( site && ( site.syncSupport !== 'missing-permissions' || last ) ) {
			// The site's title is the starter's until the account that manages it gives it its own.
			return wpcomClient( token )
				.req.post(
					{ path: `/sites/${ preview.id }/settings`, apiVersion: '1.4' },
					{ blogname: name }
				)
				.then(
					() => ( { ...site, name } ),
					() => site
				);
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

import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../../errors';
import { wpcomClient } from '../api';
import { createTusUpload } from './upload';
import type { PreviewOptions, PreviewSite, PushContent, PushStatus } from '../../types';

// A preview is an unlaunched WordPress.com site that the preview funnel builds from the zip of a
// local site's folder. It stays private ("coming soon") and is shared through a preview link,
// until the owner buys a plan for it or it expires. Its builds go through WordPress.com's site
// importer, not the sync import a push uses, which needs a plan.

const PREVIEW_FUNNEL = 'preview';
const IMPORT_POLL_INTERVAL_MS = 1000;
const IMPORT_TIMEOUT_MS = 30 * 60 * 1000;

const newSiteResponseSchema = z.object( {
	blog_details: z.object( { blogid: z.coerce.number().int().positive() } ),
} );

const importResponseSchema = z.object( {
	importId: z.string().nullish(),
	importStatus: z.string().optional(),
	errorData: z
		.object( { code: z.string().optional(), description: z.string().optional() } )
		.nullish()
		.catch( undefined ),
	customData: z.object( { current_step: z.string().optional() } ).nullish().catch( undefined ),
} );

// `preview_sites` is left out when the user has none. `expires_at` is in seconds. `share_url` is the
// preview link WordPress.com creates when the site's first build is done, and '' until then.
// `launch_url` is where the owner buys the preview; a preview of changes to a live site has none.
// `title` is the site's title, and `origin_id` the `originId` it was made with, sent only to the app
// that made it, so a preview whose local record is missing can still be put back with its local site.
const pendingPreviewsSchema = z.object( {
	preview_sites: z
		.array(
			z.object( {
				blog_id: z.number(),
				site_slug: z.string().optional(),
				expires_at: z.number().optional(),
				share_url: z.string().optional(),
				live_site_id: z.number().optional(),
				launch_url: z.string().optional(),
				title: z.string().optional(),
				origin_id: z.string().optional(),
			} )
		)
		.optional(),
} );

const modifiedSchema = z.array( z.object( { modified: z.string().nullable().optional() } ) );

function funnelArgs( attachmentId: string, { originId, liveSiteId }: PreviewOptions ) {
	return {
		attachment_id: attachmentId,
		...( originId && { origin_id: originId } ),
		...( liveSiteId && { live_site_id: String( liveSiteId ) } ),
	};
}

async function step< T >( message: string, code: string | undefined, run: () => Promise< T > ) {
	try {
		return await run();
	} catch ( error ) {
		throw error instanceof RemoteSiteError
			? error
			: new RemoteSiteError( message, code, { cause: error } );
	}
}

// Uploads the archive to the site, or with site ID 0 ahead of the site it will build.
async function uploadArchive(
	token: string,
	siteId: number,
	content: PushContent,
	onStatus: ( status: PushStatus ) => void,
	signal?: AbortSignal
): Promise< string > {
	if ( content.kind !== 'archive' ) {
		throw new Error( 'A WordPress.com preview is built from a zip of the site.' );
	}
	signal?.throwIfAborted();
	onStatus( { phase: 'uploading', progress: 0 } );
	const upload = createTusUpload( {
		token,
		remoteSiteId: siteId,
		file: content.file,
		filename: content.name,
		size: content.size,
		onProgress: ( percent ) => onStatus( { phase: 'uploading', progress: percent } ),
	} );
	signal?.addEventListener( 'abort', upload.abort, { once: true } );
	return step( __( 'Failed to upload archive' ), 'upload', () =>
		upload.promise.finally( () => signal?.removeEventListener( 'abort', upload.abort ) )
	);
}

async function getLatestImport( token: string, siteId: number ) {
	return importResponseSchema.parse(
		await wpcomClient( token ).req.get( {
			apiNamespace: 'rest/v1.1',
			path: `/sites/${ siteId }/imports/`,
		} )
	);
}

type ImportResponse = NonNullable< z.infer< typeof importResponseSchema > >;

// WordPress.com finished the import and it failed: the site will never be built from this archive.
class ImportFailedError extends RemoteSiteError {}

// The importer's reason, such as "An error occurred while importing your content. Import reference
// #123 (ssh_exec_failed, download_archive)": the reference finds the import in WordPress.com's logs.
function importFailureMessage( latest: ImportResponse ) {
	const reason = [ latest.errorData?.code, latest.customData?.current_step ]
		.filter( Boolean )
		.join( ', ' );
	const detail = [ latest.errorData?.description, reason && `(${ reason })` ]
		.filter( Boolean )
		.join( ' ' );
	return detail
		? sprintf(
				/* translators: %s: why WordPress.com couldn't import the archive, with its import reference. */
				__( 'The preview site could not be built from the archive: %s' ),
				detail
		  )
		: __( 'The preview site could not be built from the archive.' );
}

// WordPress.com can report a failed import with `errorData` alone, while the import has no ID and
// its status reads `?`.
function hasErrorData( response: ImportResponse | null | undefined ) {
	return Boolean( response?.errorData?.code || response?.errorData?.description );
}

// Whether the response is about the import this build started rather than `previous`, the import a
// rebuild replaces, which reads as finished until the new one starts.
function isNewImport( latest: ImportResponse, previous?: ImportResponse | null ) {
	if ( latest.importId ) {
		return latest.importId !== previous?.importId;
	}
	return (
		hasErrorData( latest ) &&
		JSON.stringify( latest.errorData ) !== JSON.stringify( previous?.errorData )
	);
}

// Bound the wait even when a status request never answers. The REST client cannot abort a request.
async function waitFor< T >( request: Promise< T > | undefined, ms: number, signal?: AbortSignal ) {
	signal?.throwIfAborted();
	let timer: ReturnType< typeof setTimeout > | number | undefined;
	let abort: ( () => void ) | undefined;
	try {
		const timeout = new Promise< undefined >( ( resolve, reject ) => {
			timer = setTimeout( () => resolve( undefined ), ms );
			if ( signal ) {
				abort = () => reject( signal.reason );
				signal.addEventListener( 'abort', abort, { once: true } );
			}
		} );
		return await ( request ? Promise.race( [ request, timeout ] ) : timeout );
	} finally {
		clearTimeout( timer );
		if ( abort ) signal?.removeEventListener( 'abort', abort );
	}
}

function importLabel( latest: ImportResponse | null | undefined ) {
	return latest?.importId || latest?.importStatus || 'unknown';
}

// Distinguishes a rebuild WordPress.com never started from one whose import began and then stalled,
// so Studio's log and support can tell those two timeout cases apart.
function importTimeoutMessage(
	previous: ImportResponse | null | undefined,
	latest: ImportResponse | undefined,
	readStatus: boolean
) {
	const previousId = previous?.importId;
	if ( ! readStatus ) {
		return previousId
			? sprintf(
					/* translators: %s: the ID of the preview's previous import. */
					__(
						'WordPress.com did not return the preview import status in time (previous import %s).'
					),
					previousId
			  )
			: __( 'WordPress.com did not return the preview import status in time.' );
	}
	if ( ! latest ) {
		return previousId
			? sprintf(
					/* translators: %s: the ID of the preview's previous WordPress.com import. */
					__(
						'The preview site did not become ready within the timeout. No new import appeared (previous import %s).'
					),
					previousId
			  )
			: __( 'The preview site did not become ready within the timeout. No new import appeared.' );
	}
	const importId = importLabel( latest );
	const status = latest?.importStatus || latest?.customData?.current_step || 'unknown';
	return previousId
		? sprintf(
				/* translators: 1: the current import ID. 2: its status. 3: the previous import ID. */
				__(
					'The preview site did not become ready within the timeout. Import %1$s stalled with status %2$s (previous import %3$s).'
				),
				importId,
				status,
				previousId
		  )
		: sprintf(
				/* translators: 1: the current import ID. 2: its status. */
				__(
					'The preview site did not become ready within the timeout. Import %1$s stalled with status %2$s.'
				),
				importId,
				status
		  );
}

// Waits for the site's archive import to finish.
async function waitForImport(
	token: string,
	siteId: number,
	previous?: ImportResponse | null,
	signal?: AbortSignal
) {
	const deadline = Date.now() + IMPORT_TIMEOUT_MS;
	let latestSeen: ImportResponse | undefined;
	let readStatus = false;
	while ( Date.now() < deadline ) {
		signal?.throwIfAborted();
		// Errors mean the site is still being set up; keep waiting.
		const latest = await waitFor(
			getLatestImport( token, siteId ).catch( () => null ),
			deadline - Date.now(),
			signal
		);
		signal?.throwIfAborted();
		if ( latest ) readStatus = true;
		if ( latest && isNewImport( latest, previous ) ) {
			latestSeen = latest;
			if ( latest.importStatus === 'importSuccess' ) {
				return;
			}
			if ( latest.importStatus === 'importFailure' || hasErrorData( latest ) ) {
				throw new ImportFailedError( importFailureMessage( latest ) );
			}
		}
		if ( Date.now() < deadline )
			await waitFor(
				undefined,
				Math.min( IMPORT_POLL_INTERVAL_MS, deadline - Date.now() ),
				signal
			);
	}
	const message = importTimeoutMessage( previous, latestSeen, readStatus );
	console.error( message );
	throw new RemoteSiteError( message, 'timeout' );
}

export async function listPreviews( token: string ): Promise< PreviewSite[] > {
	const response = pendingPreviewsSchema.parse(
		await wpcomClient( token ).req.get( { apiNamespace: 'wpcom/v2', path: '/wow-funnel/pending' } )
	);
	return ( response.preview_sites ?? [] ).flatMap( ( site ) => {
		const hostname = site.share_url ? new URL( site.share_url ).hostname : site.site_slug;
		return hostname
			? [
					{
						id: site.blog_id,
						name: hostname,
						url: `https://${ hostname }`,
						shareUrl: site.share_url || undefined,
						expiresAt: site.expires_at === undefined ? undefined : site.expires_at * 1000,
						liveSiteId: site.live_site_id,
						launchUrl: site.launch_url || undefined,
						title: site.title || undefined,
						originId: site.origin_id || undefined,
					},
			  ]
			: [];
	} );
}

// Makes the unlaunched site a preview is, with what the funnel does with it.
function newPreviewSite( token: string, name: string, args: Record< string, unknown > ) {
	return step( __( 'Failed to create preview site' ), undefined, async () => {
		const response = newSiteResponseSchema.parse(
			await wpcomClient( token ).req.post( {
				apiNamespace: 'rest/v1.1',
				path: '/sites/new',
				body: {
					blog_name: '',
					blog_title: name,
					public: 0,
					validate: false,
					find_available_url: true,
					options: {
						wow_funnel: PREVIEW_FUNNEL,
						wow_funnel_args: args,
						// Use a ready-made site when one is available, so the preview comes up faster.
						from_wfm: true,
					},
				},
			} )
		);
		return response.blog_details.blogid;
	} );
}

/**
 * Makes a preview with nothing built into it, a new WordPress site, and returns its ID.
 * `temporarySsh` asks for a server the app can reach over SSH before the site is launched.
 */
export function createBlankPreview(
	token: string,
	{ name, originId, temporarySsh }: { name: string; originId?: string; temporarySsh?: boolean }
): Promise< number > {
	return newPreviewSite( token, name, {
		source: 'blank',
		// A site with nothing built into it takes its title from here.
		title: name,
		...( originId && { origin_id: originId } ),
		...( temporarySsh && { temporary_ssh: true } ),
	} );
}

export async function createPreview(
	token: string,
	content: PushContent,
	{ name, ...options }: PreviewOptions & { name: string },
	onStatus: ( status: PushStatus ) => void,
	signal?: AbortSignal
): Promise< PreviewSite > {
	const attachmentId = await uploadArchive( token, 0, content, onStatus, signal );
	signal?.throwIfAborted();
	onStatus( { phase: 'applyingChanges' } );
	const siteId = await newPreviewSite( token, name, funnelArgs( attachmentId, options ) );
	try {
		await waitForImport( token, siteId, undefined, signal );
	} catch ( error ) {
		// A site whose first build failed still counts toward the account's preview limit, and
		// Studio never saved it, so the user couldn't find it to delete it. Discard it. A timeout
		// keeps the site, since its import may still finish.
		if ( error instanceof ImportFailedError ) {
			await deletePreview( token, siteId ).catch( () => undefined );
		}
		throw error;
	}
	onStatus( { phase: 'finishing' } );
	// WordPress.com creates the preview link once the site's first build is done.
	const preview = ( await listPreviews( token ) ).find( ( item ) => item.id === siteId );
	if ( ! preview?.shareUrl ) {
		throw new RemoteSiteError( __( 'The preview site has no preview link.' ) );
	}
	return preview;
}

export async function updatePreview(
	token: string,
	siteId: number,
	content: PushContent,
	options: PreviewOptions,
	onStatus: ( status: PushStatus ) => void,
	signal?: AbortSignal
): Promise< void > {
	const attachmentId = await uploadArchive( token, siteId, content, onStatus, signal );
	signal?.throwIfAborted();
	onStatus( { phase: 'applyingChanges' } );
	// Without the import this rebuild replaces, a later completed import cannot be told from the
	// one already on the site, so fail before asking WordPress.com to rebuild.
	const previous = await step( __( 'Failed to update preview site' ), undefined, () =>
		waitFor( getLatestImport( token, siteId ), IMPORT_TIMEOUT_MS, signal ).then( ( current ) => {
			if ( ! current?.importId && ! hasErrorData( current ) )
				throw new Error( 'Missing previous preview import ID' );
			return current;
		} )
	);
	signal?.throwIfAborted();
	await step( __( 'Failed to update preview site' ), undefined, () =>
		wpcomClient( token ).req.post( {
			apiNamespace: 'wpcom/v2',
			path: `/sites/${ siteId }/wow-funnel/update`,
			body: { args: funnelArgs( attachmentId, options ) },
		} )
	);
	await waitForImport( token, siteId, previous, signal );
}

export async function deletePreview( token: string, siteId: number ): Promise< void > {
	try {
		// The site is reverted and then deleted in the background.
		await wpcomClient( token ).req.post( {
			apiNamespace: 'wpcom/v2',
			path: '/wow-funnel/pending/discard',
			body: { blog_id: siteId },
		} );
	} catch ( error ) {
		if ( error instanceof Error && 'statusCode' in error && error.statusCode === 404 ) {
			return;
		}
		throw new RemoteSiteError( __( 'Failed to delete preview site' ), undefined, { cause: error } );
	}
}

/**
 * When the site's content was last edited on WordPress.com: the latest modification of its posts,
 * pages and other content, and of its templates and template parts. Studio's own pushes keep the
 * local site's modification times, so a time after the last push or pull is an edit made on the
 * site. Edits to settings alone don't show.
 */
export async function getEditedAt( token: string, siteId: number ): Promise< number > {
	const wpcom = wpcomClient( token );
	const [ posts, templates, templateParts ] = await Promise.all( [
		wpcom.req.get(
			{ apiNamespace: 'rest/v1.1', path: `/sites/${ siteId }/posts` },
			{ type: 'any', status: 'any', order_by: 'modified', number: 1, fields: 'modified' }
		),
		...[ 'templates', 'template-parts' ].map( ( kind ) =>
			wpcom.req.get(
				{ apiNamespace: 'wp/v2', path: `/sites/${ siteId }/${ kind }` },
				{ _fields: 'modified', per_page: 100 }
			)
		),
	] );
	const times = [
		...modifiedSchema.parse( z.object( { posts: z.unknown() } ).parse( posts ).posts ),
		...modifiedSchema.parse( templates ),
		...modifiedSchema.parse( templateParts ),
	]
		.map( ( item ) => ( item.modified ? Date.parse( item.modified ) : NaN ) )
		.filter( ( time ) => ! Number.isNaN( time ) );
	return Math.max( 0, ...times );
}

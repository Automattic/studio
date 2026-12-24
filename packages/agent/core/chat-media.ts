import { fromBase64 } from './bytes';
import { evalWithData, openSite, type SiteAccessContext } from './site-access';
import { validateStudioChatImages, type StudioChatImage } from '../protocol/chat-images';

export const FIND_ATTACHMENT = `$find_attachment = static function ( $hash ) {
	$existing = get_posts( array(
		'post_type' => 'attachment',
		'post_status' => 'inherit',
		'fields' => 'ids',
		'numberposts' => -1,
		'meta_key' => '_studio_image_hash',
		'meta_value' => $hash,
	) );
	// WordPress can scale the upload on import, then replace that file on edit.
	foreach ( $existing as $candidate ) {
		$current = get_attached_file( $candidate );
		$saved = get_post_meta( $candidate, '_studio_attached_hash', true ) ?: $hash;
		if ( $current && is_file( $current ) && hash_file( 'sha256', $current ) === $saved ) {
			return $candidate;
		}
	}
	return 0;
};`;

// Keep the image bytes out of command arguments. WordPress checks the actual
// format, chooses the upload folder and generates sizes as for a normal upload.
const IMPORT_IMAGES = `require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';
$extensions = array( 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif' );
${ FIND_ATTACHMENT }
$results = array();
foreach ( $data as $image ) {
	$file = $image['file'];
	try {
		if ( empty( $image['uploaded'] ) ) {
			$results[] = array( 'error' => 'Upload failed.' );
			continue;
		}
		$mime = wp_get_image_mime( $file );
		if ( ! isset( $extensions[ $mime ] ) ) {
			$results[] = array( 'error' => 'Invalid image data.' );
			continue;
		}
		$hash = hash_file( 'sha256', $file );
		$id = $find_attachment( $hash );
		if ( ! $id ) {
			// A photo added in WordPress before it was sent in chat has no hash yet.
			// Only adopt an unambiguous match with the same filename AND bytes.
			$name = sanitize_file_name( wp_basename( $image['name'] ) );
			$matches = array();
			if ( $name ) {
				$candidates = get_posts( array(
					'post_type' => 'attachment', 'post_status' => 'inherit', 'fields' => 'ids',
					'numberposts' => -1, 'meta_key' => '_wp_attached_file',
					'meta_compare' => 'LIKE', 'meta_value' => $name,
				) );
				foreach ( $candidates as $candidate ) {
					$current = get_attached_file( $candidate );
					if ( $current && wp_basename( $current ) === $name && is_file( $current )
						&& ! get_post_meta( $candidate, '_studio_image_hash', true )
						&& hash_file( 'sha256', $current ) === $hash ) {
						$matches[] = $candidate;
					}
				}
			}
			if ( count( $matches ) === 1 ) {
				$id = $matches[0];
			} else {
				$name = pathinfo( $name, PATHINFO_FILENAME ) ?: 'image';
				$id = media_handle_sideload( array( 'name' => $name . '.' . $extensions[ $mime ], 'tmp_name' => $file ), 0 );
				if ( is_wp_error( $id ) ) {
					$results[] = array( 'error' => $id->get_error_message() );
					continue;
				}
			}
			update_post_meta( $id, '_studio_image_hash', $hash );
			$attached = get_attached_file( $id );
			if ( $attached && is_file( $attached ) ) {
				update_post_meta( $id, '_studio_attached_hash', hash_file( 'sha256', $attached ) );
			}
		}
		$results[] = array( 'id' => $id, 'url' => wp_get_attachment_url( $id ) );
	} finally {
		if ( file_exists( $file ) ) {
			unlink( $file );
		}
	}
}
echo wp_json_encode( $results );`;

type ImportResult = { id: number; url: string } | { error: string };

export async function importChatMedia(
	context: SiteAccessContext,
	sitePath: string,
	images: { name: string; bytes: Uint8Array }[]
): Promise< ImportResult[] > {
	const site = await openSite( context, sitePath );
	const staged = [];
	const folder = context.liveSite?.drafts ?? 'wp-content/uploads';
	for ( const image of images ) {
		const file = site.resolve( `${ folder }/.studio-${ crypto.randomUUID() }.tmp` );
		try {
			await site.files.write( file, image.bytes );
			staged.push( { file, name: image.name, uploaded: true } );
		} catch {
			// Include partial writes for cleanup, but never import them.
			staged.push( { file, uploaded: false } );
		}
	}
	try {
		const output = await evalWithData( site, IMPORT_IMAGES, staged );
		return JSON.parse( output.trim().split( '\n' ).pop()! );
	} catch ( error ) {
		// WordPress may fail to boot before PHP can remove the staged files.
		await Promise.allSettled( staged.map( ( { file } ) => site.files.remove( file ) ) );
		throw error;
	}
}

export async function chatMediaContext(
	context: SiteAccessContext,
	activeSite: { path: string; remoteSite?: string } | null | undefined,
	images: StudioChatImage[] = [],
	eligible?: ReadonlySet< StudioChatImage >
): Promise< string > {
	if ( ! activeSite || ! images.length ) return '';
	const photos = validateStudioChatImages( images )
		.map( ( image, index ) => ( { image, number: index + 1 } ) )
		.filter(
			( { image } ) => ! image.annotationCapture && ( ! eligible || eligible.has( image ) )
		);
	if ( ! photos.length ) return '';
	if ( activeSite.remoteSite && ! context.liveSite ) {
		return '\n\nMedia Library import failed: the remote site is unavailable.';
	}

	try {
		const results = await importChatMedia(
			context,
			activeSite.path,
			photos.map( ( { image } ) => ( {
				name: image.name,
				bytes: fromBase64( image.dataBase64 ),
			} ) )
		);
		const lines = photos.map( ( { number }, index ) => {
			const result = results[ index ];
			if ( result && 'id' in result && result.id && result.url ) {
				return `Image ${ number }: attachment ID ${ result.id }, URL ${ result.url }`;
			}
			const reason = result && 'error' in result ? result.error : 'No attachment returned.';
			return `Image ${ number }: import failed. ${ reason }`;
		} );
		return (
			'\n\nMedia Library for the attached images (in message order). Use these IDs and URLs when placing them on the site:\n' +
			lines.join( '\n' )
		);
	} catch ( error ) {
		return `\n\nMedia Library import failed: ${
			error instanceof Error ? error.message : String( error )
		}`;
	}
}

import { __ } from '@wordpress/i18n';
import { fromBase64, toBase64 } from './bytes';
import { emitChatArtifactWidgets } from './chat-artifacts';
import { importChatMedia } from './chat-media';
import { posixPath } from './posix-path';
import { evalWithData, openSite, type SiteAccessContext } from './site-access';
import {
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	toImageDataUrl,
	validateStudioChatImages,
	type StudioChatImage,
} from '../protocol/chat-images';
import { gallerySourceId } from '../protocol/gallery-edit';

export interface LiveGalleryEdit {
	entryId: string;
	turnId: string;
	onImportFailed: () => void;
}

// Check the output on the server before transferring it. A turn that only
// answered a question will have no output.
const CHECK_OUTPUT = `$file = $data['file'];
if ( ! file_exists( $file ) ) {
	echo 'absent';
	return;
}
if ( ! is_file( $file ) || is_link( $file ) || stat( $file )['nlink'] !== 1 ||
	filesize( $file ) > $data['limit'] || ! wp_getimagesize( $file ) ) {
	echo 'invalid';
	return;
}
echo wp_get_image_mime( $file );`;

export async function prepareLiveGalleryEdit(
	context: SiteAccessContext,
	images: StudioChatImage[] = [],
	request?: LiveGalleryEdit
) {
	const {
		liveSite,
		host: { ui },
	} = context;
	if ( ! liveSite || ! ui || ! request ) return;
	const source = validateStudioChatImages( images ).find(
		( image ) => ! image.annotationCapture && image.id === gallerySourceId( request.entryId )
	);
	if ( ! source ) return;

	const site = await openSite( context, liveSite.path );
	const prefix = site.resolve( `${ liveSite.drafts }/studio-photo-${ crypto.randomUUID() }` );
	const input = prefix + '.' + source.mimeType.slice( 6 );
	const output = prefix + '-edited.png';
	const cleanup = async () => {
		await Promise.allSettled( [ site.files.remove( input ), site.files.remove( output ) ] );
	};
	try {
		await site.files.write( input, fromBase64( source.dataBase64 ) );
	} catch ( error ) {
		await cleanup();
		throw error;
	}

	return {
		prompt: [
			'The full gallery image is attachment ' +
				( images.indexOf( source ) + 1 ) +
				'. Annotated crops refer to it.',
			'Only when asked to edit the image itself, use wp_cli eval on the live server with PHP Imagick or GD to edit the private copy below. For a marked removal, sample the surrounding background and preserve everything outside the requested area.',
			'Input copy: ' + JSON.stringify( input ),
			'Write the finished PNG (or WebP if needed to stay under 5 MB) to ' +
				JSON.stringify( output ) +
				'. Verify the file before reporting success.',
			'WordPress Studio saves a separate edit in chat and in the Media Library without changing any uses on the site.',
			'Never modify the original, manually replace its uses on the site, upload the copy elsewhere or include private paths in your reply. For questions or site changes leave the output absent. If an edit is impossible explain why.',
		].join( '\n' ),
		cleanup,
		async finish() {
			const check = await evalWithData( site, CHECK_OUTPUT, {
				file: output,
				limit: STUDIO_CHAT_MAX_IMAGE_BYTES,
			} );
			const mime = check.trim().split( '\n' ).at( -1 );
			if ( mime === 'absent' ) return;
			if ( mime !== 'image/png' && mime !== 'image/webp' && mime !== 'image/jpeg' ) {
				throw new Error( __( 'Couldn’t save the edited image. The original is unchanged.' ) );
			}
			const bytes = await site.files.read( output );
			if ( ! bytes.length || bytes.length > STUDIO_CHAT_MAX_IMAGE_BYTES )
				throw new Error( __( 'Couldn’t save the edited image. The original is unchanged.' ) );
			const encoded = toBase64( bytes );
			if ( encoded === source.dataBase64 ) return;
			const base = posixPath
				.basename( source.name.replace( /\\/g, '/' ) )
				.replace( /\.[^.]*$/, '' )
				.replace( /-edited$/, '' );
			const name =
				( base || 'image' ) + '-edited.' + ( mime === 'image/jpeg' ? 'jpg' : mime.slice( 6 ) );
			// A private or unlaunched site's upload URL may require sign-in.
			await emitChatArtifactWidgets( ui, [
				{
					type: 'media',
					widgetProps: {
						mediaKind: 'image',
						alt: name,
						url: toImageDataUrl( mime, encoded ),
						galleryParent: request.entryId,
						galleryTurn: request.turnId,
					},
				},
			] );
			try {
				const [ result ] = await importChatMedia( context, site.path, [ { name, bytes } ] );
				if ( ! result || 'error' in result || ! result.id || ! result.url )
					request.onImportFailed();
			} catch {
				request.onImportFailed();
			}
		},
	};
}

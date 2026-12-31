import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { STUDIO_CHAT_ARTIFACT_VERSION } from '@studio/agent/protocol/chat-artifacts';
import {
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	type StudioChatImage,
} from '@studio/agent/protocol/chat-images';
import { galleryId, gallerySourceId, replyImageId } from '@studio/agent/protocol/gallery-edit';
import { galleryEditInstructions, saveGalleryEdit, type StudioAgentHost } from '@studio/agent/node';
import type { ReplyReference } from '@studio/agent/protocol/reply-reference';

function format( bytes: Buffer ) {
	if ( bytes.subarray( 0, 8 ).equals( Buffer.from( '89504e470d0a1a0a', 'hex' ) ) ) return 'png';
	if ( bytes[ 0 ] === 255 && bytes[ 1 ] === 216 && bytes[ 2 ] === 255 ) return 'jpg';
	if ( bytes.toString( 'ascii', 0, 4 ) === 'RIFF' && bytes.toString( 'ascii', 8, 12 ) === 'WEBP' )
		return 'webp';
}

export async function prepareGalleryEdit(
	host: StudioAgentHost,
	images: StudioChatImage[],
	reply: ReplyReference | undefined,
	sessionId: string,
	turnId: string,
	hasAnnotations = false
) {
	const ui = host.ui;
	if ( ! ui || ! images.length || ( reply && reply.sessionId !== sessionId ) ) return;
	// The site preview, paste and upload all send ordinary composer images.
	// With multiple attachments only an explicit selection identifies the source.
	const selected =
		reply && images.find( ( image ) => image.id === gallerySourceId( reply.entryId ) );
	const referenced =
		reply && images.find( ( image ) => image.id === replyImageId( reply.entryId ) );
	const source =
		selected ??
		( ! hasAnnotations && images.length === 1 ? ( reply ? referenced : images[ 0 ] ) : undefined );
	if ( ! source ) return;
	const parent = reply?.entryId ?? galleryId( turnId, 0 ) + '-0';
	const directory = await host.imagesDirectory?.();
	if ( ! directory ) return;
	const work = await mkdtemp( path.join( tmpdir(), 'studio-photo-' ) );
	const input = path.join( work, 'source.' + source.mimeType.slice( 6 ) );
	const output = path.join( work, 'edited.png' );
	const variation = path.join( work, 'variation.png' );
	const original = Buffer.from( source.dataBase64, 'base64' );
	const cleanup = () => rm( work, { recursive: true, force: true } );
	try {
		await writeFile( input, original, { flag: 'wx', mode: 0o400 } );
	} catch ( error ) {
		await cleanup();
		throw error;
	}
	return {
		context: [
			'The full source photo is attachment ' +
				( images.indexOf( source ) + 1 ) +
				( selected && hasAnnotations ? '. Any annotated crops refer to this image.' : '.' ),
			'Only if the user asks to edit the image itself, use local image processing tools on this private copy. Preserve the original and keep everything outside the requested change intact. Do not search for the original or upload the copy.',
			'Input copy: ' + JSON.stringify( input ),
			'Write the finished version as PNG to ' +
				JSON.stringify( output ) +
				' (maximum 5 MB). The chat displays this automatically. Do not include temporary paths in your reply.',
			galleryEditInstructions( variation ),
			'For questions, site changes or reference images, follow the normal workflow without writing an edited copy. If an image edit is not possible, explain why and leave the output absent.',
		].join( '\n' ),
		async finish( success: boolean, sitePath?: string, updateUses = true ) {
			try {
				if ( ! success ) return;
				const readOutput = ( filePath: string ) =>
					open( filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK ).catch(
						( error: NodeJS.ErrnoException ) => {
							if ( error.code !== 'ENOENT' ) throw error;
						}
					);
				const separate = await readOutput( variation );
				const file = separate ?? ( await readOutput( output ) );
				if ( ! file ) return;
				let bytes: Buffer;
				try {
					const stat = await file.stat();
					if ( ! stat.isFile() || stat.nlink !== 1 || stat.size > STUDIO_CHAT_MAX_IMAGE_BYTES )
						throw new Error( 'Invalid gallery output' );
					bytes = await file.readFile();
				} finally {
					await file.close();
				}
				if ( bytes.equals( original ) ) return;
				const ext = format( bytes );
				if ( ! ext || bytes.length > STUDIO_CHAT_MAX_IMAGE_BYTES )
					throw new Error( 'Invalid gallery image' );
				const id = crypto.randomUUID();
				const name =
					( path.parse( path.basename( source.name ) ).name.replace( /-edited$/, '' ) || 'image' ) +
					'-edited.' +
					ext;
				const saved = path.join( directory, id + '.' + ext );
				await mkdir( directory, { recursive: true } );
				await writeFile( saved, bytes, { flag: 'wx', mode: 0o600 } );
				await ui.showArtifact( {
					version: STUDIO_CHAT_ARTIFACT_VERSION,
					id,
					widgets: [
						{
							type: 'media',
							widgetProps: {
								mediaKind: 'image',
								alt: name,
								source: { type: 'local', path: saved, name },
								galleryParent: parent,
								galleryTurn: turnId,
							},
						},
					],
				} );
				if ( sitePath ) {
					return await saveGalleryEdit(
						{ host },
						sitePath,
						{ name, bytes },
						updateUses && ! separate && ! source.annotationCapture ? original : undefined
					);
				}
			} finally {
				await cleanup();
			}
		},
	};
}

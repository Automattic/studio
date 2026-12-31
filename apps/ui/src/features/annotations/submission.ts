import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import {
	toComposerSendAttachments,
	type ComposerAttachment,
	type ComposerSendAttachments,
	type ComposerFileAttachment,
	type ComposerImageAttachment,
} from '@studio/agent/protocol/composer-attachments';
import {
	formatVisualAnnotationsPrompt,
	MAX_VISUAL_ANNOTATIONS,
	validateStudioVisualAnnotations,
	type StudioVisualAnnotationSummary,
	type VisualAnnotation,
} from '@studio/agent/protocol/visual-annotations';
import { __, _n, sprintf } from '@wordpress/i18n';
import { isAnnotationCapture, type PreviewAnnotation } from './store';

export function truncateText( text: string, maxLength: number ): string {
	if ( text.length <= maxLength ) {
		return text;
	}
	return `${ text.slice( 0, maxLength - 1 ) }...`;
}

/* Short CSS-ish handle for the chip in the transcript: the tag plus up to two
 * of the element's own classes, e.g. `h1.hero-title`. */
function describeElement( note: VisualAnnotation ): string | undefined {
	if ( note.kind === 'region' )
		return note.regions?.length ? __( 'Selected areas' ) : __( 'Selected area' );
	if ( note.kind === 'drawing' ) return __( 'Drawing' );
	if ( note.path?.startsWith( 'chat-image:' ) ) return note.path.slice( 'chat-image:'.length );
	if ( note.designToken ) return note.designToken;
	if ( note.email && ! note.tag ) return `paragraph ${ ( note.email.paragraph ?? 0 ) + 1 }`;
	if ( ! note.tag ) return undefined;
	const classes = ( note.classes ?? [] ).slice( 0, 2 );
	return classes.length ? `${ note.tag }.${ classes.join( '.' ) }` : `<${ note.tag }>`;
}

/**
 * The message for a send that carries annotations: the composer's own text and
 * attachments first, then each note. Every note becomes its own bubble in the
 * transcript, with the images attached to it.
 */
export function annotationSubmission(
	text: string,
	attachments: ComposerAttachment[],
	notes: PreviewAnnotation[],
	photo?: ComposerImageAttachment
) {
	// A point has no crop. Attach the source once, even for several points on the same photo.
	const firstPoint = notes.find(
		( note ) => ! note.kind && note.path?.startsWith( 'chat-image:' )
	);
	if (
		photo &&
		firstPoint &&
		! [ ...attachments, ...notes.flatMap( ( note ) => note.images ) ].some(
			( item ) => item.kind === 'image' && item.dataBase64 === photo.dataBase64
		)
	) {
		notes = notes.map( ( note ) =>
			note === firstPoint ? { ...note, images: [ photo, ...note.images ] } : note
		);
	}
	const all = toComposerSendAttachments( [
		...attachments,
		...notes.flatMap( ( note ) => note.images ),
	] );
	for ( const image of all.images ) {
		if ( notes.some( ( note ) => isAnnotationCapture( note, image.id ) ) )
			image.annotationCapture = true;
	}
	return buildAnnotationSubmission(
		text,
		all,
		notes.map(
			( {
				staged: _staged,
				batched: _batched,
				drawing: _drawing,
				capturedImageId: _captured,
				regionMarker: _regionMarker,
				images,
				...note
			} ) => ( { ...note, images: images.map( ( { id } ) => ( { id } ) ) } )
		)
	);
}

export function buildAnnotationSubmission(
	text: string,
	{ images, files }: ComposerSendAttachments,
	notes: VisualAnnotation[]
) {
	const noteImageIds = new Set(
		notes.flatMap( ( note ) => note.images.map( ( image ) => image.id ) )
	);
	const ordinaryImages = images.filter( ( image ) => ! noteImageIds.has( image.id ) );
	const message = text.trim();
	const visualAnnotations: StudioVisualAnnotationSummary[] = notes.map( ( note ) => ( {
		comment: note.comment.trim(),
		tag: note.tag,
		elementLabel: describeElement( note ),
		nearbyText: note.nearbyText?.trim() ? truncateText( note.nearbyText.trim(), 120 ) : undefined,
		...( note.images.length ? { imageIds: note.images.map( ( image ) => image.id ) } : {} ),
	} ) );
	if ( message || ordinaryImages.length ) {
		visualAnnotations.unshift( {
			comment: message,
			...( ordinaryImages.length ? { imageIds: ordinaryImages.map( ( image ) => image.id ) } : {} ),
		} );
	}
	if ( visualAnnotations.length > MAX_VISUAL_ANNOTATIONS ) {
		throw new Error(
			sprintf(
				/* translators: %d: maximum number of annotations in one message. */
				__(
					'You can send up to %d annotations at once. Send fewer annotations or send your message separately.'
				),
				MAX_VISUAL_ANNOTATIONS
			)
		);
	}
	validateStudioChatImages( images );
	validateStudioVisualAnnotations( visualAnnotations, images );
	return {
		prompt: [
			message,
			notes.length && notes.every( ( note ) => note.path?.startsWith( 'chat-image:' ) )
				? 'Annotations on a chat image. Points are fractions from the top left of the original image. Areas are in viewport pixels. Attachment numbers start at 1.\n' +
				  notes
						.map( ( note ) =>
							JSON.stringify( {
								image: note.path?.slice( 'chat-image:'.length ),
								comment: note.comment.trim(),
								kind: note.kind ?? 'point',
								point: note.kind ? undefined : note.point,
								area: note.kind ? note.documentRect : undefined,
								viewport: note.viewport,
								areas: note.regions?.map( ( { documentRect, viewport } ) => ( {
									documentRect,
									viewport,
								} ) ),
								attachedImages: note.images.map(
									( ref ) => images.findIndex( ( image ) => image.id === ref.id ) + 1
								),
							} )
						)
						.join( '\n' )
				: formatVisualAnnotationsPrompt( notes, images ),
		]
			.filter( Boolean )
			.join( '\n\n' ),
		options: {
			displayMessage:
				message ||
				sprintf(
					_n( '%d annotation submitted', '%d annotations submitted', notes.length ),
					notes.length
				),
			images,
			files,
			annotationDraft: { text: message, notes },
			visualAnnotations,
		},
	};
}

// The staged notes, as one attachment in the chat composer.
export function getAnnotationsAttachment( notes: PreviewAnnotation[] ): ComposerFileAttachment {
	const text = notes
		.map( ( note, index ) => {
			const images = note.images.length
				? sprintf(
						_n( '%d attached image', '%d attached images', note.images.length ),
						note.images.length
				  )
				: '';
			return `${ index + 1 }. ${ [ note.comment.trim(), images ].filter( Boolean ).join( '\n' ) }`;
		} )
		.join( '\n\n' );
	return {
		id: 'annotations',
		kind: 'file',
		name: sprintf( _n( '%d annotation', '%d annotations', notes.length ), notes.length ),
		path: '',
		size: new TextEncoder().encode( text ).byteLength,
		preview: { kind: 'text', text },
	};
}

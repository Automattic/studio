import {
	getLocalMediaPath,
	getMediaAltText,
	getNewChatOffer,
	getSafeMediaUrl,
	type StudioChatArtifactWidgetDraft,
} from '@studio/agent/protocol/chat-artifacts';
import { __ } from '@wordpress/i18n';
import type { StudioChatAttachmentSummary } from '@studio/agent/protocol/sessions/entry-types';
import type { GalleryImage } from './preview';

// Both the transcript and version history use the offset of the first
// consecutive image, including after a file chip or a new-chat offer.
function groupImages< T >( items: T[], toImage: ( item: T ) => GalleryImage | undefined ) {
	const rows: ( { index: number; images: GalleryImage[] } | { index: number; item: T } )[] = [];
	items.forEach( ( item, index ) => {
		const image = toImage( item );
		const last = rows.at( -1 );
		if ( ! image ) rows.push( { index, item } );
		else if ( last && 'images' in last && ! image.wide && ! last.images[ 0 ].wide )
			last.images.push( image );
		else rows.push( { index, images: [ image ] } );
	} );
	return rows;
}

export function attachmentRows( attachments: StudioChatAttachmentSummary[] ) {
	return groupImages( attachments, ( file ) =>
		file.kind === 'image' && file.previewDataUrl
			? {
					name: file.name,
					label: file.name,
					src: file.previewDataUrl,
					annotationCapture: file.annotationCapture,
			  }
			: undefined
	);
}

export function artifactRows( widgets: StudioChatArtifactWidgetDraft[] ) {
	return groupImages( widgets, ( widget ) => {
		if ( getNewChatOffer( widget ) ) return;
		const label = getMediaAltText( widget, __( 'Image' ) );
		const { galleryParent, galleryTurn } = widget.widgetProps;
		const parent =
			typeof galleryParent === 'string' && typeof galleryTurn === 'string'
				? galleryParent
				: undefined;
		return {
			image: getLocalMediaPath( widget ),
			src: getSafeMediaUrl( widget ),
			label,
			wide: widget.widgetProps.layout === 'chart',
			name: parent ? label : undefined,
			parent,
		};
	} );
}

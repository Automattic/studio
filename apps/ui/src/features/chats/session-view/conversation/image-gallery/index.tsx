import { Badge, Button } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { ImageViewer, useGalleryImage, type GalleryImage } from './viewer';
import styles from './style.module.css';

export type { GalleryImage };

function Preview( { item }: { item: GalleryImage } ) {
	const { src, filename, onError, status } = useGalleryImage( item );
	return src ? (
		<img
			src={ src }
			alt={ item.label }
			decoding="async"
			loading="lazy"
			onError={ onError }
			{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
		/>
	) : (
		<span role="status">{ status }</span>
	);
}

export function ImageGallery( {
	images,
	compact = false,
	inline = false,
	sourceId,
}: {
	images: GalleryImage[];
	compact?: boolean;
	inline?: boolean;
	sourceId?: string;
} ) {
	const multiple = images.length > 1;
	const [ viewing, setViewing ] = useState< number | null >( null );

	return (
		<div
			className={ styles.gallery }
			data-compact={ compact || undefined }
			data-inline={ inline || undefined }
			data-multiple={ multiple || undefined }
		>
			<Button
				variant="unstyled"
				className={ styles.stack }
				aria-haspopup="dialog"
				aria-label={
					multiple
						? sprintf(
								/* translators: %d: number of images in the message. */
								__( 'View %d images' ),
								images.length
						  )
						: sprintf(
								/* translators: %s: name or description of the image. */
								__( 'View %s larger' ),
								images[ 0 ].label
						  )
				}
				onClick={ () => setViewing( 0 ) }
			>
				{ images.map( ( item, i ) => (
					<span
						key={ i }
						className={ styles.card }
						data-message-id={ sourceId ? sourceId + '-' + i : undefined }
					>
						<Preview item={ item } />
						{ i === 0 && multiple && ! inline && (
							<Badge size="count" className={ styles.count }>
								{ images.length }
							</Badge>
						) }
					</span>
				) ) }
			</Button>
			<ImageViewer kind="image" options={ images } index={ viewing } onIndexChange={ setViewing } />
		</div>
	);
}

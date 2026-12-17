import { __ } from '@wordpress/i18n';
import { useState } from 'react';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import styles from './style.module.css';

export type GalleryImage = {
	label: string;
	image?: string | null;
	src?: string | null;
	name?: string;
};

function Preview( { item }: { item: GalleryImage } ) {
	const query = useLocalMediaDataUrl( item.image ?? null );
	const src = item.src ?? query.data;
	const filename = src?.startsWith( 'data:' )
		? item.name ?? getImageFilename( src, item.image )
		: null;
	const [ failed, setFailed ] = useState< string >();
	return src && src !== failed ? (
		<img
			src={ src }
			alt={ item.label }
			decoding="async"
			loading="lazy"
			onError={ () => setFailed( src ) }
			{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename, tabIndex: 0 } : {} ) }
		/>
	) : (
		<span role="status">
			{ query.isFetching ? __( 'Loading image…' ) : __( 'Image could not load' ) }
		</span>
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

	return (
		<div
			className={ styles.gallery }
			data-compact={ compact || undefined }
			data-inline={ inline || undefined }
			data-multiple={ multiple || undefined }
		>
			<div className={ styles.stack }>
				{ images.map( ( item, i ) => (
					<span
						key={ i }
						className={ styles.card }
						data-message-id={ sourceId ? sourceId + '-' + i : undefined }
					>
						<Preview item={ item } />
					</span>
				) ) }
			</div>
		</div>
	);
}

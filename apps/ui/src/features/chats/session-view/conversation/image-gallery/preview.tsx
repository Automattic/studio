import { __ } from '@wordpress/i18n';
import { useState } from 'react';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';

export type GalleryImage = {
	entryId?: string;
	annotationCapture?: boolean;
	parent?: string;
	origin?: number;
	label: string;
	image?: string | null;
	src?: string | null;
	remote?: boolean;
	name?: string;
};

export function useImage( item?: GalleryImage ) {
	const query = useLocalMediaDataUrl( item?.image ?? null );
	const src = item?.src ?? query.data;
	const filename = src?.startsWith( 'data:' )
		? item?.name ?? getImageFilename( src, item?.image )
		: null;
	const [ failed, setFailed ] = useState< string >();
	return { src: src !== failed ? src : undefined, filename, loading: query.isFetching, setFailed };
}

export function Preview( {
	item,
	interactive = false,
}: {
	item: GalleryImage;
	interactive?: boolean;
} ) {
	const { src, filename, loading, setFailed } = useImage( item );
	return src ? (
		<img
			crossOrigin={ item.remote ? 'anonymous' : undefined }
			referrerPolicy={ item.remote ? 'no-referrer' : undefined }
			src={ src }
			alt={ item.label }
			decoding="async"
			loading="lazy"
			onError={ () => setFailed( src ) }
			{ ...( filename
				? { [ SAVE_IMAGE_ATTRIBUTE ]: filename, tabIndex: interactive ? undefined : 0 }
				: {} ) }
		/>
	) : (
		<span role="status">{ loading ? __( 'Loading image…' ) : __( 'Image could not load' ) }</span>
	);
}

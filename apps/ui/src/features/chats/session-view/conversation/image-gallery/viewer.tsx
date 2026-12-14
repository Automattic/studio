import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDismissButton,
	IconButton,
} from '@studio/ds';
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from '@studio/ds/icons';
import { __, isRTL } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useRef, useState } from 'react';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE, saveImage } from '@/features/chats/save-image';
import styles from './style.module.css';

export type GalleryImage = {
	label: string;
	image?: string | null;
	src?: string | null;
	name?: string;
};

export function useGalleryImage( item?: GalleryImage ) {
	const query = useLocalMediaDataUrl( item?.image ?? null );
	const source = item?.src ?? query.data;
	const [ failed, setFailed ] = useState< string >();
	const src = source === failed ? undefined : source;
	const filename = src?.startsWith( 'data:' )
		? item?.name ?? getImageFilename( src, item?.image )
		: null;
	return {
		src,
		filename,
		onError: () => setFailed( source ?? undefined ),
		status: query.isFetching ? __( 'Loading image…' ) : __( 'Image could not load' ),
	};
}

export function ImageViewer( {
	kind,
	options,
	index,
	onIndexChange,
	onChoose,
}: {
	kind: 'image' | 'option';
	options: GalleryImage[];
	index: number | null;
	onIndexChange: ( index: number | null ) => void;
	onChoose?: ( label: string ) => void;
} ) {
	const option = index === null ? undefined : options[ index ];
	const close = useRef< HTMLButtonElement >( null );
	const { src, filename, onError, status } = useGalleryImage( option );
	const multiple = options.length > 1;
	const step = ( delta: number ) =>
		index !== null && onIndexChange( ( index + delta + options.length ) % options.length );
	const previousIcon = isRTL() ? <ChevronRightIcon /> : <ChevronLeftIcon />;
	const nextIcon = isRTL() ? <ChevronLeftIcon /> : <ChevronRightIcon />;

	return (
		<Dialog
			open={ option !== undefined }
			onOpenChange={ ( open ) => ! open && onIndexChange( null ) }
		>
			<DialogContent
				className={ styles.viewerPopup }
				initialFocus={ close }
				aria-label={ option?.label }
				onKeyDown={ ( event ) => {
					if ( multiple && ( event.key === 'ArrowLeft' || event.key === 'ArrowRight' ) ) {
						event.preventDefault();
						step( ( event.key === 'ArrowRight' ) !== isRTL() ? 1 : -1 );
					}
				} }
			>
				{ src ? (
					<span className={ styles.viewerArtwork }>
						<img
							className={ styles.viewerImage }
							src={ src }
							alt={ option?.label }
							onError={ onError }
							{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
						/>
					</span>
				) : option ? (
					<span role="status" className={ styles.viewerStatus }>
						{ status }
					</span>
				) : null }
				<span className={ styles.viewerTools }>
					{ src && filename ? (
						<IconButton
							variant="muted-ghost"
							size="compact"
							icon={ <DownloadIcon /> }
							label={ __( 'Save image' ) }
							onClick={ () => saveImage( src, filename ) }
						/>
					) : null }
					<DialogClose ref={ close } render={ <DialogDismissButton size="compact" /> } />
				</span>
				{ multiple && (
					<>
						<IconButton
							className={ clsx( styles.viewerStep, styles.viewerPrevious ) }
							size="compact"
							icon={ previousIcon }
							label={ kind === 'option' ? __( 'Previous option' ) : __( 'Previous image' ) }
							onClick={ () => step( -1 ) }
						/>
						<IconButton
							className={ clsx( styles.viewerStep, styles.viewerNext ) }
							size="compact"
							icon={ nextIcon }
							label={ kind === 'option' ? __( 'Next option' ) : __( 'Next image' ) }
							onClick={ () => step( 1 ) }
						/>
					</>
				) }
				{ option && src && onChoose ? (
					<Button
						className={ styles.viewerChoose }
						variant="accent"
						onClick={ () => {
							onIndexChange( null );
							onChoose( option.label );
						} }
					>
						{ __( 'Choose' ) }
					</Button>
				) : null }
			</DialogContent>
		</Dialog>
	);
}

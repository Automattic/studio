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

import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE, saveImage } from '@/features/chats/save-image';
import styles from './style.module.css';

export function QuestionOptionViewer( {
	options,
	index,
	onIndexChange,
	onChoose,
}: {
	options: Array< { label: string; description: string; image?: string } >;
	index: number | null;
	onIndexChange: ( index: number | null ) => void;
	onChoose?: ( label: string ) => void;
} ) {
	const option = index === null ? undefined : options[ index ];
	const localFileQuery = useLocalMediaDataUrl( option?.image ?? null );
	const src = localFileQuery.data;
	const filename = src ? getImageFilename( src, option?.image ) : null;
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
				className={ styles.questionOptionZoomPopup }
				aria-label={ option?.label }
				onKeyDown={ ( event ) => {
					if ( event.key === 'ArrowLeft' || event.key === 'ArrowRight' ) {
						event.preventDefault();
						step( ( event.key === 'ArrowRight' ) !== isRTL() ? 1 : -1 );
					}
				} }
			>
				{ src && filename ? (
					<span className={ styles.questionOptionZoomArtwork }>
						<img
							className={ styles.questionOptionZoomImage }
							src={ src }
							alt={ option?.label }
							{ ...{ [ SAVE_IMAGE_ATTRIBUTE ]: filename } }
						/>
					</span>
				) : null }
				<span className={ styles.questionOptionZoomTools }>
					{ src && filename ? (
						<IconButton
							variant="muted-ghost"
							size="compact"
							icon={ <DownloadIcon /> }
							label={ __( 'Save image' ) }
							onClick={ () => saveImage( src, filename ) }
						/>
					) : null }
					<DialogClose render={ <DialogDismissButton size="compact" /> } />
				</span>
				<IconButton
					className={ clsx( styles.questionOptionZoomStep, styles.questionOptionZoomPrevious ) }
					size="compact"
					icon={ previousIcon }
					label={ __( 'Previous option' ) }
					onClick={ () => step( -1 ) }
				/>
				<IconButton
					className={ clsx( styles.questionOptionZoomStep, styles.questionOptionZoomNext ) }
					size="compact"
					icon={ nextIcon }
					label={ __( 'Next option' ) }
					onClick={ () => step( 1 ) }
				/>
				{ option && onChoose ? (
					<Button
						className={ styles.questionOptionZoomChoose }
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

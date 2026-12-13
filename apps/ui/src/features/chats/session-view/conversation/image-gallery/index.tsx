import { STUDIO_CHAT_MAX_IMAGE_BYTES } from '@studio/agent/protocol/chat-images';
import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDismissButton,
	IconButton,
} from '@studio/ds';
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, ReplyIcon } from '@studio/ds/icons';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { readDroppedDataImage } from '@/data/browser-image-drop';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE, saveImage } from '@/features/chats/save-image';
import styles from './style.module.css';

export type GalleryImage = {
	label: string;
	image?: string | null;
	src?: string | null;
	name?: string;
};
type Reply = ( index: number, label: string, file?: File ) => void;

function useImage( item?: GalleryImage ) {
	const query = useLocalMediaDataUrl( item?.image ?? null );
	const src = item?.src ?? query.data;
	const filename = src?.startsWith( 'data:' )
		? item?.name ?? getImageFilename( src, item?.image )
		: null;
	return { src, filename, loading: query.isFetching };
}

function Preview( { item }: { item: GalleryImage } ) {
	const { src, filename, loading } = useImage( item );
	const [ failed, setFailed ] = useState< string >();
	return src && src !== failed ? (
		<img
			src={ src }
			alt={ item.label }
			decoding="async"
			loading="lazy"
			onError={ () => setFailed( src ) }
			{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
		/>
	) : (
		<span role="status">{ loading ? __( 'Loading image…' ) : __( 'Image could not load' ) }</span>
	);
}

export function ImageGallery( {
	images,
	compact = false,
	inline = false,
	onReply,
	sourceId,
}: {
	images: GalleryImage[];
	compact?: boolean;
	inline?: boolean;
	onReply?: Reply;
	sourceId?: string;
} ) {
	const [ index, setIndex ] = useState< number | null >( null );
	const multiple = images.length > 1;
	const sourceIndex = useRef( 0 );
	return (
		<div
			className={ styles.gallery }
			data-compact={ compact || undefined }
			data-inline={ inline || undefined }
			data-multiple={ multiple || undefined }
		>
			<button
				type="button"
				className={ styles.stack }
				aria-label={
					multiple
						? sprintf(
								// translators: %d is the number of images in a message.
								__( 'View %d images' ),
								images.length
						  )
						: sprintf(
								// translators: %s is the description of an image.
								__( 'View image: %s' ),
								images[ 0 ].label
						  )
				}
				onClick={ () => setIndex( Math.min( sourceIndex.current, images.length - 1 ) ) }
			>
				{ images.map( ( item, i ) => (
					<span
						key={ i }
						className={ styles.card }
						onFocus={ () => {
							sourceIndex.current = i;
						} }
						data-message-id={ sourceId ? sourceId + '-' + i : undefined }
					>
						<Preview item={ item } />
					</span>
				) ) }
			</button>
			<ImageViewer
				options={ images }
				index={ index }
				onIndexChange={ setIndex }
				onReply={ onReply }
			/>
		</div>
	);
}

export function ImageViewer( {
	options,
	index,
	onIndexChange,
	onChoose,
	showLabel,
	onReply,
}: {
	options: GalleryImage[];
	index: number | null;
	onIndexChange: ( index: number | null ) => void;
	onChoose?: ( label: string ) => void;
	showLabel?: boolean;
	onReply?: Reply;
} ) {
	const item = index === null ? undefined : options[ index ];
	const { src, filename, loading } = useImage( item );
	const close = useRef< HTMLButtonElement >( null );
	const artwork = useRef< HTMLDivElement >( null );
	const [ zoom, setZoom ] = useState< { x: number; y: number; width: number } | null >( null );
	useLayoutEffect( () => {
		const frame = artwork.current;
		if ( ! zoom || ! frame ) return;
		frame.scrollLeft = zoom.x * frame.scrollWidth - frame.clientWidth / 2;
		frame.scrollTop = zoom.y * frame.scrollHeight - frame.clientHeight / 2;
	}, [ zoom ] );
	const [ failed, setFailed ] = useState< string >();
	const start = useRef< { x: number; y: number } | null >( null );
	const multiple = options.length > 1;
	const change = ( next: number | null ) => {
		setZoom( null );
		onIndexChange( next );
	};
	const step = ( delta: number ) =>
		index !== null && multiple && change( ( index + delta + options.length ) % options.length );
	const ready = src && src !== failed;
	const canAttach =
		ready &&
		filename &&
		src.length - src.indexOf( ',' ) - 1 <= Math.ceil( STUDIO_CHAT_MAX_IMAGE_BYTES / 3 ) * 4 &&
		/^data:image\/(png|jpeg|webp|gif);base64,/i.test( src );
	return (
		<Dialog open={ !! item } onOpenChange={ ( open ) => ! open && change( null ) }>
			<DialogContent
				className={ styles.viewer }
				initialFocus={ close }
				aria-label={ item?.label }
				onKeyDown={ ( event ) => {
					if ( multiple && ( event.key === 'ArrowLeft' || event.key === 'ArrowRight' ) ) {
						event.preventDefault();
						step( ( event.key === 'ArrowRight' ) !== isRTL() ? 1 : -1 );
					}
				} }
			>
				<div className={ styles.tools }>
					{ showLabel && <span className={ styles.name }>{ item?.label }</span> }
					{ item && onChoose && (
						<Button
							variant="accent"
							onClick={ () => {
								change( null );
								onChoose( item.label );
							} }
						>
							{ __( 'Choose' ) }
						</Button>
					) }
					{ item && index !== null && onReply && (
						<IconButton
							variant="muted-ghost"
							icon={ <ReplyIcon /> }
							tooltipSide="bottom"
							label={ canAttach ? __( 'Reply with image' ) : __( 'Reply with text only' ) }
							onClick={ () => {
								const blob = canAttach ? readDroppedDataImage( src ) : null;
								change( null );
								onReply(
									index,
									item.label,
									blob instanceof Blob && filename
										? new File( [ blob ], filename, { type: blob.type } )
										: undefined
								);
							} }
						/>
					) }
					{ ready && filename && (
						<IconButton
							variant="muted-ghost"
							tooltipSide="bottom"
							icon={ <DownloadIcon /> }
							label={ __( 'Save image' ) }
							onClick={ () => saveImage( src, filename ) }
						/>
					) }
					<DialogClose ref={ close } render={ <DialogDismissButton /> } />
				</div>
				<div
					key={ index }
					ref={ artwork }
					className={ styles.artwork }
					data-zoom={ zoom ? true : undefined }
					onPointerDown={ ( e ) => {
						if ( zoom || ! e.isPrimary || e.button !== 0 ) return;
						start.current = { x: e.clientX, y: e.clientY };
						if ( e.target instanceof HTMLElement ) e.target.setPointerCapture?.( e.pointerId );
					} }
					onPointerCancel={ () => {
						start.current = null;
					} }
					onPointerUp={ ( e ) => {
						const origin = start.current;
						start.current = null;
						if ( ! origin ) return;
						const dx = origin.x - e.clientX;
						const dy = origin.y - e.clientY;
						if ( Math.abs( dx ) > 55 && Math.abs( dx ) > Math.abs( dy ) ) {
							step( dx > 0 !== isRTL() ? 1 : -1 );
						} else if ( e.target === e.currentTarget && Math.hypot( dx, dy ) < 5 ) {
							change( null );
						}
					} }
				>
					{ ready ? (
						<Button
							variant="unstyled"
							className={ styles.photo }
							aria-label={ zoom ? __( 'Zoom out' ) : __( 'Zoom in' ) }
							style={ zoom ? { width: zoom.width } : undefined }
							onClick={ ( event ) => {
								if ( zoom ) {
									setZoom( null );
									return;
								}
								const rect = event.currentTarget.getBoundingClientRect();
								setZoom( {
									x: event.detail ? ( event.clientX - rect.left ) / rect.width : 0.5,
									y: event.detail ? ( event.clientY - rect.top ) / rect.height : 0.5,
									width: rect.width * 2,
								} );
							} }
						>
							<img
								draggable={ false }
								src={ src }
								alt={ item?.label }
								onError={ () => setFailed( src ) }
								{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
							/>
						</Button>
					) : (
						<span role="status">
							{ loading ? __( 'Loading image…' ) : __( 'Image could not load' ) }
						</span>
					) }
				</div>
				{ multiple && (
					<div className={ styles.navigation }>
						<IconButton
							variant="muted-ghost"
							icon={ isRTL() ? <ChevronRightIcon /> : <ChevronLeftIcon /> }
							label={ onChoose ? __( 'Previous option' ) : __( 'Previous image' ) }
							onClick={ () => step( -1 ) }
						/>
						<span aria-live="polite">
							{ ( index ?? 0 ) + 1 } / { options.length }
						</span>
						<IconButton
							variant="muted-ghost"
							icon={ isRTL() ? <ChevronLeftIcon /> : <ChevronRightIcon /> }
							label={ onChoose ? __( 'Next option' ) : __( 'Next image' ) }
							onClick={ () => step( 1 ) }
						/>
					</div>
				) }
			</DialogContent>
		</Dialog>
	);
}

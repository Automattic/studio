import { GalleryHistoryContext } from './versions';
import { useLoadLocalMedia } from '@/data/queries/use-local-media';
import { Button } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Preview, type GalleryImage } from './preview';
import { ImageViewer } from './viewer';
import styles from './style.module.css';
export type { GalleryImage } from './preview';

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

	const expandable = images.length > 0 && ! inline;
	const cards = images.map( ( item, i ) => (
		<span
			key={ i }
			className={ styles.card }
			data-message-id={ sourceId ? sourceId + '-' + i : undefined }
		>
			<Preview item={ item } interactive={ expandable } />
		</span>
	) );

	return (
		<div
			className={ clsx( styles.gallery, compact && multiple && styles.compactStack ) }
			data-compact={ compact || undefined }
			data-inline={ inline || undefined }
			data-wide={ images.length === 1 && images[ 0 ].wide ? true : undefined }
			data-multiple={ multiple || undefined }
		>
			{ expandable ? (
				<GalleryStack images={ images } sourceId={ sourceId }>
					{ cards }
				</GalleryStack>
			) : (
				<div className={ styles.stack }>{ cards }</div>
			) }
		</div>
	);
}

function GalleryStack( {
	images,
	children,
	sourceId,
}: {
	images: GalleryImage[];
	children: ReactNode;
	sourceId?: string;
} ) {
	const stack = useRef< HTMLButtonElement >( null );
	const [ open, setOpen ] = useState( false );
	const single = images.length === 1;
	const history = useContext( GalleryHistoryContext );
	const group = sourceId ? history?.get( sourceId ) : undefined;
	const linked = group?.some( ( item ) => item.parent ) ? group : undefined;
	const photos = linked ?? images;
	const idAt = useCallback(
		( index: number ) => photos[ index ]?.entryId ?? ( sourceId ?? '' ) + '-' + index,
		[ photos, sourceId ]
	);
	const [ selection, setSelection ] = useState< string | null >( null );
	const selected =
		selection === null
			? null
			: Math.max(
					0,
					photos.findIndex( ( _, i ) => idAt( i ) === selection )
			  );
	const setSelected = useCallback(
		( index: number | null ) => setSelection( index === null ? null : idAt( index ) ),
		[ idAt ]
	);
	const load = useLoadLocalMedia();
	const known = useRef( new Set< string >() );
	const ticket = useRef( 0 );
	useLayoutEffect( () => {
		const previous = known.current;
		known.current = new Set( photos.map( ( _, i ) => idAt( i ) ) );
		const result = linked?.find(
			( item ) => item.parent === selection && item.entryId && ! previous.has( item.entryId )
		);
		if ( ! open || ! selection || ! result?.entryId ) return;
		const request = ++ticket.current;
		const id = result.entryId;
		async function showWhenReady( image: GalleryImage ) {
			const src = image.src ?? ( image.image && ( await load( image.image ) ) );
			if ( ! src ) return;
			const preview = new Image();
			preview.src = src;
			await preview.decode();
			if ( request === ticket.current )
				setSelection( ( current ) => ( current === selection ? id : current ) );
		}
		// A failed decode leaves the current photo visible and the new tile retryable.
		void showWhenReady( result ).catch( () => undefined );
	}, [ photos, linked, open, selection, idAt, load ] );

	return (
		<>
			<Button
				variant="unstyled"
				ref={ stack }
				className={ styles.stack }
				aria-haspopup="dialog"
				aria-label={
					single
						? sprintf( __( 'View %s' ), images[ 0 ].label )
						: sprintf( __( 'Open gallery of %d images' ), images.length )
				}
				aria-expanded={ open }
				onClick={ () => {
					ticket.current++;
					setSelection( single ? ( sourceId ?? '' ) + '-0' : null );
					setOpen( true );
				} }
			>
				{ children }
			</Button>
			<ImageViewer
				images={ photos }
				open={ open }
				index={ selected }
				stack={ stack }
				sourceId={ sourceId }
				onIndexChange={ setSelected }
				onClose={ () => setOpen( false ) }
			/>
		</>
	);
}

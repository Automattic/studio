import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDismissButton,
	IconButton,
	TooltipPortalContainer,
} from '@studio/ds';
import { useReducedMotion } from '@studio/ds/hooks';
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, XIcon } from '@studio/ds/icons';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type RefObject,
} from 'react';
import { contextImage } from '@/data/image-reply';
import { useInlineEndControlsInset } from '@/data/host/use-window-controls-inset';
import { saveImage, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { useLoadLocalMedia } from '@/data/queries/use-local-media';
import { downloadGallery } from './download';
import {
	escapeAnnotations,
	editAnnotation,
	isBatchedAnnotation,
	subscribeAnnotationReview,
	discardAnnotations,
	getSiteAnnotations,
	isAnnotationsBusy,
	setAnnotating,
	useSiteAnnotations,
} from '@/features/annotations';
import { GalleryComposerContext } from './composer-context';
import { AnnotateButton } from '@/features/sites';
import { PhotoAnnotations } from './photo-annotations';
import { GalleryComposer } from './gallery-composer';
import { usePhotoZoom } from './use-photo-zoom';
import { animateFrom, currentPose, spreadImages, tileFrame, type TileFrame } from './motion';
import { Preview, useImage, type GalleryImage } from './preview';
import styles from './style.module.css';

type ViewerProps = {
	images: GalleryImage[];
	open: boolean;
	index: number | null;
	onIndexChange: ( index: number | null ) => void;
	onClose: () => void;
	onChoose?: ( label: string ) => void;
	sourceId?: string;
	stack?: RefObject< HTMLButtonElement | null >;
};

export function ImageViewer( props: ViewerProps ) {
	const { images, open, index, onIndexChange, onClose, stack } = props;
	const key = useId();
	const zoom = usePhotoZoom();
	const scopeFor = ( i: number ) =>
		`gallery:${ key }:${
			images[ i ]?.entryId ?? ( props.sourceId ? props.sourceId + '-' + i : i )
		}`;
	const scope = stack && index !== null ? scopeFor( index ) : undefined;
	const { active } = useSiteAnnotations( scope );
	useEffect( () => {
		if ( ! scope || ! open ) return;
		return subscribeAnnotationReview( scope, ( id ) => {
			if ( editAnnotation( scope, id ) ) setAnnotating( scope, true );
		} );
	}, [ scope, open ] );
	const scopes = useRef( new Set< string >() );
	useEffect( () => {
		if ( scope ) scopes.current.add( scope );
	}, [ scope ] );
	useEffect( () => {
		const visited = scopes.current;
		return () => {
			for ( const id of visited ) {
				const state = getSiteAnnotations( id );
				if ( state.active || state.notes.length ) discardAnnotations( id );
			}
			visited.clear();
		};
	}, [] );
	const canGoBack = stack && images.length > 1 && index !== null;
	const grid = useRef< HTMLDivElement >( null );

	const [ returning, setReturning ] = useState( false );

	function selectPhoto( next: number ) {
		if ( next === index ) return;
		if ( active && scope ) {
			if ( isAnnotationsBusy( getSiteAnnotations( scope ) ) ) return;
			setAnnotating( scope, false );
			setAnnotating( scopeFor( next ), true );
		}
		onIndexChange( next );
	}

	function step( delta: number ) {
		setReturning( false );
		if ( index !== null ) {
			selectPhoto( ( index + delta + images.length ) % images.length );
			return;
		}
		const tiles = Array.from( grid.current?.children ?? [] );
		const current = tiles.findIndex( ( tile ) => tile === document.activeElement );
		const next = tiles[ current === -1 ? 0 : ( current + delta + tiles.length ) % tiles.length ];
		if ( next instanceof HTMLElement ) next.focus();
	}

	return (
		<Dialog
			open={ open }
			onOpenChangeComplete={ ( next ) => {
				if ( ! next ) setReturning( false );
			} }
			onOpenChange={ ( next, details ) => {
				if ( next ) return;
				if ( scope && active ) {
					details.cancel();
					escapeAnnotations( scope );
					return;
				}
				if ( details.reason === 'escape-key' && zoom.zoomed ) {
					details.cancel();
					zoom.fit();
				} else if ( canGoBack && ! returning && details.reason === 'escape-key' ) {
					details.cancel();
					setReturning( true );
				} else onClose();
			} }
		>
			<DialogContent
				className={ clsx( styles.popup, stack && styles.galleryPopup ) }
				backdrop={ stack ? 'solid' : 'dimmed' }
				data-preserve-window-drag={ stack ? '' : undefined }
				backdropMotion={ stack ? 'fade' : 'none' }
				aria-label={ index === null ? __( 'Image gallery' ) : images[ index ]?.label }
				finalFocus={ stack }
				onClick={ ( event ) => {
					if (
						stack &&
						! active &&
						( event.target === event.currentTarget ||
							( event.target as Element ).classList.contains( styles.scroller ) )
					)
						onClose();
				} }
				onKeyDown={ ( event ) => {
					if (
						( active && ! ( event.target as Element ).closest( `.${ styles.thumbnails }` ) ) ||
						event.defaultPrevented ||
						( event.target as Element ).closest(
							'[data-chat-composer], [contenteditable], input, textarea'
						)
					)
						return;
					if ( event.key === 'ArrowLeft' || event.key === 'ArrowRight' ) {
						event.preventDefault();
						step( ( event.key === 'ArrowRight' ) !== isRTL() ? 1 : -1 );
					}
				} }
			>
				<TooltipPortalContainer.Provider value={ undefined }>
					<ViewerBody
						{ ...props }
						zoom={ zoom }
						grid={ grid }
						scope={ scope }
						step={ step }
						selectPhoto={ selectPhoto }
						returning={ returning }
						setReturning={ setReturning }
					/>
				</TooltipPortalContainer.Provider>
			</DialogContent>
		</Dialog>
	);
}

function ViewerBody( {
	images,
	open,
	index,
	onIndexChange,
	onClose,
	onChoose,
	sourceId,
	scope,
	zoom,
	stack,
	grid,
	step,
	selectPhoto,
	returning,
	setReturning,
}: ViewerProps & {
	scope?: string;
	zoom: ReturnType< typeof usePhotoZoom >;
	returning: boolean;
	setReturning: ( value: boolean ) => void;
	grid: RefObject< HTMLDivElement | null >;
	step: ( delta: number ) => void;
	selectPhoto: ( next: number ) => void;
} ) {
	const dock = useContext( GalleryComposerContext );
	const annotations = useSiteAnnotations( scope );
	const annotating = annotations.active;
	const item = index === null ? undefined : images[ index ];
	const { src, filename, loading, setFailed } = useImage( item );
	const entryId =
		item?.entryId ?? ( sourceId && index !== null ? sourceId + '-' + index : undefined );
	const hasComposer = stack && !! dock;
	const photo = useMemo(
		() =>
			hasComposer ? contextImage( entryId, src, filename, item?.annotationCapture ) : undefined,
		[ hasComposer, entryId, src, filename, item?.annotationCapture ]
	);
	useLayoutEffect( () => {
		if ( scope && annotating && ! loading && ! photo ) setAnnotating( scope, false );
	}, [ scope, annotating, loading, photo ] );
	const { artwork, canZoom, measure, fit } = zoom;
	useLayoutEffect( () => {
		const button = artwork.current;
		if ( ! button ) return;
		fit();
		measure();
		const observer = new ResizeObserver( measure );
		observer.observe( button );
		return () => observer.disconnect();
	}, [ artwork, fit, index, measure, src ] );
	useLayoutEffect( () => {
		if ( annotating ) fit();
	}, [ annotating, fit ] );
	const tiles = useRef( new Map< Element, TileFrame >() );
	const pendingTile = useRef< HTMLElement | null >( null );
	const interrupted = useRef< Keyframe | undefined >( undefined );
	const previous = useRef< number | null | undefined >( undefined );
	const reduced = useReducedMotion();
	const hasGrid = stack && images.length > 1;
	const folding = hasGrid && index !== null && ( ! open || returning );

	const controlsInset = useInlineEndControlsInset();
	const title =
		item?.name ||
		item?.image?.split( /[\\/]/ ).pop() ||
		( item?.src?.startsWith( 'http' ) && item.src.split( /[?#]/ )[ 0 ].split( '/' ).pop() );
	const back = <ChevronLeftIcon />;
	const forward = <ChevronRightIcon />;

	useLayoutEffect( () => {
		const source = stack?.current;
		if ( ! source ) return;
		source.setAttribute( 'data-viewing', '' );
		return () => {
			source.removeAttribute( 'data-viewing' );
			previous.current = undefined;
		};
	}, [ stack ] );

	useLayoutEffect( () => {
		pendingTile.current = null;
		const target = artwork.current;
		function stopZoom( animation?: Animation ) {
			if ( target && animation?.playState === 'running' ) {
				interrupted.current = currentPose( target );
			}
			animation?.cancel();
		}
		const frames = tiles.current;
		tiles.current = new Map();
		const crop = ! open || folding ? fit( 'capture' ) : undefined;
		const start = crop ?? interrupted.current;
		interrupted.current = undefined;
		const last = previous.current;
		previous.current = index;
		if ( ! stack?.current ) return;
		if ( open && last === null && index !== null )
			artwork.current?.focus( { preventScroll: true } );
		if ( index === null && grid.current ) {
			if ( last != null && open ) {
				const tile = grid.current.children[ last ];
				if ( tile instanceof HTMLElement ) tile.focus();
				return;
			}
			if ( ! reduced ) {
				tiles.current = frames;
				return spreadImages( stack.current, grid.current, open, frames );
			}
		}
		if ( folding && index !== null && grid.current && artwork.current ) {
			const tile = grid.current.children[ index ];
			const finish = () => {
				setReturning( false );
				onIndexChange( null );
			};
			if ( reduced || ! ( tile instanceof HTMLElement ) || ! artwork.current.animate ) {
				if ( open ) finish();
				return;
			}
			tile.scrollIntoView( { block: 'nearest', behavior: 'instant' } );
			if ( ! open ) {
				return spreadImages( stack.current, grid.current, false, frames, {
					index,
					artwork: artwork.current,
					interrupted: start,
				} );
			}
			const shrink = animateFrom( artwork.current, tile, {
				reverse: true,
				interrupted: start,
			} );
			if ( ! shrink ) {
				finish();
				return;
			}
			shrink.onfinish = finish;
			return () => {
				shrink.onfinish = null;
				stopZoom( shrink );
			};
		}
		if ( index === null || ! artwork.current || reduced || ( open && last != null ) ) return;
		const origin =
			last === null && open
				? grid.current?.children[ index ]
				: stack.current.children[
						Math.min( item?.origin ?? index, stack.current.children.length - 1 )
				  ];
		if ( origin instanceof HTMLElement ) {
			const animation = animateFrom( artwork.current, origin, {
				reverse: ! open,
				sourceFrame: frames.get( origin ),
				interrupted: start,
			} );
			return () => stopZoom( animation );
		}
	}, [
		grid,
		index,
		open,
		reduced,
		stack,
		item?.origin,
		folding,
		onIndexChange,
		setReturning,
		artwork,
		fit,
	] );

	function selectTile( tile: HTMLElement, selection: number ) {
		pendingTile.current = tile;
		const select = () => {
			if ( pendingTile.current !== tile || ! tile.isConnected || grid.current?.inert ) return;
			pendingTile.current = null;
			// Read the visible crop before changing scroll, focus or grid visibility.
			tiles.current.set( tile, tileFrame( tile ) );
			onIndexChange( selection );
		};
		const img = tile.querySelector( 'img' );
		if ( img?.decode && ! img.complete ) {
			img.loading = 'eager';
			void img.decode().then( select, select );
		} else select();
	}

	const image = src ? (
		<img
			className={ styles.image }
			crossOrigin={ item?.remote ? 'anonymous' : undefined }
			referrerPolicy={ item?.remote ? 'no-referrer' : undefined }
			src={ src }
			alt={ item?.label }
			onLoad={ measure }
			onError={ () => setFailed( src ) }
			{ ...( filename ? { [ SAVE_IMAGE_ATTRIBUTE ]: filename } : {} ) }
		/>
	) : (
		<span className={ styles.status } role="status">
			{ loading ? __( 'Loading image…' ) : __( 'Image could not load' ) }
		</span>
	);
	return (
		<>
			<div className={ stack ? styles.canvas : styles.option }>
				{ hasGrid && (
					<div className={ styles.scroller }>
						<div
							ref={ grid }
							className={ styles.grid }
							inert={ index !== null }
							data-returning={ ( ! reduced && folding ) || undefined }
						>
							{ images.map( ( image, i ) => (
								<Button
									key={ image.entryId ?? i }
									variant="unstyled"
									className={ styles.tile }
									data-origin={ image.origin }
									style={ { zIndex: images.length - i } }
									data-selected={ index === i || undefined }
									aria-label={ sprintf( __( 'View %s' ), image.label ) }
									onClick={ ( event ) => selectTile( event.currentTarget, i ) }
								>
									<Preview item={ image } interactive />
								</Button>
							) ) }
						</div>
					</div>
				) }
				{ item && (
					<div
						className={ styles.stage }
						style={
							folding && ! open && index !== null ? { zIndex: images.length - index } : undefined
						}
					>
						{ stack ? (
							<Button
								variant="unstyled"
								className={ styles.artwork }
								ref={ artwork }
								{ ...zoom.panProps }
								inert={ annotating }
								data-can-zoom={ canZoom || undefined }
								aria-label={
									canZoom
										? __( 'Zoom in' )
										: zoom.zoomed
										? __( 'Zoom out' )
										: hasGrid
										? __( 'Back to gallery' )
										: __( 'Close image' )
								}
								onClick={ ( event ) => {
									if ( annotating || folding ) return;
									if ( canZoom ) zoom.zoomIn( event, reduced );
									else if ( zoom.zoomed ) fit( ! reduced && event.detail ? 'animate' : 'instant' );
									else if ( hasGrid ) setReturning( true );
									else onClose();
								} }
							>
								{ image }
							</Button>
						) : (
							<span className={ styles.artwork }>{ image }</span>
						) }
						{ ! stack && (
							<>
								<IconButton
									className={ clsx( styles.step, styles.previous ) }
									size="compact"
									variant="ghost"
									icon={ isRTL() ? forward : back }
									label={ __( 'Previous option' ) }
									onClick={ () => step( -1 ) }
								/>
								<IconButton
									className={ clsx( styles.step, styles.next ) }
									size="compact"
									variant="ghost"
									icon={ isRTL() ? back : forward }
									label={ __( 'Next option' ) }
									onClick={ () => step( 1 ) }
								/>
							</>
						) }
						{ hasGrid && index !== null && (
							<Thumbnails
								images={ images }
								index={ index }
								onSelect={ selectPhoto }
								marker={ zoom.marker }
							/>
						) }
					</div>
				) }
				{ annotating && scope && photo && src && dock && (
					<PhotoAnnotations
						key={ scope }
						scope={ scope }
						artwork={ artwork }
						photo={ photo }
						sendDisabled={ ! dock.canSendImages }
						src={ src }
					/>
				) }
			</div>
			<span
				className={ styles.tools }
				style={ stack ? { paddingInlineEnd: controlsInset } : undefined }
			>
				{ stack && index !== null && (
					<span className={ styles.filenameSpace }>
						<span className={ styles.filename } dir="auto" title={ title || undefined }>
							{ title }
						</span>
					</span>
				) }
				{ dock && scope && photo && (
					<AnnotateButton
						text={ __( 'Edit' ) }
						variant={ annotating ? 'accent-ghost' : 'outline' }
						active={ annotating }
						pageTools
						annotationCount={ annotations.notes.filter( isBatchedAnnotation ).length }
						disabled={ isAnnotationsBusy( annotations ) || !! folding }
						onClick={ () => {
							fit();
							artwork.current?.getAnimations?.().forEach( ( animation ) => animation.finish() );
							setAnnotating( scope, ! annotating );
						} }
					/>
				) }
				{ stack ? (
					<GalleryDownload
						images={ images }
						grid={ index === null }
						src={ src }
						filename={ filename }
					/>
				) : src && filename ? (
					<IconButton
						variant="muted-ghost"
						size="compact"
						icon={ <DownloadIcon /> }
						label={ __( 'Save image' ) }
						onClick={ () => saveImage( src, filename ) }
					/>
				) : null }
				<DialogClose
					render={
						stack ? (
							<IconButton
								variant="ghost"
								icon={ <XIcon /> }
								label={ __( 'Close' ) }
								tooltip={ false }
							/>
						) : (
							<DialogDismissButton size="compact" />
						)
					}
				/>
			</span>
			{ stack && <GalleryComposer scope={ scope } open={ open } image={ photo } /> }
			{ item && onChoose && (
				<Button
					className={ styles.choose }
					variant="accent"
					onClick={ () => {
						onClose();
						onChoose( item.label );
					} }
				>
					{ __( 'Choose' ) }
				</Button>
			) }
		</>
	);
}

function Thumbnails( {
	marker,
	images,
	index,
	onSelect,
}: {
	images: GalleryImage[];
	index: number;
	onSelect: ( index: number ) => void;
	marker: RefObject< HTMLSpanElement | null >;
} ) {
	const current = useRef< HTMLButtonElement >( null );
	useLayoutEffect( () => {
		const selected = current.current;
		if ( selected?.parentElement?.contains( document.activeElement ) ) {
			selected.focus( { preventScroll: true } );
		}
		selected?.scrollIntoView?.( { block: 'nearest', inline: 'nearest', behavior: 'instant' } );
	}, [ index ] );

	return (
		<div className={ styles.thumbnails } role="group" aria-label={ __( 'Image thumbnails' ) }>
			{ images.map( ( image, i ) => (
				<Button
					key={ image.entryId ?? i }
					ref={ index === i ? current : undefined }
					className={ styles.thumbnail }
					variant="unstyled"
					aria-label={ sprintf( __( 'View %s' ), image.label ) }
					aria-current={ index === i || undefined }
					tabIndex={ index === i ? 0 : -1 }
					onClick={ () => onSelect( i ) }
				>
					<Preview item={ image } interactive />
					{ index === i && <span aria-hidden ref={ marker } className={ styles.viewportMarker } /> }
				</Button>
			) ) }
		</div>
	);
}

function GalleryDownload( {
	images,
	grid,
	src,
	filename,
}: {
	images: GalleryImage[];
	grid: boolean;
	src?: string;
	filename?: string | null;
} ) {
	const load = useLoadLocalMedia();
	const [ busy, setBusy ] = useState( false );
	const [ failed, setFailed ] = useState( false );
	if ( ! grid && ( ! src || ! filename ) ) return null;
	return (
		<>
			{ grid && failed && (
				<span role="alert">{ __( 'Couldn’t download all images. Try again.' ) }</span>
			) }
			<Button
				variant="neutral"
				loading={ busy }
				loadingAnnouncement={ __( 'Preparing images…' ) }
				onClick={ async () => {
					if ( src && filename && ! grid ) {
						saveImage( src, filename );
						return;
					}
					setBusy( true );
					setFailed( false );
					try {
						await downloadGallery( images, load );
					} catch {
						setFailed( true );
					} finally {
						setBusy( false );
					}
				} }
			>
				{ ! busy && <DownloadIcon data-icon="inline-start" /> }
				{ __( 'Download' ) }
			</Button>
		</>
	);
}

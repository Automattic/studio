import {
	useCallback,
	useRef,
	useState,
	type HTMLAttributes,
	type MouseEvent,
	type PointerEvent,
} from 'react';
import { galleryTiming } from './motion';

const PAN_THRESHOLD = 4;
const TWO_STEP_ZOOM_RATIO = 1.5;

type Pan = {
	pointerId: number;
	x: number;
	y: number;
	left: number;
	top: number;
};

export function usePhotoZoom() {
	const pan = useRef< Pan | null >( null );
	const dragged = useRef( false );
	const artwork = useRef< HTMLButtonElement >( null );
	const marker = useRef< HTMLSpanElement >( null );
	const [ mode, setMode ] = useState< 'fit' | 'zoomable' | 'intermediate' | 'full' >( 'fit' );
	const returning = useRef< Animation | null >( null );

	// Map each axis of the full image onto the fixed square, including
	// areas outside the thumbnail crop. Panning only moves the marker.
	const updateMarker = useCallback( () => {
		const button = artwork.current;
		const box = marker.current;
		if ( ! button?.hasAttribute( 'data-zoomed' ) || ! box ) return;
		const image = button.querySelector( 'img' );
		if ( ! image ) return;
		const { offsetWidth: width, offsetHeight: height } = image;
		if ( ! width || ! height ) return;
		const { clientWidth, clientHeight, scrollLeft, scrollTop } = button;
		const x = scrollLeft - image.offsetLeft;
		const y = scrollTop - image.offsetTop;
		const left = Math.max( 0, x );
		const top = Math.max( 0, y );
		const right = Math.min( width, x + clientWidth );
		const bottom = Math.min( height, y + clientHeight );
		box.style.width = ( ( right - left ) / width ) * 100 + '%';
		box.style.height = ( ( bottom - top ) / height ) * 100 + '%';
		box.style.left = ( left / width ) * 100 + '%';
		box.style.top = ( top / height ) * 100 + '%';
	}, [] );

	const measure = useCallback( () => {
		const button = artwork.current;
		if ( ! button ) return;
		if ( button.hasAttribute( 'data-zoomed' ) ) {
			updateMarker();
			return;
		}
		const image = button.querySelector( 'img' );
		setMode(
			image &&
				( image.naturalWidth > image.offsetWidth || image.naturalHeight > image.offsetHeight )
				? 'zoomable'
				: 'fit'
		);
	}, [ updateMarker ] );

	function zoomIn( event: MouseEvent< HTMLButtonElement >, reduced: boolean ) {
		const button = event.currentTarget;
		const image = button.querySelector( 'img' );
		if ( ! image ) return;
		button.getAnimations?.().forEach( ( animation ) => animation.finish() );
		const from = image.getBoundingClientRect();
		image.getAnimations?.().forEach( ( animation ) => animation.cancel() );
		const ratio = image.naturalWidth / image.offsetWidth;
		const intermediate = mode === 'zoomable' && ratio >= TWO_STEP_ZOOM_RATIO;
		// Give each click the same proportional increase in size.
		image.style.width = intermediate ? `${ image.naturalWidth / Math.sqrt( ratio ) }px` : '';
		button.setAttribute( 'data-zoomed', '' );
		setMode( intermediate ? 'intermediate' : 'full' );
		// Keyboard activation starts at the top. Keep pointer activation
		// anchored even when the photo overflows in both directions.
		if ( ! event.detail || ! from.width ) {
			button.scrollLeft = ( image.offsetWidth - button.clientWidth ) / 2;
			button.scrollTop = 0;
			updateMarker();
			return;
		}
		const x = ( event.clientX - from.left ) / from.width;
		const y = ( event.clientY - from.top ) / from.height;
		const full = image.getBoundingClientRect();
		button.scrollLeft += full.left + x * full.width - event.clientX;
		button.scrollTop += full.top + y * full.height - event.clientY;
		updateMarker();
		if ( reduced || ! image.animate ) return;
		const to = image.getBoundingClientRect();
		const transform = `translate(${ from.left - to.left }px, ${ from.top - to.top }px) scale(${
			from.width / to.width
		})`;
		image.animate( [ { transform }, { transform: 'none' } ], galleryTiming( false ) );
	}

	// Hand the zoomed image to the existing return animation in fitted coordinates.
	const fit = useCallback(
		( action: 'instant' | 'animate' | 'capture' = 'instant' ): Keyframe | undefined => {
			returning.current?.cancel();
			returning.current = null;
			const button = artwork.current;
			if ( ! button?.hasAttribute( 'data-zoomed' ) ) return;
			const image = button.querySelector( 'img' );
			const from = action !== 'instant' ? image?.getBoundingClientRect() : undefined;
			image?.getAnimations?.().forEach( ( animation ) => animation.cancel() );
			pan.current = null;
			button.removeAttribute( 'data-zoomed' );
			image?.style.removeProperty( 'width' );
			measure();
			if ( ! from?.width ) return;
			const to = button.getBoundingClientRect();
			const scale = from.width / to.width;
			const x = from.left + from.width / 2 - to.left - to.width / 2;
			const y = from.top + from.height / 2 - to.top - to.height / 2;
			const start = {
				transform: `translate(${ x }px, ${ y }px) scale(${ scale })`,
				borderRadius: '0px',
			};
			if ( action === 'capture' ) return { ...start, '--gallery-scale': scale };
			returning.current =
				button.animate?.(
					[ start, { transform: 'none', borderRadius: 'var(--radius-attachment-thumbnail)' } ],
					galleryTiming( true )
				) ?? null;
		},
		[ measure ]
	);

	const zoomed = mode === 'intermediate' || mode === 'full';
	const canZoom = mode === 'zoomable' || mode === 'intermediate';

	function endPan( event: PointerEvent< HTMLButtonElement > ) {
		if ( pan.current?.pointerId === event.pointerId ) pan.current = null;
	}

	const panProps: HTMLAttributes< HTMLButtonElement > = {
		onScroll: updateMarker,
		onPointerDown( event ) {
			if ( event.button !== 0 || event.isPrimary === false ) return;
			dragged.current = false;
			// Touch already pans the native scroll container.
			if ( ! zoomed || event.pointerType === 'touch' ) return;
			const { currentTarget, pointerId, clientX, clientY } = event;
			currentTarget.setPointerCapture?.( pointerId );
			pan.current = {
				pointerId,
				x: clientX,
				y: clientY,
				left: currentTarget.scrollLeft,
				top: currentTarget.scrollTop,
			};
		},
		onPointerMove( event ) {
			const start = pan.current;
			if ( ! start || start.pointerId !== event.pointerId ) return;
			const dx = event.clientX - start.x;
			const dy = event.clientY - start.y;
			if ( ! dragged.current ) {
				if ( Math.hypot( dx, dy ) < PAN_THRESHOLD ) return;
				dragged.current = true;
				event.currentTarget
					.querySelector( 'img' )
					?.getAnimations?.()
					.forEach( ( animation ) => animation.finish() );
			}
			event.currentTarget.scrollLeft = start.left - dx;
			event.currentTarget.scrollTop = start.top - dy;
		},
		onPointerUp: endPan,
		onPointerCancel: endPan,
		onLostPointerCapture: endPan,
		onDragStart( event ) {
			if ( zoomed ) event.preventDefault();
		},
		onClickCapture( event ) {
			if ( ! dragged.current || event.detail === 0 ) return;
			event.preventDefault();
			event.stopPropagation();
		},
	};
	return { artwork, marker, canZoom, zoomed, measure, zoomIn, fit, panProps };
}

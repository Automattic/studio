import { getMotionDuration } from '@studio/ds/theme';

export function galleryTiming( reverse: boolean ) {
	const style = getComputedStyle( document.documentElement );
	return {
		duration: getMotionDuration( 'quick' ),
		easing: style
			.getPropertyValue( reverse ? '--motion-ease-soft-close' : '--motion-ease-enter' )
			.trim(),
	};
}

// The bounding box gives the rotated center. The untransformed dimensions
// give the card's size before rotation.
export function animateFrom(
	element: HTMLElement,
	source: HTMLElement,
	{
		reverse = false,
		delay = 0,
		timing = galleryTiming( reverse ),
		interrupted,
		sourceFrame,
	}: {
		reverse?: boolean;
		delay?: number;
		timing?: ReturnType< typeof galleryTiming >;
		interrupted?: Keyframe;
		sourceFrame?: TileFrame;
	} = {}
) {
	const from = sourceFrame?.rect ?? source.getBoundingClientRect();
	const to = element.getBoundingClientRect();
	if ( ! from.width || ! from.height || ! to.width || ! to.height || ! element.animate ) return;
	const x = from.left + from.width / 2 - to.left - to.width / 2;
	const y = from.top + from.height / 2 - to.top - to.height / 2;
	const style = getComputedStyle( source );
	const transform = sourceFrame?.transform ?? style.transform;
	const matrix = transform === 'none' ? null : new DOMMatrixReadOnly( transform );
	const angle = matrix ? Math.atan2( matrix.b, matrix.a ) : 0;
	const width = matrix ? source.offsetWidth * Math.hypot( matrix.a, matrix.b ) : from.width;
	const height = matrix ? source.offsetHeight * Math.hypot( matrix.c, matrix.d ) : from.height;
	const sx = width / to.width;
	const sy = height / to.height;
	// Scale uniformly and reveal the edges hidden by the chat thumbnail.
	const scale = Math.max( sx, sy );
	const img = source.querySelector( 'img' );
	const topAligned = img && getComputedStyle( img ).objectPosition === '50% 0%';
	const offset = topAligned ? ( scale * to.height - height ) / 2 : 0;
	const pose = `translate(${ x }px, ${ y + offset }px) rotate(${ angle }rad) scale(${ scale })`;
	// The transform scales the corners too. Compensate so they match the
	// source at the frame where the real stack becomes visible again.
	const radius = parseFloat( style.borderTopLeftRadius );
	const crop = ( fraction: number ) => {
		const zoom = 1 + ( scale - 1 ) * fraction;
		const side = ( 50 * ( scale - sx ) * fraction ) / zoom;
		const vertical = ( 100 * ( scale - sy ) * fraction ) / zoom;
		const top = topAligned ? 0 : vertical / 2;
		return `inset(${ top }% ${ side }% ${ vertical - top }% round ${ radius / zoom }px)`;
	};
	const keyframes: Keyframe[] = [
		{
			transform: pose,
			clipPath:
				sourceFrame?.clipPath && sourceFrame.clipPath !== 'none' ? sourceFrame.clipPath : crop( 1 ),
		},
		{ transform: 'none', clipPath: 'inset(0 round var(--radius-attachment-thumbnail))' },
	];
	if ( ! interrupted && ! sourceFrame ) {
		// Clip percentages scale with the photo. Sample the inverse scale so
		// the visible edges travel straight from the crop to the fitted bounds.
		for ( let i = 1; i < 16; i++ ) {
			keyframes.splice( i, 0, { clipPath: crop( 1 - i / 16 ) } );
		}
	}
	if ( reverse && interrupted ) keyframes[ 1 ] = interrupted;
	return element.animate( reverse ? keyframes.reverse() : keyframes, {
		duration: timing.duration - delay,
		delay,
		easing: timing.easing,
		fill: reverse ? 'forwards' : 'backwards',
	} );
}

export type TileFrame = { rect: DOMRect; transform: string; clipPath: string };

export function tileFrame( tile: HTMLElement ): TileFrame {
	const { transform, clipPath } = getComputedStyle( tile );
	return { rect: tile.getBoundingClientRect(), transform, clipPath };
}

export function spreadImages(
	stack: HTMLElement,
	grid: HTMLElement,
	open: boolean,
	frames: Map< Element, TileFrame >,
	focused?: { index: number; artwork: HTMLElement; interrupted?: Keyframe }
) {
	const animations = new Map< HTMLElement, Animation >();
	const timing = galleryTiming( ! open );
	Array.from( grid.children ).forEach( ( tile, index ) => {
		const origin = Number( tile.getAttribute( 'data-origin' ) ?? index );
		const card = stack.children[ Math.min( origin, stack.children.length - 1 ) ];
		if ( ! ( tile instanceof HTMLElement ) || ! ( card instanceof HTMLElement ) ) return;
		const selected = focused?.index === index;
		const moving = selected ? focused.artwork : tile;
		const rect = moving.getBoundingClientRect();
		if ( rect.top >= window.innerHeight || rect.bottom <= 0 ) return;
		const frame = frames.get( tile );
		const animation = animateFrom( moving, card, {
			interrupted: selected
				? focused.interrupted
				: frame && { transform: frame.transform, clipPath: frame.clipPath },
			reverse: ! open,
			// Stagger the release but land every card with the backdrop.
			delay: open ? Math.min( index * 8, timing.duration * 0.1 ) : 0,
			timing,
		} );
		if ( animation ) animations.set( moving, animation );
	} );
	return () => {
		for ( const [ element, animation ] of animations ) {
			if ( open && animation.playState === 'running' ) {
				frames.set( element, tileFrame( element ) );
			}
			animation.cancel();
		}
	};
}

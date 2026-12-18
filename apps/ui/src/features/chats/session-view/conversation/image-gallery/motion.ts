// The cards, portal handoff and composer share the same duration in milliseconds.
export function returnDuration( element: HTMLElement ) {
	return (
		parseFloat( getComputedStyle( element ).getPropertyValue( '--gallery-return-duration' ) ) || 270
	);
}

// The bounding box gives the rotated center. The untransformed dimensions
// give the card's size before rotation.
export function animateFrom(
	element: HTMLElement,
	source: HTMLElement,
	{
		reverse = false,
		delay = 0,
		fitted = false,
		duration = reverse ? returnDuration( source ) : 340,
		slot = element,
		interrupted,
		sourceFrame,
		gridReturn,
	}: {
		reverse?: boolean;
		delay?: number;
		fitted?: boolean;
		duration?: number;
		slot?: HTMLElement;
		interrupted?: Keyframe;
		sourceFrame?: TileFrame;
		gridReturn?: boolean;
	} = {}
) {
	const from = sourceFrame?.rect ?? source.getBoundingClientRect();
	const to = slot.getBoundingClientRect();
	if ( ! from.width || ! to.width || ! element.animate ) return;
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
	// The thumbnail crops the image at the top. Reveal the missing edges
	// without stretching a portrait or panorama to the thumbnail's ratio.
	const scale = Math.max( sx, sy );
	const offset = fitted ? ( scale * to.height - height ) / 2 : 0;
	const pose = `translate(${ x }px, ${ y + offset }px) rotate(${ angle }rad) scale(${
		fitted ? scale : sx
	}, ${ fitted ? scale : sy })`;
	// The transform scales the corners too. Compensate so they match the
	// source at the frame where the real stack becomes visible again.
	const radius = parseFloat( style.borderTopLeftRadius );
	const crop = ( fraction: number ) => {
		const zoom = 1 + ( scale - 1 ) * fraction;
		const side = ( 50 * ( scale - sx ) * fraction ) / zoom;
		const bottom = ( 100 * ( scale - sy ) * fraction ) / zoom;
		return `inset(0 ${ side }% ${ bottom }% round ${ radius / zoom }px)`;
	};
	const keyframes: Keyframe[] = [ { transform: pose }, { transform: 'none' } ];
	if ( fitted ) {
		keyframes[ 0 ].clipPath = crop( 1 );
		keyframes[ 1 ].clipPath = 'inset(0 round var(--radius-attachment-thumbnail))';
	} else {
		keyframes[ 0 ].borderRadius = `${ radius / sx }px / ${ radius / sy }px`;
		keyframes[ 1 ].borderRadius = getComputedStyle( element ).borderRadius;
	}
	// A fitted image shrinks inside its stage while the stage follows the
	// same path as its grid slot, including that slot's rotation and scale.
	if ( slot !== element ) {
		const stage = element.getBoundingClientRect();
		const origin = `${ to.left + to.width / 2 - stage.left }px ${
			to.top + to.height / 2 - stage.top
		}px`;
		for ( const key of keyframes ) key.transformOrigin = origin;
	}
	const expandingTile = fitted && ! reverse && sourceFrame;
	if ( expandingTile || ( fitted && reverse && ! interrupted ) ) {
		// Clip percentages scale with the photo. Sample the inverse scale so
		// the visible edges travel straight from the crop to the fitted bounds.
		for ( let i = 1; i < 16; i++ ) {
			keyframes.splice( i, 0, { clipPath: crop( 1 - i / 16 ) } );
		}
	}
	if ( reverse && interrupted ) keyframes[ 1 ] = interrupted;
	const zoom = expandingTile ? getComputedStyle( element ) : undefined;
	return element.animate( reverse ? keyframes.reverse() : keyframes, {
		duration: zoom ? parseFloat( zoom.getPropertyValue( '--gallery-zoom-duration' ) ) : duration,
		delay,
		easing: zoom
			? zoom.getPropertyValue( '--gallery-zoom-ease' )
			: gridReturn
			? 'cubic-bezier(0.32, 0.1, 0.35, 1)'
			: reverse
			? 'cubic-bezier(0.26, 0.12, 0.18, 1)'
			: 'cubic-bezier(0.2, 0.8, 0, 1)',
		fill: reverse ? 'forwards' : 'backwards',
	} );
}

export type TileFrame = { rect: DOMRect; transform: string; borderRadius: string };

export function tileFrame( tile: HTMLElement ): TileFrame {
	const { transform, borderRadius } = getComputedStyle( tile );
	return { rect: tile.getBoundingClientRect(), transform, borderRadius };
}

export function spreadImages(
	stack: HTMLElement,
	grid: HTMLElement,
	open: boolean,
	frames: Map< Element, TileFrame >,
	fitted?: { index: number; stage: HTMLElement }
) {
	const animations = new Map< HTMLElement, Animation >();
	const delay = fitted ? 85 : 0;
	const duration = open ? undefined : returnDuration( stack ) - delay;
	Array.from( grid.children ).forEach( ( tile, index ) => {
		const origin = Number( tile.getAttribute( 'data-origin' ) ?? index );
		const card = stack.children[ Math.min( origin, stack.children.length - 1 ) ];
		if ( ! ( tile instanceof HTMLElement ) || ! ( card instanceof HTMLElement ) ) return;
		const rect = tile.getBoundingClientRect();
		if ( rect.top >= window.innerHeight || rect.bottom <= 0 ) return;
		const moving = fitted?.index === index ? fitted.stage : tile;
		const frame = frames.get( tile );
		const animation = animateFrom( moving, card, {
			interrupted: frame && { transform: frame.transform, borderRadius: frame.borderRadius },
			slot: tile,
			reverse: ! open,
			delay: open ? Math.min( index, 4 ) * 14 : delay,
			duration,
			gridReturn: ! open && ! fitted,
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

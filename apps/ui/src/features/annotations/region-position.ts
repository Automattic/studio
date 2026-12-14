import type { AnnotationAnchor } from './overlay';
import type { PreviewAnnotation } from './store';

export function getRegionBounds(
	origin: AnnotationAnchor[ 'origin' ],
	documentRect: PreviewAnnotation[ 'documentRect' ],
	areas: PreviewAnnotation[ 'regions' ]
) {
	if ( ! origin || ! documentRect ) return [];
	const { left, top, scaleX = 1, scaleY = 1 } = origin;
	const regions = areas ?? [ { documentRect } ];
	return regions.map( ( { documentRect: rect } ) => ( {
		left: left + rect.left * scaleX,
		top: top + rect.top * scaleY,
		right: left + ( rect.left + rect.width ) * scaleX,
		bottom: top + ( rect.top + rect.height ) * scaleY,
	} ) );
}

const GAP = 8;
const MARKER_RADIUS = 16;
const MARKER_CLEARANCE = 22;
const SINGLE_LINE_HEIGHT = 48;
// One row of 48px thumbnails plus its top inset and the composer.
export const REGION_EDITOR_HEIGHT = 56 + SINGLE_LINE_HEIGHT;

export function closestRegionCorner(
	origin: AnnotationAnchor[ 'origin' ],
	regions: ReturnType< typeof getRegionBounds >,
	position: { left: number; top: number; maxHeight: number },
	editor: HTMLElement,
	container: HTMLElement
) {
	if ( ! origin || ! regions.length || origin.scaleX === 0 || origin.scaleY === 0 ) return;
	const { left, top, maxHeight } = position;
	const right = left + editor.offsetWidth;
	const bottom = top + Math.min( Math.max( editor.offsetHeight, editor.scrollHeight ), maxHeight );
	const { scaleX = 1, scaleY = 1 } = origin;
	// Prefer corners that keep the whole marker visible. If two are equally
	// close to the editor, choose the one nearer its center.
	const corners = regions.flatMap( ( area ) =>
		[ area.left, area.right ].flatMap( ( x ) =>
			[ area.top, area.bottom ].map( ( y ) => ( {
				x,
				y,
				clipped:
					x < MARKER_RADIUS * scaleX ||
					x > container.clientWidth - MARKER_RADIUS * scaleX ||
					y < MARKER_RADIUS * scaleY ||
					y > container.clientHeight - MARKER_RADIUS * scaleY,
				distance: Math.hypot(
					Math.max( left - x, x - right, 0 ),
					Math.max( top - y, y - bottom, 0 )
				),
				center: Math.hypot( x - ( left + right ) / 2, y - ( top + bottom ) / 2 ),
			} ) )
		)
	);
	const corner = corners.sort(
		( a, b ) =>
			Number( a.clipped ) - Number( b.clipped ) || a.distance - b.distance || a.center - b.center
	)[ 0 ];
	return {
		left: ( corner.x - origin.left ) / scaleX,
		top: ( corner.y - origin.top ) / scaleY,
	};
}

type Bounds = ReturnType< typeof getRegionBounds >[ number ];

function expand( area: Bounds, gap: number ): Bounds {
	return {
		left: area.left - gap,
		right: area.right + gap,
		top: area.top - gap,
		bottom: area.bottom + gap,
	};
}

export function regionEditorPosition(
	anchor: AnnotationAnchor,
	regions: Bounds[],
	editor: HTMLElement,
	container: HTMLElement,
	tools: HTMLElement | null | undefined,
	needsFullEditor: boolean
) {
	if ( ! regions.length ) return;
	const reserved: Bounds[] = [];
	if ( tools && ! tools.inert ) {
		const viewport = container.getBoundingClientRect();
		const toolbar = tools.getBoundingClientRect();
		const top = toolbar.top - viewport.top;
		// In the shortest previews, reduce the gap before covering a control.
		const clearance = Math.max( 0, Math.min( GAP, top - GAP - SINGLE_LINE_HEIGHT ) );
		reserved.push( {
			left: toolbar.left - viewport.left - GAP,
			right: toolbar.right - viewport.left + GAP,
			top: top - clearance,
			bottom: toolbar.bottom - viewport.top + GAP,
		} );
	}

	const height = Math.max( editor.offsetHeight, editor.scrollHeight );
	const minimum = needsFullEditor ? height : SINGLE_LINE_HEIGHT;
	const place = ( obstacles: Bounds[], minHeight = minimum ) =>
		findEditorGap(
			anchor,
			[ ...reserved, ...obstacles ],
			editor.offsetWidth,
			height,
			container,
			minHeight
		);
	// If the selection fills the preview, keep the controls and marker reachable.
	const marker = expand( { ...anchor, right: anchor.left, bottom: anchor.top }, MARKER_CLEARANCE );
	return (
		place( regions.map( ( area ) => expand( area, MARKER_CLEARANCE ) ) ) ??
		place( regions.map( ( area ) => expand( area, GAP ) ) ) ??
		place( [ marker ] ) ??
		place( [], SINGLE_LINE_HEIGHT )
	);
}

function findEditorGap(
	anchor: AnnotationAnchor,
	obstacles: Bounds[],
	width: number,
	height: number,
	container: HTMLElement,
	minHeight: number
) {
	const right = container.clientWidth - GAP;
	const bottom = container.clientHeight - GAP;
	obstacles.sort( ( a, b ) => a.top - b.top );

	// At each possible horizontal position, look for the closest vertical gap
	// that fits the note. Let a long note scroll if no gap fits it in full.
	const positions = [
		anchor.left - width,
		...obstacles.flatMap( ( area ) => [ area.right, area.left - width ] ),
	];
	let best:
		| { left: number; top: number; maxHeight: number; visible: number; distance: number }
		| undefined;
	for ( const x of positions ) {
		const left = Math.max( GAP, Math.min( x, right - width ) );
		let start = GAP;
		const considerGap = ( end: number ) => {
			const maxHeight = end - start;
			// Keep the same gap preference when thumbnails move inline.
			const visible = Math.min( Math.max( REGION_EDITOR_HEIGHT, height ), maxHeight );
			if ( maxHeight < minHeight ) return;
			const top = Math.max( start, Math.min( anchor.top, end - Math.min( height, maxHeight ) ) );
			const distance = Math.hypot(
				Math.max( left - anchor.left, anchor.left - left - width, 0 ),
				Math.max( top - anchor.top, anchor.top - top - visible, 0 )
			);
			if (
				! best ||
				visible > best.visible ||
				( visible === best.visible && distance < best.distance )
			) {
				best = { left, top, maxHeight, visible, distance };
			}
		};
		for ( const area of obstacles ) {
			if ( area.left >= left + width || area.right <= left ) continue;
			considerGap( Math.min( area.top, bottom ) );
			start = Math.max( start, area.bottom );
		}
		considerGap( bottom );
	}
	return best;
}

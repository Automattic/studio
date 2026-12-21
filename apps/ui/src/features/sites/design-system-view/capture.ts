import { PHOTO_CAPTURE_PREFIX } from '@/data/image-reply';
import { createDrawingGeometry } from '@studio/agent/protocol/inspector/drawing';
import type { InspectorSelection } from '@studio/agent/protocol/inspector/selection';

export async function captureDesignSelection(
	frame: HTMLIFrameElement,
	selection: InspectorSelection
) {
	const page = frame.contentDocument?.body.firstElementChild as HTMLElement | null;
	if ( ! page ) throw new Error( 'Design system is unavailable' );

	const { left, top, width, height } = selection.target.documentRect;
	const scale = Math.min( 1, 2000 / Math.max( width, height ) );
	let canvas: HTMLCanvasElement;
	const photo = frame.hasAttribute( 'data-annotation-surface' ) && page.tagName === 'IMG';
	if ( photo ) {
		canvas = document.createElement( 'canvas' );
		canvas.width = Math.round( width * scale );
		canvas.height = Math.round( height * scale );
		canvas
			.getContext( '2d' )
			?.drawImage(
				page as HTMLImageElement,
				-left * scale,
				-top * scale,
				frame.clientWidth * scale,
				frame.clientHeight * scale
			);
	} else {
		const { toCanvas } = await import( 'html-to-image' );
		canvas = await toCanvas( page, {
			width,
			height,
			pixelRatio: scale,
			style: {
				width: page.getBoundingClientRect().width + 'px',
				height: page.scrollHeight + 'px',
				transform: `translate(${ -left }px,${ -top }px)`,
			},
		} );
	}
	return toSelectionImage( canvas, selection, scale, photo );
}

// The captured area as a chat image, with the selection's drawing stroked over it.
export function toSelectionImage(
	canvas: HTMLCanvasElement,
	selection: InspectorSelection,
	scale: number,
	photo = false
) {
	const { left, top } = selection.target.documentRect;
	const ctx = canvas.getContext( '2d' );
	if ( ! ctx ) throw new Error( 'Capture is unavailable' );
	if ( selection.drawing ) {
		const { pathData } = createDrawingGeometry();
		ctx.scale( scale, scale );
		ctx.translate( -left, -top );
		ctx.strokeStyle = selection.drawing.color;
		ctx.lineWidth = selection.drawing.width;
		ctx.lineCap = ctx.lineJoin = 'round';
		for ( const stroke of selection.drawing.strokes )
			ctx.stroke( new Path2D( pathData( stroke ) ) );
	}
	const dataBase64 = canvas.toDataURL( 'image/png' ).split( ',' )[ 1 ];
	return {
		id: ( photo ? PHOTO_CAPTURE_PREFIX : '' ) + crypto.randomUUID(),
		name: selection.drawing ? 'Drawing.png' : 'Selected area.png',
		mimeType: 'image/png' as const,
		size: atob( dataBase64 ).length,
		width: canvas.width,
		height: canvas.height,
		dataBase64,
	};
}

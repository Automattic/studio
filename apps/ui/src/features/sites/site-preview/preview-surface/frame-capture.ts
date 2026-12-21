import { captureLibraryUrl } from 'virtual:frame-inspector-url';
import { toSelectionImage } from '../../design-system-view/capture';
import { postToFrame } from './frame-inspector';
import type { InspectorSelection } from '@studio/agent/protocol/inspector/selection';

const TIMEOUT_MS = 30_000;

// Posts `message` to the frame's bridge and resolves with the first reply `accept` takes.
function request< T >(
	iframe: HTMLIFrameElement,
	message: object,
	accept: ( data: Record< string, unknown > ) => T | undefined
): Promise< T > {
	return new Promise( ( resolve, reject ) => {
		const done = () => {
			clearTimeout( timer );
			window.removeEventListener( 'message', receive );
		};
		const receive = ( event: MessageEvent ) => {
			if (
				event.source !== iframe.contentWindow ||
				event.origin !== new URL( iframe.src ).origin ||
				typeof event.data !== 'object' ||
				event.data === null
			)
				return;
			const value = accept( event.data );
			if ( value === undefined ) return;
			done();
			resolve( value );
		};
		const timer = setTimeout( () => {
			done();
			reject( new Error( 'The page didn’t answer.' ) );
		}, TIMEOUT_MS );
		window.addEventListener( 'message', receive );
		postToFrame( iframe, message );
	} );
}

/**
 * Captures the selected area of a site page in a cross-origin frame: the page
 * draws it with a library its bridge loads from the app, as Studio can't read
 * another origin's pixels.
 */
export async function captureFrameSelection(
	iframe: HTMLIFrameElement,
	selection: InspectorSelection
) {
	const library = new URL( captureLibraryUrl, document.baseURI ).href;
	const loaded = await request(
		iframe,
		{ type: 'studio:inspector:load', src: library },
		( data ) =>
			data.type === 'studio:inspector:loaded' && data.src === library ? !! data.ok : undefined
	);
	if ( ! loaded ) throw new Error( 'The page couldn’t load the capture library.' );
	const rect = selection.target.documentRect;
	const id = crypto.randomUUID();
	const image = await request(
		iframe,
		{
			type: 'studio:inspector:capture',
			id,
			url: selection.target.url,
			rect,
			pixelRatio: Math.min(
				window.devicePixelRatio || 1,
				2000 / Math.max( rect.width, rect.height )
			),
		},
		( data ) =>
			data.type === 'studio:inspector:captured' && data.id === id ? data.image ?? null : undefined
	);
	if ( typeof image !== 'string' || ! image.startsWith( 'data:image/png;base64,' ) )
		throw new Error( 'The page couldn’t capture the area.' );
	const picture = new Image();
	picture.src = image;
	await picture.decode();
	const canvas = document.createElement( 'canvas' );
	canvas.width = picture.naturalWidth;
	canvas.height = picture.naturalHeight;
	canvas.getContext( '2d' )?.drawImage( picture, 0, 0 );
	return toSelectionImage( canvas, selection, canvas.width / rect.width );
}

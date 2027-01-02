const REST_AFTER_MS = 30_000;
const ACTIVITY_EVENTS = [ 'keydown', 'pointerdown', 'focusin' ] as const;

/**
 * Stops the text cursor from blinking (`data-caret-resting` in index.css) once nobody has typed or
 * clicked for a while. Each blink redraws the window, which is most of what an idle app does.
 */
export function restCaretWhenIdle(): () => void {
	const { dataset } = document.documentElement;
	let timer: number | undefined;
	const wake = () => {
		window.clearTimeout( timer );
		delete dataset.caretResting;
		timer = window.setTimeout( () => {
			dataset.caretResting = '';
		}, REST_AFTER_MS );
	};
	for ( const event of ACTIVITY_EVENTS ) window.addEventListener( event, wake, true );
	wake();
	return () => {
		window.clearTimeout( timer );
		delete dataset.caretResting;
		for ( const event of ACTIVITY_EVENTS ) window.removeEventListener( event, wake, true );
	};
}

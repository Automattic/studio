import { useLayoutEffect, type RefObject } from 'react';
import styles from './style.module.css';

const MIN_INLINE_INPUT_WIDTH = 200;

export function useInlineComposer( shellRef: RefObject< HTMLElement | null > | null ) {
	useLayoutEffect( () => {
		// Choose the layout before the parent measures the composer for centering.
		const shell = shellRef?.current;
		if ( ! shell || typeof ResizeObserver === 'undefined' ) return;
		const left = shell.querySelector( `.${ styles.leftActions }` );
		const right = shell.querySelector( `.${ styles.rightActions }` );
		const input = shell.querySelector( `.${ styles.inputArea }` );
		const editor = input?.querySelector( '.cm-content' );
		if ( ! left || ! right || ! input || ! editor ) return;

		const range = document.createRange();
		const measure = () => {
			const start = left.getBoundingClientRect();
			const end = right.getBoundingClientRect();
			const between = Math.max( end.left - start.right, start.left - end.right );
			const available = between - 2 * parseFloat( getComputedStyle( shell ).columnGap );
			const line = input.querySelector( `.${ styles.placeholder }` ) ?? editor.firstElementChild;
			if ( ! line || available < MIN_INLINE_INPUT_WIDTH ) {
				shell.removeAttribute( 'data-inline' );
				return;
			}

			// Measure the displayed text, including any skill labels and their icons.
			range.selectNodeContents( line );
			const text = range.getBoundingClientRect();
			const lineHeight = parseFloat( getComputedStyle( editor ).lineHeight );
			shell.toggleAttribute(
				'data-inline',
				text.width <= available && text.height < 1.5 * lineHeight
			);
		};
		measure();
		let frame = 0;
		const resize = new ResizeObserver( () => {
			if ( ! shell.closest( '[role="dialog"] [data-chat-composer]' ) ) {
				measure();
				return;
			}
			// A moving composer can cross the inline breakpoint on a resize frame.
			cancelAnimationFrame( frame );
			frame = requestAnimationFrame( measure );
		} );
		for ( const element of [ shell, left, right, input ] ) resize.observe( element );
		const changes = new MutationObserver( measure );
		changes.observe( input, { childList: true, characterData: true, subtree: true } );
		return () => {
			cancelAnimationFrame( frame );
			resize.disconnect();
			changes.disconnect();
			shell.removeAttribute( 'data-inline' );
		};
	}, [ shellRef ] );
}

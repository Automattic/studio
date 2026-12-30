import { useLayoutEffect, useState } from 'react';

/** Fades only the content that can scroll behind a fixed edge. */
export function useScrollFade< T extends HTMLElement >() {
	const [ element, setElement ] = useState< T | null >( null );
	useLayoutEffect( () => {
		if ( ! element ) return;
		const measure = () => {
			const size =
				parseFloat( getComputedStyle( element ).getPropertyValue( '--surface-fade-size' ) ) || 24;
			const top = Math.max( 0, element.scrollTop );
			const bottom = Math.max( 0, element.scrollHeight - element.clientHeight - top );
			element.style.setProperty( '--scroll-fade-bottom', `${ Math.min( bottom, size ) }px` );
			element.toggleAttribute( 'data-scroll-top', top > 1 );
			element.toggleAttribute( 'data-scroll-bottom', bottom > 1 );
		};
		let frame = 0;
		const schedule = () => {
			cancelAnimationFrame( frame );
			frame = requestAnimationFrame( measure );
		};
		const resize = new ResizeObserver( schedule );
		const observeChildren = () => {
			resize.disconnect();
			resize.observe( element );
			for ( const child of element.children ) resize.observe( child );
		};
		observeChildren();
		const mutation = new MutationObserver( ( records ) => {
			if (
				records.some( ( record ) => record.target === element && record.type === 'childList' )
			) {
				observeChildren();
			}
			schedule();
		} );
		mutation.observe( element, { childList: true, subtree: true, characterData: true } );
		element.addEventListener( 'scroll', schedule, { passive: true } );
		measure();
		return () => {
			cancelAnimationFrame( frame );
			resize.disconnect();
			mutation.disconnect();
			element.removeEventListener( 'scroll', schedule );
		};
	}, [ element ] );
	return setElement;
}

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { getMotionDuration } from '../../theme';

// Capture the visible positions before a slot changes, then animate siblings from there.
export function useReorderAnimation( root: RefObject< HTMLElement | null >, selector: string ) {
	const before = useRef< Map< HTMLElement, number > | null >( null );
	const running = useRef( new Set< Animation >() );
	useEffect( () => {
		const animations = running.current;
		return () => animations.forEach( ( animation ) => animation.cancel() );
	}, [] );

	useLayoutEffect( () => {
		const positions = before.current;
		if ( ! positions || ! root.current ) return;
		before.current = null;
		running.current.forEach( ( animation ) => animation.cancel() );
		running.current.clear();
		const top = root.current.getBoundingClientRect().top;
		const moves = Array.from( positions, ( [ row, previous ] ) => ( {
			row,
			offset: previous - ( row.getBoundingClientRect().top - top ),
		} ) );
		const duration = getMotionDuration( 'surface' );
		const easing = getComputedStyle( root.current )
			.getPropertyValue( '--motion-ease-layout' )
			.trim();
		for ( const { row, offset } of moves ) {
			if ( ! duration || ! row.isConnected || ! row.animate || Math.abs( offset ) < 0.5 ) continue;
			const animation = row.animate(
				[ { transform: `translateY(${ offset }px)` }, { transform: 'none' } ],
				{ duration, easing }
			);
			running.current.add( animation );
			animation.onfinish = () => running.current.delete( animation );
		}
	} );

	return ( sourceId?: string ) => {
		if (
			! root.current ||
			before.current ||
			window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches
		)
			return;
		const top = root.current.getBoundingClientRect().top;
		const positions = new Map< HTMLElement, number >();
		for ( const row of root.current.querySelectorAll< HTMLElement >( selector ) ) {
			if (
				( sourceId === undefined || row.dataset.reorderId !== sourceId ) &&
				! row.hasAttribute( 'data-drag-source' )
			)
				positions.set( row, row.getBoundingClientRect().top - top );
		}
		before.current = positions;
	};
}

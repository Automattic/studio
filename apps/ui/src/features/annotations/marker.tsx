import { clsx } from 'clsx';
import { useEffect, useState } from 'react';
import styles from './style.module.css';
import type { CSSProperties } from 'react';

/**
 * A note's number on the part it is about. The view that draws it places it
 * with `className` or `style`.
 */
export function AnnotationMarker( {
	number,
	active = true,
	className,
	style,
}: {
	number: number;
	active?: boolean;
	className?: string;
	style?: CSSProperties;
} ) {
	const [ present, setPresent ] = useState( active );
	useEffect( () => {
		if ( active ) {
			setPresent( true );
			return;
		}
		if ( ! present ) return;
		const timer = window.setTimeout( () => setPresent( false ), 200 );
		return () => window.clearTimeout( timer );
	}, [ active, present ] );
	if ( ! present ) return null;
	return (
		<span
			className={ clsx( styles.marker, className ) }
			style={ style }
			data-active={ active }
			aria-hidden="true"
			onAnimationEnd={ () => {
				if ( ! active ) setPresent( false );
			} }
		>
			{ number }
		</span>
	);
}

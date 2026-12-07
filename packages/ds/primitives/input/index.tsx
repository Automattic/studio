import { Input as BaseInput } from '@base-ui/react/input';
import { clsx } from 'clsx';
import { useImperativeHandle, useLayoutEffect, useRef } from 'react';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

function updateFade( input: HTMLElement ) {
	const offset = Math.abs( input.scrollLeft );
	input.toggleAttribute( 'data-fade-start', offset > 1 );
	input.toggleAttribute( 'data-fade-end', input.scrollWidth - input.clientWidth - offset > 1 );
}

export function Input( {
	className,
	variant = 'default',
	ref,
	...props
}: ComponentProps< typeof BaseInput > & {
	variant?: 'default' | 'group' | 'ghost';
} ) {
	const inputRef = useRef< HTMLElement >( null );
	useImperativeHandle( ref, () => inputRef.current!, [] );

	useLayoutEffect( () => {
		const input = inputRef.current;
		if ( ! input ) return;
		const update = () => updateFade( input );
		const observer =
			typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver( update );
		observer?.observe( input );
		input.addEventListener( 'scroll', update );
		input.addEventListener( 'input', update );
		return () => {
			observer?.disconnect();
			input.removeEventListener( 'scroll', update );
			input.removeEventListener( 'input', update );
		};
	}, [] );

	useLayoutEffect( () => {
		if ( inputRef.current ) updateFade( inputRef.current );
	}, [ props.value, props.defaultValue, props.type, props.placeholder, props.dir ] );

	return (
		<BaseInput
			ref={ inputRef }
			data-slot="input"
			data-variant={ variant }
			className={ clsx( styles.input, className ) }
			{ ...props }
		/>
	);
}

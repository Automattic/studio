import { clsx } from 'clsx';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

export function Marker( { className, ...props }: ComponentProps< 'div' > ) {
	return <div className={ clsx( styles.root, className ) } data-slot="marker" { ...props } />;
}

export function MarkerContent( { className, ...props }: ComponentProps< 'span' > ) {
	return <span className={ clsx( styles.content, className ) } { ...props } />;
}

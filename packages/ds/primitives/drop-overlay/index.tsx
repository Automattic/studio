import { clsx } from 'clsx';
import { Button } from '../button';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

export function DropOverlay( { children, className, ...props }: ComponentProps< 'div' > ) {
	return (
		<div { ...props } className={ clsx( styles.dropOverlay, className ) } aria-hidden="true">
			<Button variant="accent" shape="round" inert>
				{ children }
			</Button>
		</div>
	);
}

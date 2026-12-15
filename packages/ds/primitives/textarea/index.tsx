import { clsx } from 'clsx';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

export function Textarea( {
	className,
	variant = 'default',
	sizing = 'content',
	...props
}: ComponentProps< 'textarea' > & {
	variant?: 'default' | 'group';
	sizing?: 'content' | 'fixed';
} ) {
	return (
		<textarea
			data-slot="textarea"
			data-variant={ variant }
			data-sizing={ sizing }
			className={ clsx( styles.textarea, className ) }
			{ ...props }
		/>
	);
}

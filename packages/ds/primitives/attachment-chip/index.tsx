import { useRender } from '@base-ui/react/use-render';
import { clsx } from 'clsx';
import { Button, type ButtonProps } from '../button';
import styles from './style.module.css';

export function AttachmentChip( {
	render,
	className,
	ref,
	font = 'default',
	variant = 'default',
	...props
}: useRender.ComponentProps< 'div' > & {
	font?: 'default' | 'mono';
	variant?: 'default' | 'outline';
} ) {
	return useRender( {
		defaultTagName: 'div',
		render,
		ref,
		props: {
			className: clsx( styles.chip, className ),
			'data-font': font,
			'data-variant': variant,
			...props,
		},
	} );
}

export function AttachmentChipTrigger( { className, ...props }: Omit< ButtonProps, 'variant' > ) {
	return (
		<Button
			{ ...props }
			data-slot="attachment-trigger"
			variant="ghost"
			className={ clsx( styles.trigger, className ) }
		/>
	);
}

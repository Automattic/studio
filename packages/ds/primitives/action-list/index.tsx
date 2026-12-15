import { clsx } from 'clsx';
import { ChevronRightIcon } from '../../icons';
import { Button, type ButtonProps } from '../button';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export function Root( { className, ...props }: ComponentProps< 'div' > ) {
	return <div role="group" className={ clsx( styles.list, className ) } { ...props } />;
}

export function Item( {
	icon,
	label,
	labelAdornment,
	description,
	trailing = <ChevronRightIcon className={ styles.chevron } />,
	compact,
	loading,
	className,
	...props
}: Omit< ButtonProps, 'children' | 'variant' | 'layout' > & {
	icon: ReactNode;
	label: string;
	labelAdornment?: ReactNode;
	description?: string;
	trailing?: ReactNode;
	compact?: boolean;
} ) {
	return (
		<Button
			variant="ghost"
			layout="row"
			className={ clsx( styles.item, compact && styles.compact, className ) }
			loading={ loading }
			aria-label={ description ? label : undefined }
			aria-description={ description }
			{ ...props }
		>
			{ ! loading && (
				<span className={ styles.icon } data-icon="inline-start">
					{ icon }
				</span>
			) }
			<span className={ styles.text }>
				<span className={ styles.title }>
					<span className={ styles.label } title={ compact ? label : undefined }>
						{ label }
					</span>
					{ labelAdornment }
				</span>
				{ description && (
					<span className={ styles.description } title={ compact ? description : undefined }>
						{ description }
					</span>
				) }
			</span>
			{ trailing && (
				<span className={ styles.trailing } data-icon="inline-end">
					{ trailing }
				</span>
			) }
		</Button>
	);
}

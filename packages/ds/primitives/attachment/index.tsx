import { clsx } from 'clsx';
import { XIcon } from '../../icons';
import { IconButton, type ButtonProps } from '../button';
import styles from './style.module.css';

export function DismissButton( {
	className,
	label,
	variant = 'floating',
	...props
}: Omit< ButtonProps, 'variant' | 'size' | 'shape' | 'children' > & {
	label: string;
	variant?: 'floating' | 'inset';
} ) {
	const floating = variant === 'floating';
	return (
		<IconButton
			{ ...props }
			icon={
				floating ? (
					<span className={ styles.face }>
						<XIcon />
					</span>
				) : (
					<XIcon />
				)
			}
			label={ label }
			data-slot="attachment-remove"
			data-dismiss-variant={ variant }
			variant={ floating ? 'ghost' : 'muted-ghost' }
			data-color-scheme={ floating ? 'light' : undefined }
			size="compact"
			shape="round"
			className={ clsx( floating && styles.remove, className ) }
		/>
	);
}

export { DismissButton as AttachmentRemoveButton };

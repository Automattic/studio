import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';
import type { ComponentType } from 'react';

// A mode the composer is in; hovering offers to remove it.
export function ModeChip( {
	icon: ModeIcon,
	label,
	onRemove,
}: {
	icon: ComponentType< { className?: string } >;
	label: string;
	onRemove: () => void;
} ) {
	const removeLabel = sprintf(
		/* translators: %s: name of a composer mode, e.g. "Auto". */
		__( 'Remove %s' ),
		label
	);
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="muted"
						className={ styles.modeChip }
						aria-label={ removeLabel }
						onClick={ onRemove }
					/>
				}
			>
				<span className={ styles.modeChipIcon } data-icon="inline-start">
					<ModeIcon />
					<XIcon />
				</span>
				{ label }
			</TooltipTrigger>
			<TooltipContent>{ removeLabel }</TooltipContent>
		</Tooltip>
	);
}

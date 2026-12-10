import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';
import type { ComponentType } from 'react';

// A mode the composer is in; hovering offers to remove it, when it can be removed.
export function ModeChip( {
	icon: ModeIcon,
	label,
	description,
	onRemove,
	disabled,
}: {
	icon: ComponentType< { className?: string } >;
	label: string;
	// What the mode does, shown when it can't be removed.
	description?: string;
	onRemove?: () => void;
	disabled?: boolean;
} ) {
	if ( ! onRemove ) {
		return (
			<Tooltip>
				<TooltipTrigger render={ <Button variant="muted" disabled={ disabled } /> }>
					<span className={ styles.fixedIcon } data-icon="inline-start">
						<ModeIcon />
					</span>
					{ label }
				</TooltipTrigger>
				{ description ? <TooltipContent>{ description }</TooltipContent> : null }
			</Tooltip>
		);
	}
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
						disabled={ disabled }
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

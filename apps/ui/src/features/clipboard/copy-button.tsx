import { IconButton, Tooltip, TooltipContent, TooltipTrigger, VisuallyHidden } from '@studio/ds';
import { CheckIcon, DuplicateIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

import { useState, type ComponentProps, type Ref } from 'react';
import { useCopyText } from '@/data/host/use-copy-text';

export function CopyButton( {
	text,
	label,
	className,
	keepTooltipOpenOnCopy = true,
	size,
	disabled,
	ref,
	onCopy,
}: {
	text: string;
	label: string;
	className?: string;
	keepTooltipOpenOnCopy?: boolean;
	size?: ComponentProps< typeof IconButton >[ 'size' ];
	disabled?: boolean;
	ref?: Ref< HTMLButtonElement >;
	onCopy?: () => void;
} ) {
	const { copied, copy } = useCopyText( text );
	const [ hovered, setHovered ] = useState( false );
	const Icon = copied ? CheckIcon : DuplicateIcon;
	return (
		<>
			<Tooltip open={ hovered || ( keepTooltipOpenOnCopy && copied ) } onOpenChange={ setHovered }>
				<TooltipTrigger
					render={
						<IconButton
							ref={ ref }
							variant="muted-ghost"
							icon={ <Icon /> }
							tooltip={ false }
							focusableWhenDisabled={ false }
							size={ size }
							className={ className }
							label={ label }
							disabled={ disabled }
							onClick={ () => {
								onCopy?.();
								copy();
							} }
						/>
					}
				/>
				<TooltipContent>{ copied ? __( 'Copied' ) : label }</TooltipContent>
			</Tooltip>
			<VisuallyHidden role="status" aria-live="polite">
				{ copied ? __( 'Copied' ) : '' }
			</VisuallyHidden>
		</>
	);
}

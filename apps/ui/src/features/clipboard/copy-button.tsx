import { IconButton, Tooltip, TooltipContent, TooltipTrigger, VisuallyHidden } from '@studio/ds';
import { CheckIcon, DuplicateIcon, LinkIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

import { useState, type ComponentProps, type Ref } from 'react';
import { useCopyText } from '@/data/host/use-copy-text';

type CopyTarget = { text: string; appLink?: never } | { appLink: string; text?: never };

export function CopyButton( {
	text,
	appLink,
	label,
	className,
	keepTooltipOpenOnCopy = true,
	size,
	disabled,
	ref,
}: CopyTarget & {
	label: string;
	className?: string;
	keepTooltipOpenOnCopy?: boolean;
	size?: ComponentProps< typeof IconButton >[ 'size' ];
	disabled?: boolean;
	ref?: Ref< HTMLButtonElement >;
} ) {
	const { copied, copy } = useCopyText( appLink !== undefined ? appLink : text );
	const [ hovered, setHovered ] = useState( false );
	const Icon = copied ? CheckIcon : appLink !== undefined ? LinkIcon : DuplicateIcon;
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
							data-copied={ copied || undefined }
							label={ label }
							disabled={ disabled }
							onClick={ copy }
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

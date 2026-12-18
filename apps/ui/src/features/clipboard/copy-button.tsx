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
	tooltipLabel = label,
	className,
	keepTooltipOpenOnCopy = true,
	size,
	variant = 'muted-ghost',
	disabled,
	ref,
	onCopy,
}: CopyTarget & {
	label: string;
	tooltipLabel?: string;
	className?: string;
	keepTooltipOpenOnCopy?: boolean;
	size?: ComponentProps< typeof IconButton >[ 'size' ];
	variant?: ComponentProps< typeof IconButton >[ 'variant' ];
	disabled?: boolean;
	ref?: Ref< HTMLButtonElement >;
	onCopy?: () => void;
} ) {
	const { copied, feedbackSequence, copy } = useCopyText( appLink !== undefined ? appLink : text );
	const [ hovered, setHovered ] = useState( false );
	const [ dismissedFeedback, setDismissedFeedback ] = useState< number >();
	const showCopyTooltip = keepTooltipOpenOnCopy && copied && feedbackSequence !== dismissedFeedback;
	const Icon = copied ? CheckIcon : appLink !== undefined ? LinkIcon : DuplicateIcon;
	return (
		<>
			<Tooltip
				open={ hovered || showCopyTooltip }
				onOpenChange={ ( open, { reason } ) => {
					setHovered( open );
					if ( reason === 'escape-key' ) setDismissedFeedback( feedbackSequence );
				} }
			>
				<TooltipTrigger
					render={
						<IconButton
							ref={ ref }
							variant={ variant }
							icon={ <Icon /> }
							tooltip={ false }
							focusableWhenDisabled={ false }
							size={ size }
							className={ className }
							data-copied={ copied || undefined }
							label={ label }
							disabled={ disabled }
							onClick={ () => {
								onCopy?.();
								void copy();
							} }
						/>
					}
				/>
				<TooltipContent>{ copied ? __( 'Copied' ) : tooltipLabel }</TooltipContent>
			</Tooltip>
			<VisuallyHidden role="status" aria-live="polite">
				{ copied && <span key={ feedbackSequence }>{ __( 'Copied' ) }</span> }
			</VisuallyHidden>
		</>
	);
}

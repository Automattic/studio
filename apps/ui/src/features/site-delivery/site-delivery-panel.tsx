import { Popover, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { useRef } from 'react';
import styles from './style.module.css';
import type { ComponentProps, ReactElement } from 'react';

export function SiteDeliveryTrigger( {
	button,
	tooltip,
	tooltipDisabled,
}: {
	button: ReactElement;
	tooltip: string;
	tooltipDisabled?: boolean;
} ) {
	return (
		<Tooltip disabled={ tooltipDisabled }>
			<TooltipTrigger render={ <Popover.Trigger render={ button } /> } />
			<TooltipContent>{ tooltip }</TooltipContent>
		</Tooltip>
	);
}

export function SiteDeliveryPanel( {
	label,
	stopped = false,
	initialFocus = false,
	...props
}: Pick<
	ComponentProps< typeof Popover.Popup >,
	'children' | 'instant' | 'initialFocus' | 'finalFocus'
> & { label: string; stopped?: boolean } ) {
	const anchor = useRef< HTMLSpanElement >( null );
	return (
		<>
			<span
				ref={ anchor }
				className={ styles.publishAnchor }
				data-site-stopped={ stopped || undefined }
				aria-hidden="true"
			/>
			<Popover.Popup
				anchor={ anchor }
				aria-label={ label }
				sideOffset={ 0 }
				align="end"
				backdrop
				className={ styles.publishPopover }
				initialFocus={ initialFocus }
				{ ...props }
			/>
		</>
	);
}

import {
	Button,
	IconButton,
	Kbd,
	NotificationDot,
	Tooltip,
	TooltipTrigger,
	TooltipContent,
} from '@studio/ds';
import { AnnotateIcon } from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut } from '@wordpress/keycodes';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { isDialogOpen, isShortcut } from '@/lib/keyboard';
import styles from './annotate-button.module.css';

export function AnnotateButton( {
	variant = 'accent-ghost',
	text,
	active,
	disabled,
	disabledReason,
	onClick,
	annotationCount = 0,
	pageTools = false,
}: {
	variant?: 'accent-ghost' | 'outline';
	text?: string;
	active: boolean;
	disabled: boolean;
	disabledReason?: string;
	onClick: () => void;
	annotationCount?: number;
	pageTools?: boolean;
} ) {
	const modeButton = useRef< HTMLButtonElement >( null );
	const [ tooltipOpen, setTooltipOpen ] = useState( false );
	const toggleShortcut = ariaKeyShortcut.primaryShift( '.' );
	const label = active ? __( 'Stop annotating' ) : __( 'Annotate' );
	const accessibleName = text ?? __( 'Annotate' );
	const description = pageTools
		? __( 'Point or draw to suggest a change.' )
		: __( 'Point to something you’d like to change.' );
	useEffect( () => {
		if ( disabled ) return;
		const toggleFromKeyboard = ( event: KeyboardEvent ) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				! isShortcut( event, '.', 'shift' ) ||
				( isDialogOpen() && ! modeButton.current?.closest( '[role="dialog"][data-open]' ) ) ||
				modeButton.current?.closest( '[inert], [aria-hidden="true"]' )
			)
				return;
			event.preventDefault();
			modeButton.current?.click();
		};
		document.addEventListener( 'keydown', toggleFromKeyboard );
		return () => document.removeEventListener( 'keydown', toggleFromKeyboard );
	}, [ disabled ] );

	const icon = (
		<span className={ styles.icon } data-icon={ text ? 'inline-start' : undefined }>
			<AnnotateIcon />
			{ annotationCount > 0 && <NotificationDot position="icon" /> }
		</span>
	);
	const buttonProps = {
		ref: modeButton,
		'data-tour': 'annotate',
		className: styles.button,
		variant,
		'aria-keyshortcuts': active ? `Escape ${ toggleShortcut }` : toggleShortcut,
		'aria-pressed': active,
		'aria-description': disabled
			? disabledReason
			: annotationCount
			? sprintf(
					_n( '%d annotation ready to send', '%d annotations ready to send', annotationCount ),
					annotationCount
			  )
			: active
			? __( 'Stop annotating. Your notes will be kept.' )
			: description,
		disabled,
		focusableWhenDisabled: false,
		onMouseDown: ( event: MouseEvent< HTMLButtonElement > ) => {
			// Keep focus in the preview so open menus survive the toolbar click.
			if ( event.button === 0 ) event.preventDefault();
		},
		onClick,
	};

	return (
		<Tooltip
			open={ tooltipOpen }
			onOpenChange={ ( open, details ) => {
				if ( active && details.reason === 'escape-key' ) {
					// Keep Escape available to the annotation overlay.
					details.cancel();
					details.allowPropagation();
				}
				setTooltipOpen( open );
			} }
		>
			<TooltipTrigger
				render={
					text ? (
						<Button { ...buttonProps } aria-label={ accessibleName }>
							{ icon }
							{ text }
						</Button>
					) : (
						<IconButton
							{ ...buttonProps }
							tooltip={ false }
							icon={ icon }
							label={ accessibleName }
						/>
					)
				}
			/>
			<TooltipContent side="bottom">
				{ disabledReason ? (
					disabledReason
				) : (
					<>
						{ active ? label : description }
						{ ! disabled && (
							<Kbd>{ active ? __( 'Esc' ) : displayShortcut.primaryShift( '.' ) }</Kbd>
						) }
					</>
				) }
			</TooltipContent>
		</Tooltip>
	);
}

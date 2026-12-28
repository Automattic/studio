import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useId } from 'react';
import { XIcon } from '../../icons';
import { Badge } from '../badge';
import { Button, IconButton } from '../button';
import * as Popover from '../popover';
import styles from './style.module.css';
import type { ComponentProps, KeyboardEventHandler, MouseEventHandler, ReactNode } from 'react';

export const Root = Popover.Root;
export const Trigger = Popover.Trigger;

export function Popup( {
	title,
	description,
	descriptionId: providedDescriptionId,
	footer,
	badge,
	dismissLabel,
	onDismiss,
	className,
	...props
}: Omit< ComponentProps< typeof Popover.Popup >, 'children' | 'aria-describedby' > & {
	title: string;
	description: string;
	descriptionId?: string;
	footer?: ReactNode;
	badge?: string;
	/** Names a dismissal that does more than close the tip, and shows it as a tooltip. */
	dismissLabel?: string;
	onDismiss?: () => void;
} ) {
	const generatedId = useId();
	const descriptionId = providedDescriptionId ?? generatedId;
	return (
		<Popover.Popup
			arrowPadding={ 24 }
			className={ clsx( styles.card, className ) }
			{ ...props }
			aria-describedby={ descriptionId }
			data-color-scheme="light"
			preserveWindowDrag
		>
			<Popover.Arrow className={ styles.arrow }>
				<svg width="36" height="16" viewBox="0 0 36 16" fill="none" aria-hidden="true">
					<path
						d="M0 14C10 14 11 8 14 4C15.5 1.5 16.25 1 18 1S20.5 1.5 22 4C25 8 26 14 36 14V16H0Z"
						fill="var(--popover)"
					/>
					<path
						d="M0 14C10 14 11 8 14 4C15.5 1.5 16.25 1 18 1S20.5 1.5 22 4C25 8 26 14 36 14"
						className={ styles.arrowOutline }
					/>
				</svg>
			</Popover.Arrow>
			{ onDismiss ? (
				<IconButton
					className={ styles.dismiss }
					icon={ <XIcon /> }
					label={ dismissLabel ?? __( 'Dismiss tip' ) }
					tooltip={ !! dismissLabel }
					onClick={ onDismiss }
				/>
			) : null }
			<div className={ styles.copy }>
				<div className={ styles.heading }>
					<Popover.Title>{ title }</Popover.Title>
					{ badge ? (
						<Badge variant="on-accent" size="xs">
							{ badge }
						</Badge>
					) : null }
				</div>
				<Popover.Description id={ descriptionId }>{ description }</Popover.Description>
			</div>
			{ footer ? <div className={ styles.footer }>{ footer }</div> : null }
		</Popover.Popup>
	);
}

export function Navigation( {
	stepLabel,
	nextLabel = __( 'Next' ),
	skipLabel = __( 'Skip' ),
	onNext,
	onNextKeyDown,
	onSkip,
}: {
	stepLabel?: string;
	nextLabel?: string;
	skipLabel?: string;
	onNext: MouseEventHandler< HTMLButtonElement >;
	onNextKeyDown?: KeyboardEventHandler< HTMLButtonElement >;
	onSkip?: MouseEventHandler< HTMLButtonElement >;
} ) {
	return (
		<div className={ styles.navigation }>
			{ stepLabel ? (
				<span className={ styles.progress } role="status">
					{ stepLabel }
				</span>
			) : null }
			<div className={ styles.actions }>
				{ onSkip ? (
					<Button variant="ghost" onClick={ onSkip }>
						{ skipLabel }
					</Button>
				) : null }
				<Button variant="accent" onClick={ onNext } onKeyDown={ onNextKeyDown }>
					{ nextLabel }
				</Button>
			</div>
		</div>
	);
}

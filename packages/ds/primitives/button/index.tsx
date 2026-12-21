import { Button as BaseButton } from '@base-ui/react/button';
import { clsx } from 'clsx';
import { CheckIcon } from '../../icons';
import { Kbd } from '../kbd';
import { Spinner } from '../spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip';
import styles from './style.module.css';
import type { ComponentProps, ReactElement, ReactNode } from 'react';

export type ButtonVariant =
	| 'neutral'
	| 'accent'
	| 'outline'
	| 'segmented'
	| 'muted'
	| 'ghost'
	| 'accent-ghost'
	| 'muted-ghost'
	| 'destructive'
	| 'inline-link'
	| 'inline-text'
	| 'inline-accent'
	| 'unstyled';

export type ButtonProps = ComponentProps< typeof BaseButton > & {
	variant?: ButtonVariant;
	size?: 'xl' | 'inline';
	shape?: 'round';
	layout?: 'row' | 'inline';
	disabledAppearance?: 'icon' | 'outline';
	/** Whether an expanded or pressed ARIA state keeps the button highlighted. */
	highlightOnToggle?: boolean;
	/** Uses a destructive foreground on interaction, or at rest as well with 'always'. */
	destructive?: boolean | 'always';
	/** Disables the button and leads its label with a spinner. */
	loading?: boolean;
	/** Replaces the visible label with a centered spinner while preserving its width. */
	loadingMode?: 'leading' | 'replace';
	/** The spinner's accessible label while `loading`. */
	loadingAnnouncement?: string;
};

export function Button( {
	variant = 'outline',
	size,
	shape,
	layout,
	disabledAppearance,
	highlightOnToggle = true,
	destructive = false,
	loading = false,
	loadingMode = 'leading',
	loadingAnnouncement,
	disabled,
	focusableWhenDisabled,
	className,
	children,
	...props
}: ButtonProps ) {
	return (
		<BaseButton
			data-slot="button"
			data-variant={ variant }
			data-size={ size }
			data-shape={ shape }
			data-layout={ layout }
			data-disabled-appearance={ disabledAppearance }
			data-toggle-highlight={ highlightOnToggle ? undefined : 'false' }
			data-destructive={ destructive || undefined }
			data-loading-mode={ loadingMode === 'replace' ? loadingMode : undefined }
			aria-busy={ loading || undefined }
			disabled={ disabled || loading }
			focusableWhenDisabled={ loading || focusableWhenDisabled }
			className={ clsx( styles.button, className ) }
			{ ...props }
		>
			{ loading && (
				<Spinner
					data-icon={ loadingMode === 'leading' ? 'inline-start' : undefined }
					aria-hidden={ ! loadingAnnouncement || undefined }
					aria-label={ loadingAnnouncement }
				/>
			) }
			{ loadingMode === 'replace' ? (
				<span className={ styles.loadingLabel }>{ children }</span>
			) : (
				children
			) }
		</BaseButton>
	);
}

/** A shortcut row can trigger an action or label a native form control. */
export function ShortcutButton( {
	variant = 'muted',
	children,
	shortcut,
	shortcutPosition = 'end',
	...props
}: {
	shortcut?: string;
	shortcutPosition?: 'start' | 'end';
	variant?: 'muted' | 'ghost' | 'muted-ghost';
} & (
	| {
			input: ReactElement< ComponentProps< 'input' | 'textarea' > >;
			selected?: boolean;
			media?: ReactNode;
			children?: ReactNode;
	  }
	| ( { children: ReactNode } & Pick< ButtonProps, 'onClick' | 'aria-describedby' | 'disabled' > )
) ) {
	const selected = 'input' in props && props.selected;
	const leading = shortcutPosition === 'start';
	const keycap = shortcut ? (
		<Kbd variant="inset" className={ leading ? styles.leadingShortcut : undefined }>
			{ shortcut }
		</Kbd>
	) : null;
	const content = (
		<>
			{ leading && keycap }
			{ 'input' in props && props.input }
			{ children }
			{ ! leading && ! selected && keycap }
		</>
	);
	if ( 'input' in props ) {
		return (
			<label
				className={ clsx( styles.button, styles.choiceButton ) }
				data-variant={ variant }
				data-layout="inline"
				data-disabled={ props.input.props.disabled || undefined }
				data-selected={ selected || undefined }
				data-media={ props.media ? true : undefined }
			>
				{ props.media }
				{ content }
				{ ( leading || selected ) && (
					<span className={ styles.shortcutCheck }>{ selected && <CheckIcon /> }</span>
				) }
			</label>
		);
	}
	return (
		<Button variant={ variant } layout="inline" aria-keyshortcuts={ shortcut } { ...props }>
			{ content }
		</Button>
	);
}

/** A native radio choice with the outline button's interaction states. */
export function RadioButton( {
	children,
	className,
	size,
	...props
}: Omit< ComponentProps< 'input' >, 'type' | 'size' > & {
	children: ReactNode;
	size?: Extract< ButtonProps[ 'size' ], 'xl' >;
} ) {
	return (
		<label
			className={ clsx( styles.button, styles.choiceButton, className ) }
			data-variant="outline"
			data-size={ size }
		>
			<input type="radio" { ...props } />
			{ children }
		</label>
	);
}

export function ToolbarButton( { className, ...props }: ButtonProps ) {
	return (
		<Button variant="ghost" className={ clsx( styles.toolbarButton, className ) } { ...props } />
	);
}

type Shortcut = { displayShortcut: string; ariaKeyShortcut: string };

type IconButtonProps = Omit< ButtonProps, 'size' | 'layout' | 'aria-label' | 'aria-labelledby' > & {
	size?: 'compact' | 'sm';
	icon: ReactNode;
	/** The accessible name and default tooltip text. */
	label: string;
	shortcut?: Shortcut;
	tooltip?: boolean;
	tooltipLabel?: string;
	tooltipSideOffset?: ComponentProps< typeof TooltipContent >[ 'sideOffset' ];
	tooltipSide?: ComponentProps< typeof TooltipContent >[ 'side' ];
};

/** An icon-only Button with a stable accessible name, even while its tooltip changes. */
export function IconButton( {
	icon,
	label,
	shortcut,
	tooltip = true,
	tooltipLabel = label,
	tooltipSide = 'top',
	tooltipSideOffset,
	variant = 'ghost',
	size,
	children,
	...props
}: IconButtonProps ) {
	const button = (
		<Button
			variant={ variant }
			data-icon-button={ size ?? '' }
			aria-keyshortcuts={ shortcut?.ariaKeyShortcut }
			focusableWhenDisabled
			{ ...props }
			aria-labelledby={ undefined }
			aria-label={ label }
		>
			{ icon }
			{ children }
		</Button>
	);
	if ( ! tooltip ) {
		return button;
	}
	return (
		<Tooltip>
			<TooltipTrigger render={ button } />
			<TooltipContent side={ tooltipSide } sideOffset={ tooltipSideOffset }>
				{ tooltipLabel }
				{ shortcut && <Kbd>{ shortcut.displayShortcut }</Kbd> }
			</TooltipContent>
		</Tooltip>
	);
}

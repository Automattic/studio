import { Popover as BasePopover } from '@base-ui/react/popover';
import { clsx } from 'clsx';
import { FloatingSurface } from '../surface';
import tooltipStyles from '../tooltip/style.module.css';
import styles from './style.module.css';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';

export const Root = BasePopover.Root;
export const Trigger = BasePopover.Trigger;
export const Arrow = BasePopover.Arrow;
export function Title( { className, ...props }: ComponentProps< typeof BasePopover.Title > ) {
	return <BasePopover.Title { ...props } className={ clsx( styles.title, className ) } />;
}

export function Description( {
	className,
	...props
}: ComponentProps< typeof BasePopover.Description > ) {
	return (
		<BasePopover.Description { ...props } className={ clsx( styles.description, className ) } />
	);
}

type PositionerProps = ComponentProps< typeof BasePopover.Positioner >;
type PopupProps = ComponentProps< typeof BasePopover.Popup >;

// A command sheet sits on the composer's surface, spans its anchor and stays above it.
const COMMANDS_COLLISION_AVOIDANCE = {
	side: 'none',
	align: 'shift',
	fallbackAxisSide: 'none',
} as const;

/** Portal + Positioner + Popup on the floating surface, its content themed to match. */
export function Popup( {
	children,
	side = 'bottom',
	align = 'start',
	sideOffset = 4,
	alignOffset,
	arrowPadding,
	collisionPadding,
	anchor,
	backdrop = false,
	keepMounted = false,
	container,
	className,
	style,
	initialFocus,
	finalFocus,
	variant = 'floating',
	instant = false,
	'data-color-scheme': colorScheme,
	preserveWindowDrag = false,
	'aria-label': ariaLabel,
	'aria-describedby': ariaDescribedBy,
	'aria-hidden': ariaHidden,
	inert,
}: {
	children: ReactNode;
	side?: PositionerProps[ 'side' ];
	align?: PositionerProps[ 'align' ];
	sideOffset?: number;
	alignOffset?: number;
	arrowPadding?: PositionerProps[ 'arrowPadding' ];
	collisionPadding?: PositionerProps[ 'collisionPadding' ];
	anchor?: PositionerProps[ 'anchor' ];
	// Catches outside clicks that would otherwise land in a webview and never dismiss it.
	backdrop?: boolean;
	keepMounted?: boolean;
	container?: ComponentProps< typeof BasePopover.Portal >[ 'container' ];
	className?: string;
	style?: CSSProperties;
	initialFocus?: PopupProps[ 'initialFocus' ];
	finalFocus?: PopupProps[ 'finalFocus' ];
	variant?: 'floating' | 'compact' | 'commands' | 'tooltip';
	instant?: boolean;
	'data-color-scheme'?: 'light' | 'dark';
	preserveWindowDrag?: boolean;
	'aria-label'?: string;
	'aria-describedby'?: string;
	'aria-hidden'?: PopupProps[ 'aria-hidden' ];
	inert?: boolean;
} ) {
	const commands = variant === 'commands';
	return (
		<BasePopover.Portal keepMounted={ keepMounted } container={ container }>
			{ backdrop ? <BasePopover.Backdrop className={ styles.backdrop } /> : null }
			{ /* Fixed, so a popup sliding in from off-screen can't scroll the page sideways. */ }
			<BasePopover.Positioner
				positionMethod="fixed"
				data-color-scheme={ colorScheme }
				style={ colorScheme ? ( { '--accent-fill': 'initial' } as CSSProperties ) : undefined }
				side={ side }
				align={ align }
				sideOffset={ sideOffset }
				alignOffset={ alignOffset }
				arrowPadding={ arrowPadding }
				anchor={ anchor }
				collisionAvoidance={ commands ? COMMANDS_COLLISION_AVOIDANCE : undefined }
				collisionPadding={ collisionPadding ?? ( commands ? 5 : undefined ) }
				className={ styles.positioner }
			>
				<BasePopover.Popup
					data-slot="popover-content"
					data-preserve-window-drag={ preserveWindowDrag || undefined }
					data-instant={ instant || undefined }
					initialFocus={ initialFocus }
					finalFocus={ finalFocus }
					aria-label={ ariaLabel }
					aria-describedby={ ariaDescribedBy }
					aria-hidden={ ariaHidden }
					inert={ inert }
					render={
						commands ? (
							<div className={ clsx( styles.commands, className ) } style={ style } />
						) : variant === 'tooltip' ? (
							<div className={ clsx( tooltipStyles.content, className ) } style={ style } />
						) : (
							<FloatingSurface
								className={ clsx( variant === 'compact' && styles.compact, className ) }
								style={ style }
							/>
						)
					}
				>
					{ children }
				</BasePopover.Popup>
			</BasePopover.Positioner>
		</BasePopover.Portal>
	);
}

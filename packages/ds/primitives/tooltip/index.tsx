import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { clsx } from 'clsx';
import { createContext, Fragment, useContext } from 'react';
import { Kbd } from '../kbd';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export const TooltipPortalContainer =
	createContext< ComponentProps< typeof BaseTooltip.Portal >[ 'container' ] >( undefined );

export function TooltipProvider( {
	delay = 700,
	timeout = 400,
	...props
}: ComponentProps< typeof BaseTooltip.Provider > ) {
	return <BaseTooltip.Provider delay={ delay } timeout={ timeout } { ...props } />;
}

export const Tooltip = BaseTooltip.Root;
export const TooltipTrigger = BaseTooltip.Trigger;

type PositionerProps = ComponentProps< typeof BaseTooltip.Positioner >;

export function TooltipContent( {
	className,
	motion = 'tooltip',
	side = 'top',
	sideOffset = 4,
	align = 'center',
	alignOffset = 0,
	...props
}: ComponentProps< typeof BaseTooltip.Popup > &
	Pick< PositionerProps, 'align' | 'alignOffset' | 'side' | 'sideOffset' > & {
		motion?: 'tooltip' | 'popover';
	} ) {
	const container = useContext( TooltipPortalContainer );
	return (
		<BaseTooltip.Portal container={ container }>
			<BaseTooltip.Positioner
				align={ align }
				alignOffset={ alignOffset }
				side={ side }
				sideOffset={ sideOffset }
				className={ styles.positioner }
			>
				<BaseTooltip.Popup
					data-slot="tooltip-content"
					className={ clsx(
						styles.content,
						motion === 'popover' ? styles.popoverMotion : styles.tooltipMotion,
						className
					) }
					{ ...props }
				/>
			</BaseTooltip.Positioner>
		</BaseTooltip.Portal>
	);
}

export function TooltipShortcutContent( {
	shortcuts,
	className,
	...props
}: Omit< ComponentProps< typeof TooltipContent >, 'children' > & {
	shortcuts: readonly { label: ReactNode; shortcut: string }[];
} ) {
	return (
		<TooltipContent { ...props } className={ clsx( styles.shortcutList, className ) }>
			{ shortcuts.map( ( { label, shortcut }, index ) => (
				<Fragment key={ shortcut }>
					{ index > 0 && <span className={ styles.shortcutSeparator } aria-hidden="true" /> }
					<span className={ styles.shortcutRow }>
						{ label }
						<Kbd>{ shortcut }</Kbd>
					</span>
				</Fragment>
			) ) }
		</TooltipContent>
	);
}

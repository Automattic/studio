import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { clsx } from 'clsx';

import { createContext, forwardRef, useContext } from 'react';
import { CheckIcon, ChevronDownIcon } from '../../icons';
import { Button } from '../button';
import { submenuPlacement } from '../surface/placement';
import surface from '../surface/style.module.css';
import styles from './style.module.css';
import type { ComponentPropsWithoutRef, ElementRef, ReactNode } from 'react';

export const CollisionPaddingContext =
	createContext< ComponentPropsWithoutRef< typeof BaseMenu.Positioner >[ 'collisionPadding' ] >(
		undefined
	);

export const Root = BaseMenu.Root;
export const Trigger = BaseMenu.Trigger;
export const Group = BaseMenu.Group;
export const RadioGroup = BaseMenu.RadioGroup;
export const SubmenuRoot = BaseMenu.SubmenuRoot;
export const ContextMenuRoot = BaseContextMenu.Root;

/** Opens its menu on right-click, and from the keyboard with Shift+F10 or the context menu key. */
export const ContextMenuTrigger = forwardRef<
	ElementRef< typeof BaseContextMenu.Trigger >,
	ComponentPropsWithoutRef< typeof BaseContextMenu.Trigger >
>( function ContextMenuTrigger( { onKeyDown, ...props }, ref ) {
	return (
		<BaseContextMenu.Trigger
			ref={ ref }
			onKeyDown={ ( event ) => {
				onKeyDown?.( event );
				if (
					event.defaultPrevented ||
					! ( event.key === 'ContextMenu' || ( event.shiftKey && event.key === 'F10' ) )
				) {
					return;
				}
				event.preventDefault();
				const target = event.target as HTMLElement;
				const { left, bottom } = target.getBoundingClientRect();
				target.dispatchEvent(
					new MouseEvent( 'contextmenu', {
						bubbles: true,
						cancelable: true,
						clientX: left,
						clientY: bottom,
					} )
				);
			} }
			{ ...props }
		/>
	);
} );

type ContextPopupProps = Omit<
	ComponentPropsWithoutRef< typeof BaseMenu.Popup >,
	'render' | 'className' | 'children'
> & {
	children: ReactNode;
	className?: string;
};

type PopupProps = ContextPopupProps & {
	container?: ComponentPropsWithoutRef< typeof BaseMenu.Portal >[ 'container' ];
	/** Side relative to the trigger. Defaults to `bottom`. */
	side?: ComponentPropsWithoutRef< typeof BaseMenu.Positioner >[ 'side' ];
	anchor?: ComponentPropsWithoutRef< typeof BaseMenu.Positioner >[ 'anchor' ];
	align?: 'start' | 'center' | 'end';
	sideOffset?: number;
	alignOffset?: number;
	collisionAvoidance?: ComponentPropsWithoutRef<
		typeof BaseMenu.Positioner
	>[ 'collisionAvoidance' ];
};

/**
 * Wraps Portal + Positioner + Popup so consumers only need one component.
 */
export function Popup( {
	children,
	container,
	side = 'bottom',
	anchor,
	align = 'start',
	sideOffset = 4,
	alignOffset,
	collisionAvoidance,
	className,
	...props
}: PopupProps ) {
	const collisionPadding = useContext( CollisionPaddingContext );
	return (
		<BaseMenu.Portal container={ container }>
			<BaseMenu.Positioner
				collisionPadding={ collisionPadding }
				side={ side }
				anchor={ anchor }
				align={ align }
				sideOffset={ sideOffset }
				alignOffset={ alignOffset }
				collisionAvoidance={ collisionAvoidance }
				className={ styles.positioner }
			>
				<BaseMenu.Popup
					render={
						<div
							className={ clsx(
								surface.floating,
								surface.popup,
								surface.padded,
								styles.popup,
								collisionPadding !== undefined && styles.boundedPopup,
								className
							) }
						/>
					}
					{ ...props }
				>
					{ children }
				</BaseMenu.Popup>
			</BaseMenu.Positioner>
		</BaseMenu.Portal>
	);
}

/** A submenu's popup, opening outward with its first item level with the trigger. */
export function SubmenuPopup( props: Omit< PopupProps, 'side' | 'align' > ) {
	return <Popup { ...submenuPlacement } { ...props } />;
}

/** Popup for context menus, anchored at the pointer and opening to its right. */
export function ContextPopup( { children, className, ...props }: ContextPopupProps ) {
	const collisionPadding = useContext( CollisionPaddingContext );
	return (
		<BaseMenu.Portal>
			<BaseMenu.Positioner
				collisionPadding={ collisionPadding }
				side="right"
				align="start"
				alignOffset={ 4 }
				className={ styles.positioner }
			>
				<BaseMenu.Popup
					render={
						<div
							className={ clsx(
								surface.floating,
								surface.popup,
								surface.padded,
								styles.popup,
								collisionPadding !== undefined && styles.boundedPopup,
								className
							) }
						/>
					}
					{ ...props }
				>
					{ children }
				</BaseMenu.Popup>
			</BaseMenu.Positioner>
		</BaseMenu.Portal>
	);
}

type ItemProps = ComponentPropsWithoutRef< typeof BaseMenu.Item > & {
	/** Renders the item in error colors, for actions that destroy data. */
	destructive?: boolean;
};

export const Item = forwardRef< ElementRef< typeof BaseMenu.Item >, ItemProps >( function Item(
	{ className, children, destructive, ...props },
	ref
) {
	return (
		<BaseMenu.Item
			ref={ ref }
			className={ clsx( surface.item, destructive && styles.destructive, className ) }
			{ ...props }
		>
			{ children }
		</BaseMenu.Item>
	);
} );

/** A primary action at the bottom of a menu, included in arrow-key navigation. */
export function ActionButton( props: Pick< ItemProps, 'onClick' | 'children' > ) {
	return (
		<BaseMenu.Item
			nativeButton
			render={ <Button variant="accent" /> }
			className={ styles.actionButton }
			{ ...props }
		/>
	);
}

type SubmenuTriggerProps = ComponentPropsWithoutRef< typeof BaseMenu.SubmenuTrigger >;

export const SubmenuTrigger = forwardRef<
	ElementRef< typeof BaseMenu.SubmenuTrigger >,
	SubmenuTriggerProps
>( function SubmenuTrigger( { className, children, ...props }, ref ) {
	return (
		<BaseMenu.SubmenuTrigger ref={ ref } className={ clsx( surface.item, className ) } { ...props }>
			{ children }
			<ChevronDownIcon data-icon="inline-end" className={ styles.submenuChevron } />
		</BaseMenu.SubmenuTrigger>
	);
} );

export function Shortcut( { children }: { children: ReactNode } ) {
	return (
		<span className={ styles.shortcut } aria-hidden="true">
			{ children }
		</span>
	);
}

export function Separator( { className }: { className?: string } ) {
	return <BaseMenu.Separator className={ clsx( surface.separator, className ) } />;
}

export const RadioItem = forwardRef<
	ElementRef< typeof BaseMenu.RadioItem >,
	ComponentPropsWithoutRef< typeof BaseMenu.RadioItem >
>( function RadioItem( { className, children, ...props }, ref ) {
	return (
		<BaseMenu.RadioItem
			ref={ ref }
			closeOnClick
			className={ clsx( surface.item, className ) }
			{ ...props }
		>
			{ children }
			<BaseMenu.RadioItemIndicator data-icon="inline-end" className={ styles.checkIndicator }>
				<CheckIcon />
			</BaseMenu.RadioItemIndicator>
		</BaseMenu.RadioItem>
	);
} );

export const CheckboxItem = forwardRef<
	ElementRef< typeof BaseMenu.CheckboxItem >,
	ComponentPropsWithoutRef< typeof BaseMenu.CheckboxItem > & { showIndicator?: boolean }
>( function CheckboxItem( { className, children, showIndicator = true, ...props }, ref ) {
	return (
		<BaseMenu.CheckboxItem
			ref={ ref }
			className={ clsx( surface.item, styles.checkboxItem, className ) }
			{ ...props }
		>
			{ children }
			{ showIndicator ? (
				<BaseMenu.CheckboxItemIndicator
					keepMounted
					data-icon="inline-end"
					className={ styles.checkIndicator }
				>
					<CheckIcon />
				</BaseMenu.CheckboxItemIndicator>
			) : null }
		</BaseMenu.CheckboxItem>
	);
} );

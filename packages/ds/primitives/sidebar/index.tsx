import { useRender } from '@base-ui/react/use-render';
import { clsx } from 'clsx';
import { ChevronRightIcon } from '../../icons';
import { IconButton } from '../button';
import { Skeleton } from '../skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip';
import styles from './style.module.css';
import type { ComponentProps, CSSProperties } from 'react';

export function SidebarIconButton( props: ComponentProps< typeof IconButton > ) {
	return <IconButton variant="muted-ghost" { ...props } />;
}

/** A titled section of a sidebar, like Pinned or Sites. `open` spaces it for its unfolded rows. */
export function SidebarGroup( {
	open = false,
	className,
	...props
}: ComponentProps< 'div' > & { open?: boolean } ) {
	return (
		<div
			data-slot="sidebar-group"
			data-open={ open || undefined }
			className={ clsx( styles.group, className ) }
			{ ...props }
		/>
	);
}

/** A group's label row, holding its label and any group actions. */
export function SidebarGroupHeader( { className, ...props }: ComponentProps< 'div' > ) {
	return <div className={ clsx( styles.groupHeader, className ) } { ...props } />;
}

/**
 * A group's title. Given `expanded`, it is a button that folds the group, with
 * a chevron that shows on hover and stays while the group is folded.
 */
export function SidebarGroupLabel( {
	expanded,
	onExpandedChange,
	reorderable,
	children,
}: {
	expanded?: boolean;
	onExpandedChange?: ( expanded: boolean ) => void;
	reorderable?: boolean;
	children: string;
} ) {
	const title = (
		<span className={ styles.groupTitle } title={ children }>
			{ children }
		</span>
	);
	const keyShortcuts = reorderable ? 'ArrowUp ArrowDown' : undefined;
	if ( expanded === undefined ) {
		return (
			<span
				className={ styles.groupLabel }
				tabIndex={ reorderable ? 0 : undefined }
				aria-keyshortcuts={ keyShortcuts }
			>
				{ title }
			</span>
		);
	}
	return (
		<button
			type="button"
			className={ styles.groupLabel }
			aria-expanded={ expanded }
			aria-keyshortcuts={ keyShortcuts }
			onClick={ () => onExpandedChange?.( ! expanded ) }
		>
			{ title }
			<ChevronRightIcon />
		</button>
	);
}

export function SidebarMenu( { className, ...props }: ComponentProps< 'ul' > ) {
	return <ul data-slot="sidebar-menu" className={ clsx( styles.menu, className ) } { ...props } />;
}

/**
 * A row of a menu: its button, then its actions, then any nested menu. Right-click
 * menus and selection mark it `data-popup-open` and `data-selected`.
 */
export function SidebarMenuItem( { className, ...props }: ComponentProps< 'li' > ) {
	return (
		<li data-slot="sidebar-menu-item" className={ clsx( styles.item, className ) } { ...props } />
	);
}

/** Groups a site's button and actions separately from its nested menu. */
export function SidebarMenuRow( { className, ...props }: ComponentProps< 'div' > ) {
	return <div className={ clsx( styles.item, className ) } { ...props } />;
}

/**
 * A row's main control: an icon, then a label that truncates. `active` keeps it
 * highlighted, `inset` lines it up with a parent row's label, and `muted` dims
 * it. Rendered as another element, like a `div` holding its own buttons, it
 * shows their keyboard focus. A `tooltip` shows on hover, to the side.
 */
export function SidebarMenuButton( {
	render,
	active = false,
	inset = false,
	muted = false,
	tooltip,
	className,
	ref,
	...props
}: useRender.ComponentProps< 'button' > & {
	active?: boolean;
	inset?: boolean;
	muted?: boolean;
	tooltip?: string;
} ) {
	const element = useRender( {
		defaultTagName: 'button',
		render,
		ref,
		props: {
			type: render ? undefined : 'button',
			'data-slot': 'sidebar-menu-button',
			'data-active': active || undefined,
			'data-inset': inset || undefined,
			'data-muted': muted || undefined,
			className: clsx( styles.button, className ),
			...props,
		},
	} );
	if ( ! tooltip ) {
		return element;
	}
	return (
		<Tooltip>
			<TooltipTrigger render={ element } />
			<TooltipContent side="right">{ tooltip }</TooltipContent>
		</Tooltip>
	);
}

/** A row's label, cut short with an ellipsis. Rendered as a button, it is the row's own control. */
export function SidebarMenuLabel( {
	render,
	className,
	ref,
	...props
}: useRender.ComponentProps< 'span' > ) {
	return useRender( {
		defaultTagName: 'span',
		render,
		ref,
		props: { className: clsx( styles.label, className ), ...props },
	} );
}

/**
 * A row's trailing icon buttons, over its button's end. With `showOnHover` they
 * show while the row is hovered, focused or has its menu open. Busy buttons and
 * buttons with `data-always-visible` keep their slot when the row is idle.
 */
export function SidebarMenuActions( {
	showOnHover = false,
	className,
	...props
}: ComponentProps< 'span' > & { showOnHover?: boolean } ) {
	return (
		<span
			data-slot="sidebar-menu-actions"
			data-control-size="compact"
			data-show-on-hover={ showOnHover || undefined }
			className={ clsx( styles.actions, className ) }
			{ ...props }
		/>
	);
}

/** A placeholder row with a single bar of the given width. */
export function SidebarMenuSkeleton( { width }: { width: string } ) {
	return (
		<div className={ styles.skeleton }>
			<Skeleton
				className={ styles.skeletonLabel }
				style={ { '--skeleton-width': width } as CSSProperties }
			/>
		</div>
	);
}

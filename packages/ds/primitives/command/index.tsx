import { clsx } from 'clsx';
import { cloneElement, isValidElement, useId, useMemo } from 'react';
import { MarqueeLabel } from '../marquee-label';
import * as Popover from '../popover';
import styles from './style.module.css';
import type {
	ComponentProps,
	ComponentType,
	KeyboardEvent,
	ReactElement,
	ReactNode,
	Ref,
} from 'react';

export interface Command {
	value: string;
	label: string;
	ariaDescription?: string;
	description?: ReactNode;
	excerpt?: string;
	trailing?: ReactNode;
	icon: ComponentType< { className?: string } > | ReactElement;
	disabled?: boolean;
}

export interface CommandGroup {
	label: string;
	heading?: string;
	items: Command[];
}

function enabledItems( groups: CommandGroup[] ) {
	return groups.flatMap( ( group ) => group.items ).filter( ( item ) => ! item.disabled );
}

/** The highlighted item: the one asked for while it can be picked, else the first. */
export function getActiveCommand( groups: CommandGroup[], value?: string ) {
	const items = enabledItems( groups );
	return items.find( ( item ) => item.value === value ) ?? items[ 0 ];
}

/**
 * Arrow keys move the highlight round the list and Enter picks it; true when
 * handled. Typing in a textarea keeps Home and End and also picks with Tab.
 */
export function handleCommandKey(
	event: KeyboardEvent,
	groups: CommandGroup[],
	value: string | undefined,
	onHighlight: ( value: string ) => void,
	onSelect: ( value: string ) => void
) {
	const typing =
		event.target instanceof HTMLTextAreaElement ||
		( event.target instanceof HTMLElement &&
			event.target.getAttribute( 'contenteditable' ) === 'true' );
	const items = enabledItems( groups );
	const active = getActiveCommand( groups, value );
	if ( ! active ) {
		return false;
	}
	const index = items.indexOf( active );
	const target = {
		ArrowDown: items[ ( index + 1 ) % items.length ],
		ArrowUp: items[ ( index - 1 + items.length ) % items.length ],
		...( typing ? {} : { Home: items[ 0 ], End: items[ items.length - 1 ] } ),
	}[ event.key ];
	if ( target ) {
		event.preventDefault();
		onHighlight( target.value );
		const control = typing ? ( event.target as HTMLElement ) : event.currentTarget;
		const listId = control.getAttribute( 'aria-controls' ) ?? control.id;
		document
			.getElementById( `${ listId }-${ target.value }` )
			?.scrollIntoView?.( { block: 'nearest' } );
		return true;
	}
	if ( event.key === 'Enter' || ( typing && event.key === 'Tab' ) ) {
		event.preventDefault();
		onSelect( active.value );
		return true;
	}
	return false;
}

/**
 * A list of commands that always highlights one of them. It takes focus, or a
 * text field drives it through `handleCommandKey`; only the keyboard scrolls
 * it. Descriptions follow their label in sheets and align to the end in the command palette.
 */
export function CommandList( {
	label,
	groups,
	highlighted,
	onHighlight,
	onSelect,
	listRef,
	id: listId,
	tabIndex = 0,
	layout,
	wrapLabels,
	empty,
	className,
}: {
	label: string;
	groups: CommandGroup[];
	highlighted?: string;
	// `pointer` when the pointer moved onto the item, rather than the keyboard.
	onHighlight: ( value: string, source?: 'pointer' ) => void;
	onSelect: ( value: string ) => void;
	listRef?: Ref< HTMLDivElement >;
	id?: string;
	tabIndex?: number;
	layout?: 'palette';
	wrapLabels?: boolean;
	empty?: ReactNode;
	className?: string;
} ) {
	const fallbackId = useId();
	const id = listId ?? fallbackId;
	const active = getActiveCommand( groups, highlighted );
	// Moving the highlight should only render the previously and newly selected options.
	const shown = useMemo(
		() =>
			groups
				.filter( ( group ) => group.items.length )
				.map( ( { label, heading, items } ) => ( {
					label,
					heading,
					options: items.map(
						( {
							value,
							label: itemLabel,
							ariaDescription,
							description,
							excerpt,
							trailing,
							icon: Icon,
							disabled,
						} ) => (
							<div
								key={ value }
								id={ `${ id }-${ value }` }
								role="option"
								aria-label={ ariaDescription ? itemLabel : undefined }
								aria-description={ ariaDescription }
								data-marquee-row
								data-has-excerpt={ excerpt ? '' : undefined }
								aria-selected={ false }
								aria-disabled={ disabled || undefined }
								data-disabled={ disabled ? '' : undefined }
								className={ layout === 'palette' ? styles.menuItem : styles.item }
								onPointerMove={ () => ! disabled && onHighlight( value, 'pointer' ) }
								onMouseDown={ ( event ) => event.preventDefault() }
								onClick={ () => ! disabled && onSelect( value ) }
							>
								{ isValidElement( Icon ) ? (
									<span className={ styles.icon } data-icon="inline-start" aria-hidden="true">
										{ Icon }
									</span>
								) : (
									<Icon className={ styles.icon } />
								) }
								{ description ? (
									<span className={ styles.text }>
										<span className={ styles.label }>{ itemLabel }</span>
										<MarqueeLabel className={ styles.description }>{ description }</MarqueeLabel>
									</span>
								) : (
									<span className={ styles.label }>{ itemLabel }</span>
								) }
								{ excerpt && <span className={ styles.excerpt }>{ excerpt }</span> }
								{ trailing }
							</div>
						)
					),
				} ) ),
		[ groups, id, layout, onHighlight, onSelect ]
	);

	return (
		<div
			ref={ listRef }
			id={ id }
			role="listbox"
			tabIndex={ tabIndex }
			aria-label={ label }
			aria-activedescendant={ active ? `${ id }-${ active.value }` : undefined }
			data-layout={ layout }
			data-wrap-labels={ wrapLabels ? '' : undefined }
			className={ clsx( styles.list, className ) }
			onKeyDown={ ( event ) =>
				handleCommandKey( event, groups, active?.value, onHighlight, onSelect )
			}
		>
			{ shown.length === 0 && empty ? <div className={ styles.empty }>{ empty }</div> : null }
			{ shown.map( ( group ) => (
				<div key={ group.label } role="group" aria-label={ group.label }>
					{ group.heading ? (
						<div className={ styles.heading } aria-hidden="true">
							{ group.heading }
						</div>
					) : null }
					{ group.options.map( ( option ) =>
						option.key === active?.value
							? cloneElement( option, { 'aria-selected': true } )
							: option
					) }
				</div>
			) ) }
		</div>
	);
}

/**
 * A `CommandList` on a sheet above its anchor, as wide as it. `children` render inside the sheet,
 * so a menu among them opens as the sheet's own flyout.
 */
export function CommandSheet( {
	anchor,
	container,
	sideOffset,
	popupClassName,
	initialFocus,
	finalFocus,
	children,
	...list
}: ComponentProps< typeof CommandList > &
	Pick<
		ComponentProps< typeof Popover.Popup >,
		'container' | 'sideOffset' | 'initialFocus' | 'finalFocus'
	> & {
		anchor: ComponentProps< typeof Popover.Popup >[ 'anchor' ];
		popupClassName?: string;
		children?: ReactNode;
	} ) {
	return (
		<Popover.Popup
			variant="commands"
			side="top"
			anchor={ anchor }
			container={ container }
			sideOffset={ sideOffset }
			initialFocus={ initialFocus }
			finalFocus={ finalFocus }
			aria-label={ list.label }
			className={ clsx( styles.sheet, popupClassName ) }
		>
			<CommandList { ...list } />
			{ children }
		</Popover.Popup>
	);
}

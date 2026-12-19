import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	Fragment,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { getMotionDuration } from '../../theme';
import { useReorderAnimation } from './use-reorder-animation';
import { SidebarMenu } from '../sidebar';
import { VisuallyHidden } from '../visually-hidden';
import styles from './style.module.css';

type DragPreviewBounds = { top: number; bottom: number; height: number };

type DragSource = {
	id: string;
	pointerOffsetY: number;
	previewLeft: number;
	previewWidth: number;
	previewBackground?: string;
	previewBounds?: DragPreviewBounds;
};

type ExternalDropTarget = {
	element: HTMLElement;
	position?: 'before' | 'after';
};

type ActiveDrag = DragSource & {
	currentX: number;
	currentY: number;
	dropIndex: number;
	externalTarget?: ExternalDropTarget;
	pendingExternalDrop?: boolean;
	// Dropped: the preview flies into the row's new slot, which stays hidden
	// until it lands.
	landing?: boolean;
};

type DragCandidate = DragSource & {
	pointerId: number | undefined;
	startX: number;
	startY: number;
};

const AUTO_SCROLL_EDGE_PX = 40;
const AUTO_SCROLL_MAX_STEP_PX = 12;

function isSameOrder( a: string[], b: string[] ) {
	return a.length === b.length && a.every( ( id, index ) => id === b[ index ] );
}

function insertIdAtIndex( ids: string[], movedId: string, targetIndex: number ) {
	const fromIndex = ids.indexOf( movedId );
	if ( fromIndex === -1 ) {
		return ids;
	}

	const nextIds = [ ...ids ];
	const [ moved ] = nextIds.splice( fromIndex, 1 );
	nextIds.splice( Math.max( 0, Math.min( targetIndex, nextIds.length ) ), 0, moved );
	return nextIds;
}

// Row geometry in the scroll parent's content coordinates (viewport top +
// scrollTop), so captured rects stay valid while auto-scroll moves the list.
type RowRect = { top: number; height: number };

const DRAG_START_THRESHOLD = 4;
const VISIBLE_ROWS = ':scope > [data-reorder-id]:not([hidden])';

function clampPreviewTop( top: number, bounds?: DragPreviewBounds ) {
	return bounds ? Math.max( bounds.top, Math.min( top, bounds.bottom - bounds.height ) ) : top;
}

function getPreviewTranslation( drag: ActiveDrag ) {
	const top = clampPreviewTop( drag.currentY - drag.pointerOffsetY, drag.previewBounds );
	return `0 ${ top }px`;
}

function measureRowRects( list: HTMLElement | null, scrollOffset: number ) {
	const rects = new Map< string, RowRect >();
	for ( const element of list?.querySelectorAll( VISIBLE_ROWS ) ?? [] ) {
		const { top, height } = element.getBoundingClientRect();
		rects.set( element.getAttribute( 'data-reorder-id' )!, { top: top + scrollOffset, height } );
	}
	return rects;
}

function findScrollParent( element: HTMLElement | null ): HTMLElement | null {
	for ( let node = element?.parentElement; node; node = node.parentElement ) {
		if (
			/(auto|scroll)/.test( getComputedStyle( node ).overflowY ) &&
			node.scrollHeight > node.clientHeight
		) {
			return node;
		}
	}
	return null;
}

function previewAnchor( row: Element, headerSelector?: string ) {
	return ( headerSelector && row.querySelector( headerSelector ) ) || row;
}

function focusRow( row: Element | undefined ) {
	if ( row && ! row.contains( document.activeElement ) ) {
		row
			.querySelector< HTMLElement >( 'button:not(:disabled), a[href], [tabindex]' )
			?.focus( { preventScroll: true } );
	}
}

function prefersReducedMotion() {
	return window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches ?? false;
}

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const OVERLAY_SELECTOR =
	'[role="menu"], [role="menuitem"], [role="dialog"], [role="alertdialog"], [role="listbox"]';
const ROW_CONTROL_SELECTOR = 'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function canReorderWholeRow(
	event: KeyboardEvent< HTMLUListElement >,
	target: Element,
	row: Element,
	excludeSelector?: string
) {
	if (
		event.defaultPrevented ||
		event.shiftKey ||
		event.metaKey ||
		event.ctrlKey ||
		event.altKey ||
		! event.currentTarget.contains( target ) ||
		target.closest( EDITABLE_SELECTOR ) ||
		target.closest( OVERLAY_SELECTOR ) ||
		( excludeSelector && target.closest( excludeSelector ) )
	) {
		return false;
	}
	const control = target.closest( ROW_CONTROL_SELECTOR );
	if ( ! control || ! row.contains( control ) ) {
		return true;
	}
	const primary = row.querySelector( ROW_CONTROL_SELECTOR );
	return ! primary || control === primary || primary.contains( control );
}

/** Props for the list item a row renders: its drag state, or the drag preview's placement. */
export type ReorderableItemProps = {
	className: string;
	style?: CSSProperties;
	'aria-hidden'?: true;
	inert?: boolean;
} & Record< `data-${ string }`, string | true | undefined >;

export type ReorderableListProps< T > = {
	/** Full ordered list, dragged item included. */
	items: T[];
	/** Keep hidden items mounted outside the draggable order. */
	hiddenItems?: T[];
	getItemId: ( item: T ) => string;
	/** Renders a list item spread with `props`; also used for the floating drag preview. */
	renderItem: ( item: T, props: ReorderableItemProps ) => ReactNode;
	onReorder: ( nextIds: string[], movedId: string ) => void | Promise< unknown >;
	className?: string;
	itemClassName?: string;
	previewClassName?: string;
	/** Pointer-downs and keyboard reordering inside a match of this selector are ignored. */
	excludeSelector?: string;
	/** Restricts dragging and keyboard reordering to this handle. */
	handleSelector?: string;
	/** Drag a section by its header and align its header-only preview to it. */
	headerSelector?: string;
	/** Places the preview outside a floating surface's positioning container. */
	portalPreview?: boolean;
	/** Moves neighboring rows into place during the drag. */
	reorderOnDrag?: boolean;
	/** Clamp the preview and drop to the list, including past either end. */
	bounded?: boolean;
	/** No drag starts, e.g. while rows are being multi-selected. */
	disabled?: boolean;
	/** Names a dropped row when its new position is announced. */
	getItemLabel?: ( item: T ) => string;
	/** A drag starts on this item, before the rows are measured for it. */
	onDragStart?: ( item: T ) => void;
	/** Resolve a drop outside this list. A position displays an insertion marker on the target row. */
	externalDrop?: {
		target: ( hit: Element, clientY: number ) => ExternalDropTarget | undefined;
		/** Resolve true when the saved move will remove the item from this list. */
		commit: ( id: string, target: ExternalDropTarget ) => void | Promise< boolean >;
	};
	/** Rows after the reorderable ones, like Show more. */
	children?: ReactNode;
};

export function ReorderableList< T >( {
	items,
	hiddenItems,
	getItemId,
	renderItem,
	onReorder,
	className,
	itemClassName,
	previewClassName,
	excludeSelector,
	handleSelector,
	headerSelector,
	portalPreview = false,
	reorderOnDrag = false,
	bounded = reorderOnDrag,
	disabled = false,
	getItemLabel,
	onDragStart,
	externalDrop,
	children,
}: ReorderableListProps< T > ) {
	const [ activeDrag, setActiveDrag ] = useState< ActiveDrag | null >( null );
	const [ announcement, setAnnouncement ] = useState( '' );
	const activeDragRef = useRef< ActiveDrag | null >( null );
	const dragCandidateRef = useRef< DragCandidate | null >( null );
	const dragStartOrderRef = useRef< string[] >( [] );
	const dragStartRowRectsRef = useRef< Map< string, RowRect > >( new Map() );
	const previewElementRef = useRef< HTMLElement | null >( null );
	const suppressNextClickRef = useRef( false );
	const removeDragListenersRef = useRef< ( () => void ) | null >( null );
	const containerRef = useRef< HTMLUListElement | null >( null );
	const capturePositions = useReorderAnimation( containerRef, VISIBLE_ROWS );
	const scrollParentRef = useRef< HTMLElement | null >( null );
	const autoScrollRef = useRef< { step: number; rafId: number } | null >( null );
	const previewId = useId();
	const reordering = activeDrag !== null && ! activeDrag.pendingExternalDrop;

	// A dropped order shows until `items` changes: a parent reading its order
	// from the query cache renders it a tick after the drop, and the landing
	// must fly to the new slot.
	const [ dropped, setDropped ] = useState< { ids: string[]; over: string[] } | null >( null );
	const parentIds = useMemo( () => items.map( getItemId ), [ items, getItemId ] );
	const droppedIds = dropped && isSameOrder( dropped.over, parentIds ) ? dropped.ids : undefined;
	if ( dropped && ! droppedIds ) {
		setDropped( null );
	}
	const itemIds = droppedIds ?? parentIds;
	const visibleOrder =
		reorderOnDrag && activeDrag && ! activeDrag.landing && activeDrag.dropIndex !== -1
			? insertIdAtIndex( itemIds, activeDrag.id, activeDrag.dropIndex )
			: droppedIds;
	const orderedItems = visibleOrder
		? visibleOrder.map( ( id ) => items[ parentIds.indexOf( id ) ] )
		: items;
	const renderedItems = hiddenItems ? orderedItems.concat( hiddenItems ) : orderedItems;
	const sourceIndex = activeDrag ? itemIds.indexOf( activeDrag.id ) : -1;
	useLayoutEffect( () => {
		if ( activeDrag?.pendingExternalDrop && sourceIndex === -1 ) {
			activeDragRef.current = null;
			setActiveDrag( null );
		}
	}, [ activeDrag, sourceIndex ] );
	const draggedItem = activeDrag
		? items.find( ( item ) => getItemId( item ) === activeDrag.id )
		: undefined;
	const landingId = activeDrag?.landing ? activeDrag.id : undefined;
	const outsideList = reorderOnDrag && ! bounded && activeDrag?.dropIndex === -1 && ! externalDrop;
	const externalElement = activeDrag?.externalTarget?.element;
	const externalPosition = activeDrag?.externalTarget?.position;
	useLayoutEffect( () => {
		if ( ! externalElement ) return;
		const attribute = externalPosition ? 'data-drop-position' : 'data-reorder-target';
		externalElement.setAttribute( attribute, externalPosition ?? '' );
		return () => externalElement.removeAttribute( attribute );
	}, [ externalElement, externalPosition ] );
	const draggingId =
		activeDrag && ! activeDrag.landing && ! outsideList ? activeDrag.id : undefined;

	useLayoutEffect( () => {
		if ( ! reorderOnDrag ) return;
		const preview = draggingId
			? document.querySelector< HTMLElement >( `[data-reorder-preview="${ previewId }"]` )
			: null;
		previewElementRef.current = preview;
		if ( preview && activeDragRef.current ) {
			preview.style.translate = getPreviewTranslation( activeDragRef.current );
		}
	}, [ activeDrag, draggingId, previewId, reorderOnDrag ] );

	useLayoutEffect( () => {
		if ( ! landingId ) {
			return;
		}
		const list = containerRef.current;
		const row = [ ...( list?.querySelectorAll( VISIBLE_ROWS ) ?? [] ) ].find(
			( element ) => element.getAttribute( 'data-reorder-id' ) === landingId
		);
		const land = () => {
			activeDragRef.current = null;
			setActiveDrag( null );
		};
		const preview = document.querySelector( `[data-reorder-preview="${ previewId }"]` );
		const duration = prefersReducedMotion() ? 0 : getMotionDuration( 'surface' );
		if ( ! row || ! preview || ! duration || typeof preview.animate !== 'function' ) {
			land();
			return;
		}
		const from = preview.getBoundingClientRect();
		const to = previewAnchor( row, headerSelector ).getBoundingClientRect();
		const top = clampPreviewTop( to.top, activeDragRef.current?.previewBounds );
		const animation = preview.animate(
			[
				{ transform: 'none' },
				{ transform: `translate(${ to.left - from.left }px, ${ top - from.top }px)` },
			],
			{
				duration,
				easing: getComputedStyle( document.documentElement )
					.getPropertyValue( '--motion-ease-enter' )
					.trim(),
				fill: 'forwards',
			}
		);
		animation.onfinish = land;
		return () => animation.cancel();
	}, [ headerSelector, landingId, previewId ] );

	// Tear down the window drag listeners and auto-scroll if the list unmounts
	// mid-drag.
	useEffect( () => {
		return () => {
			removeDragListenersRef.current?.();
			if ( autoScrollRef.current ) {
				cancelAnimationFrame( autoScrollRef.current.rafId );
			}
		};
	}, [] );

	const updateActiveDrag = ( nextDrag: ActiveDrag | null ) => {
		const previous = activeDragRef.current;
		const source = previous ?? nextDrag;
		activeDragRef.current = nextDrag;
		if ( reorderOnDrag && source ) {
			if (
				previous &&
				nextDrag &&
				! nextDrag.landing &&
				previous.externalTarget?.element === nextDrag.externalTarget?.element &&
				previous.externalTarget?.position === nextDrag.externalTarget?.position &&
				previous.dropIndex === nextDrag.dropIndex
			) {
				const preview = previewElementRef.current;
				if ( preview ) preview.style.translate = getPreviewTranslation( nextDrag );
				return;
			}

			capturePositions( source.id );
		}
		setActiveDrag( nextDrag );
	};

	const endDrag = ( nextDrag: ActiveDrag | null ) => {
		stopAutoScroll();
		dragCandidateRef.current = null;
		dragStartOrderRef.current = [];
		updateActiveDrag( nextDrag );
		removeDragListenersRef.current?.();
	};

	// Hit-test against the rows' positions captured at drag start: reading
	// `getBoundingClientRect` per row on every pointermove forces a layout
	// reflow each frame. A bounded drag uses the nearest end slot outside the rows.
	const getDropIndex = (
		clientX: number,
		clientY: number,
		draggedId: string,
		hit: Element | null
	) => {
		const candidate = dragCandidateRef.current;
		if (
			! bounded &&
			candidate &&
			candidate.previewWidth > 0 &&
			( clientX < candidate.previewLeft ||
				clientX > candidate.previewLeft + candidate.previewWidth )
		)
			return -1;

		if ( hit && ! containerRef.current?.contains( hit ) ) return -1;
		const viewport = ! bounded && scrollParentRef.current?.getBoundingClientRect();
		if ( viewport && ( clientY < viewport.top || clientY > viewport.bottom ) ) return -1;
		const sourceOrder = dragStartOrderRef.current.length > 0 ? dragStartOrderRef.current : itemIds;
		const rowRects = dragStartRowRectsRef.current;
		const bounds = dragCandidateRef.current?.previewBounds;
		const visibleY = bounds ? Math.max( bounds.top, Math.min( clientY, bounds.bottom ) ) : clientY;
		const pointerY = visibleY + ( scrollParentRef.current?.scrollTop ?? 0 );
		if ( ! bounds ) {
			const rects = [ ...rowRects.values() ];
			if (
				pointerY < Math.min( ...rects.map( ( rect ) => rect.top ) ) ||
				pointerY > Math.max( ...rects.map( ( rect ) => rect.top + rect.height ) )
			) {
				return -1;
			}
		}

		let index = 0;
		for ( const id of sourceOrder ) {
			if ( id === draggedId ) {
				continue;
			}
			const rowRect = rowRects.get( id );
			if ( ! rowRect ) {
				continue;
			}
			if ( pointerY < rowRect.top + rowRect.height / 2 ) {
				return index;
			}
			index += 1;
		}
		return index;
	};

	const getDrop = ( x: number, y: number, id: string ) => {
		const hit = bounded ? null : document.elementFromPoint?.( x, y ) ?? null;
		const dropIndex = getDropIndex( x, y, id, hit );
		return {
			dropIndex,
			externalTarget: dropIndex === -1 && hit ? externalDrop?.target( hit, y ) : undefined,
		};
	};

	const stopAutoScroll = () => {
		if ( autoScrollRef.current ) {
			cancelAnimationFrame( autoScrollRef.current.rafId );
			autoScrollRef.current = null;
		}
	};

	const runAutoScroll = () => {
		const state = autoScrollRef.current;
		const scrollParent = scrollParentRef.current;
		const active = activeDragRef.current;
		if ( ! state || ! scrollParent || ! active ) {
			stopAutoScroll();
			return;
		}
		const previousScrollTop = scrollParent.scrollTop;
		scrollParent.scrollTop = previousScrollTop + state.step;
		if ( scrollParent.scrollTop === previousScrollTop ) {
			// Hit the end of the scroll range.
			stopAutoScroll();
			return;
		}
		updateActiveDrag( { ...active, ...getDrop( active.currentX, active.currentY, active.id ) } );
		state.rafId = requestAnimationFrame( runAutoScroll );
	};

	// Scroll the list when the drag pointer nears the scroll parent's top or
	// bottom edge, speeding up toward the edge and continuing while the
	// pointer rests inside the zone.
	const updateAutoScroll = ( clientY: number ) => {
		const scrollParent = scrollParentRef.current;
		if ( ! scrollParent ) {
			return;
		}
		const parentRect = scrollParent.getBoundingClientRect();
		const intoBottomZone = clientY - ( parentRect.bottom - AUTO_SCROLL_EDGE_PX );
		const intoTopZone = parentRect.top + AUTO_SCROLL_EDGE_PX - clientY;
		let step = 0;
		if ( intoBottomZone > 0 ) {
			step = Math.min( 1, intoBottomZone / AUTO_SCROLL_EDGE_PX ) * AUTO_SCROLL_MAX_STEP_PX;
		} else if ( intoTopZone > 0 ) {
			step = -Math.min( 1, intoTopZone / AUTO_SCROLL_EDGE_PX ) * AUTO_SCROLL_MAX_STEP_PX;
		}
		if ( step === 0 ) {
			stopAutoScroll();
		} else if ( autoScrollRef.current ) {
			autoScrollRef.current.step = step;
		} else {
			autoScrollRef.current = { step, rafId: requestAnimationFrame( runAutoScroll ) };
		}
	};

	const getDragCandidate = ( event: PointerEvent ) => {
		const candidate = dragCandidateRef.current;
		if (
			! candidate ||
			( candidate.pointerId !== undefined &&
				event.pointerId !== undefined &&
				event.pointerId !== candidate.pointerId )
		) {
			return null;
		}
		return candidate;
	};

	const handleWindowPointerMove = ( event: PointerEvent ) => {
		const candidate = getDragCandidate( event );
		if ( ! candidate ) {
			return;
		}
		const active = activeDragRef.current;
		const deltaX = event.clientX - candidate.startX;
		const deltaY = event.clientY - candidate.startY;
		if ( ! active && Math.hypot( deltaX, deltaY ) < DRAG_START_THRESHOLD ) {
			return;
		}

		event.preventDefault();
		const position = { ...candidate, currentX: event.clientX, currentY: event.clientY };
		if ( ! active && onDragStart ) {
			const item = items.find( ( value ) => getItemId( value ) === candidate.id );
			// A site folds on pickup. Measure the collapsed source before projecting the order.
			flushSync( () => {
				if ( item !== undefined ) onDragStart( item );
				updateActiveDrag( { ...position, dropIndex: itemIds.indexOf( candidate.id ) } );
			} );
			dragStartRowRectsRef.current = measureRowRects(
				containerRef.current,
				scrollParentRef.current?.scrollTop ?? 0
			);
		}
		updateActiveDrag( {
			...position,
			...getDrop( event.clientX, event.clientY, candidate.id ),
		} );
		updateAutoScroll( event.clientY );
	};

	const commitMove = ( id: string, target: number, focus = false ) => {
		if ( target < 0 || target >= itemIds.length || itemIds.indexOf( id ) === target ) return;
		const nextIds = insertIdAtIndex( itemIds, id, target );
		const pending = onReorder( nextIds, id );
		const projection = { ids: nextIds, over: parentIds };
		setDropped( projection );
		const item = items.find( ( value ) => getItemId( value ) === id );
		const announce = () => {
			if ( item !== undefined && getItemLabel ) {
				setAnnouncement(
					sprintf(
						/* translators: 1: name of the moved item, 2: its new position, 3: number of items. */
						__( '%1$s moved to position %2$d of %3$d' ),
						getItemLabel( item ),
						target + 1,
						nextIds.length
					)
				);
			}
		};
		if ( pending ) {
			const release = () =>
				setDropped( ( current ) => ( current === projection ? null : current ) );
			void pending.then( ( saved ) => {
				release();
				if ( saved !== false ) announce();
			}, release );
		} else {
			announce();
		}
		if ( focus ) {
			requestAnimationFrame( () => {
				const row = Array.from( containerRef.current?.querySelectorAll( VISIBLE_ROWS ) ?? [] ).find(
					( el ) => el.getAttribute( 'data-reorder-id' ) === id
				);
				focusRow( row );
			} );
		}
	};
	const handleWindowPointerUp = ( event: PointerEvent ) => {
		if ( ! getDragCandidate( event ) ) return;
		const active = activeDragRef.current;
		const drop = active && getDrop( event.clientX, event.clientY, active.id );
		if ( active && drop ) {
			suppressNextClickRef.current = true;
			// A release outside the list may never dispatch its trailing click.
			setTimeout( () => {
				suppressNextClickRef.current = false;
			}, 0 );
		}
		if ( active && drop?.externalTarget ) {
			const saved = externalDrop?.commit( active.id, drop.externalTarget );
			if ( saved ) {
				const pending = {
					...active,
					currentY: event.clientY,
					externalTarget: undefined,
					dropIndex: -1,
					pendingExternalDrop: true,
				};
				// Keep the preview at the drop while the source still belongs to this list.
				endDrag( pending );
				const restoreSource = () => {
					if ( activeDragRef.current === pending ) {
						updateActiveDrag( null );
					}
				};
				void saved.then( ( moved ) => {
					if ( ! moved ) restoreSource();
				}, restoreSource );
				return;
			}
		} else if ( active && drop ) {
			commitMove( active.id, drop.dropIndex );
		}
		endDrag( active && drop && drop.dropIndex >= 0 ? { ...active, landing: true } : null );
	};

	// An interrupted pointer (touch cancel, system gesture) never delivers
	// pointerup — abort the drag without reordering.
	const handleWindowPointerCancel = ( event: PointerEvent ) => {
		if ( getDragCandidate( event ) ) {
			endDrag( null );
		}
	};
	const cancelDrag = () => endDrag( null );
	const handleWindowKeyDown = ( event: globalThis.KeyboardEvent ) => {
		if ( event.key !== 'Escape' ) return;
		event.preventDefault();
		event.stopPropagation();
		cancelDrag();
	};
	const cancelInvalidDrag = useEffectEvent( () => {
		if ( activeDragRef.current?.pendingExternalDrop ) return;
		if (
			disabled ||
			( dragCandidateRef.current && ! isSameOrder( dragStartOrderRef.current, itemIds ) )
		) {
			cancelDrag();
		}
	} );
	useLayoutEffect( () => cancelInvalidDrag(), [ disabled, itemIds ] );

	const dragHandle = headerSelector ?? handleSelector;
	const handlePointerDown = ( event: ReactPointerEvent< HTMLElement > ) => {
		const row = ( event.target as Element ).closest( '[data-reorder-id]' );
		if (
			! row ||
			row.parentElement !== event.currentTarget ||
			disabled ||
			activeDragRef.current ||
			dragCandidateRef.current ||
			event.button !== 0 ||
			event.isPrimary === false ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey ||
			( dragHandle && ! ( event.target as Element ).closest( dragHandle ) ) ||
			( excludeSelector && ( event.target as HTMLElement ).closest( excludeSelector ) )
		) {
			return;
		}
		// A list nested in a row drags its own rows, not the row around it.
		event.stopPropagation();
		const id = row.getAttribute( 'data-reorder-id' )!;
		const rowRect = row.getBoundingClientRect();
		const scrollParent = findScrollParent( containerRef.current );
		scrollParentRef.current = scrollParent;
		dragStartOrderRef.current = itemIds;
		dragStartRowRectsRef.current = measureRowRects(
			containerRef.current,
			scrollParent?.scrollTop ?? 0
		);
		let previewBounds: DragPreviewBounds | undefined;
		if ( bounded ) {
			const listRect = event.currentTarget.getBoundingClientRect();
			const scrollRect = scrollParent?.getBoundingClientRect() ?? listRect;
			const top = Math.max( listRect.top, scrollRect.top );
			const bottom = Math.max( top, Math.min( listRect.bottom, scrollRect.bottom ) );
			previewBounds = { top, bottom, height: Math.min( bottom - top, rowRect.height ) };
		}
		dragCandidateRef.current = {
			id,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			pointerOffsetY:
				event.clientY - previewAnchor( row, headerSelector ).getBoundingClientRect().top,
			previewLeft: rowRect.left,
			previewWidth: rowRect.width,
			// A portaled preview loses the source row's surface tokens.
			previewBackground: portalPreview
				? getComputedStyle( row ).getPropertyValue( '--reorder-preview-background' ).trim() ||
				  undefined
				: undefined,
			previewBounds,
		};
		const onScroll = () => {
			const drag = activeDragRef.current;
			if ( drag && ! drag.landing )
				updateActiveDrag( {
					...drag,
					...getDrop( drag.currentX, drag.currentY, drag.id ),
				} );
		};
		scrollParent?.addEventListener( 'scroll', onScroll, { passive: true } );
		window.addEventListener( 'pointermove', handleWindowPointerMove, { passive: false } );
		window.addEventListener( 'pointerup', handleWindowPointerUp );
		window.addEventListener( 'pointercancel', handleWindowPointerCancel );
		window.addEventListener( 'keydown', handleWindowKeyDown, true );
		window.addEventListener( 'blur', cancelDrag );
		window.addEventListener( 'resize', cancelDrag );
		removeDragListenersRef.current = () => {
			scrollParent?.removeEventListener( 'scroll', onScroll );
			window.removeEventListener( 'pointermove', handleWindowPointerMove );
			window.removeEventListener( 'pointerup', handleWindowPointerUp );
			window.removeEventListener( 'pointercancel', handleWindowPointerCancel );
			window.removeEventListener( 'keydown', handleWindowKeyDown, true );
			window.removeEventListener( 'blur', cancelDrag );
			window.removeEventListener( 'resize', cancelDrag );
			removeDragListenersRef.current = null;
		};
	};
	const handleKeyDown = ( event: KeyboardEvent< HTMLUListElement > ) => {
		if ( disabled || activeDragRef.current || ! [ 'ArrowUp', 'ArrowDown' ].includes( event.key ) ) {
			return;
		}
		const focused = event.target;
		if ( ! ( focused instanceof Element ) ) return;
		if ( dragHandle ) {
			if ( ! focused.closest( dragHandle ) ) return;
		}
		const row = focused.closest( '[data-reorder-id]' );
		if ( ! row || row.parentElement !== event.currentTarget ) return;
		if ( ! dragHandle && ! canReorderWholeRow( event, focused, row, excludeSelector ) ) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		const id = row.getAttribute( 'data-reorder-id' )!;
		const index = itemIds.indexOf( id );
		const target = Math.max(
			0,
			Math.min( itemIds.length - 1, index + ( event.key === 'ArrowUp' ? -1 : 1 ) )
		);
		if ( target === index ) return;
		commitMove( id, target, true );
		queueMicrotask( () => row.scrollIntoView( { block: 'nearest' } ) );
	};

	const handleClickCapture = ( event: MouseEvent< HTMLElement > ) => {
		if (
			! suppressNextClickRef.current ||
			! event.currentTarget.contains( event.target as Node )
		) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		suppressNextClickRef.current = false;
	};

	const getDropPosition = ( index: number ) => {
		if (
			reorderOnDrag ||
			! activeDrag ||
			activeDrag.landing ||
			activeDrag.dropIndex !== index ||
			index === sourceIndex
		) {
			return undefined;
		}
		return index < sourceIndex ? 'before' : 'after';
	};

	const preview =
		activeDrag && ! outsideList && draggedItem !== undefined
			? renderItem( draggedItem, {
					'data-reorder-preview': previewId,
					className: clsx( styles.dragPreview, previewClassName ),
					style: {
						inlineSize: activeDrag.previewWidth,
						backgroundColor: activeDrag.previewBackground,
						maxBlockSize: activeDrag.previewBounds?.height,
						overflow: activeDrag.previewBounds ? 'hidden' : undefined,
						top: 0,
						left: activeDrag.previewLeft,
						translate: getPreviewTranslation( activeDrag ),
					},
					'aria-hidden': true,
					inert: true,
			  } )
			: null;
	return (
		<>
			<SidebarMenu
				ref={ containerRef }
				className={ className }
				data-reordering={ reordering || undefined }
				data-row-drag={ ( ! disabled && ! dragHandle ) || undefined }
				onPointerDown={ handlePointerDown }
				onKeyDown={ handleKeyDown }
				onClickCapture={ handleClickCapture }
			>
				{ renderedItems.map( ( item, index ) => {
					const id = getItemId( item );
					return (
						<Fragment key={ id }>
							{ renderItem( item, {
								className: clsx( styles.itemWrapper, itemClassName ),
								'data-reorder-id': id,
								'data-drag-source':
									draggingId === id
										? reorderOnDrag || activeDrag?.pendingExternalDrop
											? 'hidden'
											: true
										: undefined,
								inert: draggingId === id && activeDrag?.pendingExternalDrop ? true : undefined,
								'data-dropping': landingId === id || undefined,
								'data-drop-position': getDropPosition( index ),
							} ) }
						</Fragment>
					);
				} ) }
				{ ! portalPreview ? preview : null }
				{ children }
			</SidebarMenu>
			{ portalPreview && preview ? createPortal( preview, document.body ) : null }
			{ getItemLabel ? <VisuallyHidden role="status">{ announcement }</VisuallyHidden> : null }
		</>
	);
}

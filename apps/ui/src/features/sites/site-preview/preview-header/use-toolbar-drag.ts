import { useRef, useState } from 'react';
import type { PointerEvent, MouseEvent, KeyboardEvent } from 'react';
import type { PreviewToolbarAction } from '@studio/common/lib/user-settings/preferences';

type DragPosition = {
	id: PreviewToolbarAction;
	target: PreviewToolbarAction;
	offset: number;
};

type Slot = { id: PreviewToolbarAction; center: number };
type Press = {
	id: PreviewToolbarAction;
	pointerId: number;
	x: number;
	y: number;
	center: number;
	slots: Slot[];
};

const DRAG_THRESHOLD = 4;

export function useToolbarDrag(
	onMove: ( id: PreviewToolbarAction, target: PreviewToolbarAction ) => void
) {
	const [ drag, setDrag ] = useState< DragPosition | null >( null );
	const position = useRef< DragPosition | null >( null );
	const press = useRef< Press | null >( null );
	const suppressClick = useRef( false );

	function reset() {
		press.current = null;
		position.current = null;
		setDrag( null );
	}

	function pointerDown( event: PointerEvent< HTMLDivElement >, id: PreviewToolbarAction ) {
		if (
			press.current ||
			event.button !== 0 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		) {
			return;
		}

		const slots = Array.from(
			event.currentTarget.parentElement?.querySelectorAll< HTMLElement >(
				'[data-toolbar-shortcut][data-reorderable]:not([hidden])'
			) ?? [],
			( slot ) => {
				const { left, width } = slot.getBoundingClientRect();
				return {
					id: slot.dataset.toolbarShortcut as PreviewToolbarAction,
					center: left + width / 2,
				};
			}
		);
		const source = slots.find( ( slot ) => slot.id === id );
		if ( ! source || slots.length < 2 ) return;

		press.current = {
			id,
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			center: source.center,
			slots,
		};
		// Capture on the original target so a press without a drag still clicks the button.
		if ( event.target instanceof Element ) event.target.setPointerCapture?.( event.pointerId );
	}

	function pointerMove( event: PointerEvent< HTMLDivElement > ) {
		const pending = press.current;
		if ( ! pending || pending.pointerId !== event.pointerId ) return;

		const dx = event.clientX - pending.x;
		if ( ! position.current && Math.hypot( dx, event.clientY - pending.y ) < DRAG_THRESHOLD )
			return;

		const first = pending.slots[ 0 ].center;
		const last = pending.slots[ pending.slots.length - 1 ].center;
		const center = Math.min(
			Math.max( pending.center + dx, Math.min( first, last ) ),
			Math.max( first, last )
		);
		const offset = center - pending.center;
		if ( position.current?.offset === offset ) return;

		const closest = pending.slots.reduce( ( nearest, slot ) =>
			Math.abs( slot.center - center ) < Math.abs( nearest.center - center ) ? slot : nearest
		);
		const next = { id: pending.id, target: closest.id, offset };
		position.current = next;
		suppressClick.current = true;
		setDrag( next );
	}

	function pointerUp( event: PointerEvent< HTMLDivElement > ) {
		if ( press.current?.pointerId !== event.pointerId ) return;
		const current = position.current;
		reset();
		if ( current && current.id !== current.target ) onMove( current.id, current.target );
	}

	function cancelPointer( event: PointerEvent< HTMLDivElement > ) {
		if ( press.current?.pointerId === event.pointerId ) reset();
	}

	return {
		drag,
		pointerDown,
		containerProps: {
			onPointerDownCapture: () => {
				if ( ! press.current ) suppressClick.current = false;
			},
			onPointerMove: pointerMove,
			onPointerUp: pointerUp,
			onPointerCancel: cancelPointer,
			onLostPointerCapture: cancelPointer,
			onClickCapture: ( event: MouseEvent< HTMLDivElement > ) => {
				if ( ! suppressClick.current || event.detail === 0 ) return;
				event.preventDefault();
				event.stopPropagation();
			},
			onKeyDownCapture: ( event: KeyboardEvent< HTMLDivElement > ) => {
				if ( event.key !== 'Escape' || ! press.current ) return;
				event.preventDefault();
				event.stopPropagation();
				reset();
			},
		},
	};
}

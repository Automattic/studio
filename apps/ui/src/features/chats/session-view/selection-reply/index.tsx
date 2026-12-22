import { Button, Menu, Popover } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { keyboardShortcut } from '@wordpress/keycodes';
import { useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useSidebarFlyout } from '@/data/use-sidebar-collapsed';
import { QUOTABLE_TEXT_ATTRIBUTE } from '@/features/chats/use-text-context-menu';
import { isDialogOpen, isShortcut, isTextEntry } from '@/lib/keyboard';

function readSelection( viewport: HTMLElement ) {
	const selection = document.getSelection();
	if ( ! selection || selection.isCollapsed || selection.rangeCount !== 1 ) return;
	const range = selection.getRangeAt( 0 );
	const node = range.commonAncestorContainer;
	const element = node instanceof Element ? node : node.parentElement;
	const message = element?.closest< HTMLElement >(
		`[${ QUOTABLE_TEXT_ATTRIBUTE }][data-message-id]`
	);
	const entryId = message?.dataset.messageId;
	if ( ! message || ! entryId || ! viewport.contains( message ) ) return;
	const text = selection.toString().trim();
	if ( ! text ) return;
	return {
		entryId,
		text,
		anchor: { contextElement: message, getBoundingClientRect: () => range.getBoundingClientRect() },
	};
}

export function SelectionReply( {
	frame,
	viewport,
	onReply,
}: {
	frame: HTMLElement;
	viewport: HTMLElement;
	onReply: ( entryId: string, text: string ) => void;
} ) {
	const { selectionReplyShortcut } = useConnector().capabilities;
	const sidebarFlyout = useSidebarFlyout();
	const [ selection, setSelection ] = useState< ReturnType< typeof readSelection > >();
	const button = useRef< HTMLButtonElement >( null );

	useEffect( () => {
		const controller = new AbortController();
		const options = { signal: controller.signal };
		let selecting = false;
		const dismiss = () => setSelection( undefined );
		const update = () => {
			if ( ! selecting ) setSelection( readSelection( viewport ) );
		};
		const start = ( event: PointerEvent ) => {
			selecting = event.button === 0;
			dismiss();
		};
		const finish = () => {
			if ( ! selecting ) return;
			selecting = false;
			update();
		};
		const cancel = () => {
			selecting = false;
			dismiss();
		};
		const onKeyDown = ( event: KeyboardEvent ) => {
			if (
				! button.current ||
				event.defaultPrevented ||
				isTextEntry( event.target ) ||
				isDialogOpen()
			)
				return;
			if ( selectionReplyShortcut && isShortcut( event, 'l' ) ) {
				event.preventDefault();
				button.current.click();
			} else if (
				event.key === 'Tab' &&
				event.target === document.body &&
				! event.shiftKey &&
				! event.metaKey &&
				! event.ctrlKey &&
				! event.altKey
			) {
				event.preventDefault();
				button.current.focus( { preventScroll: true } );
			}
		};
		document.addEventListener( 'keydown', onKeyDown, options );
		viewport.addEventListener( 'pointerdown', start, options );
		viewport.addEventListener( 'scroll', dismiss, options );
		document.addEventListener( 'pointerup', finish, options );
		document.addEventListener( 'pointercancel', cancel, options );
		document.addEventListener( 'selectionchange', update, options );
		window.addEventListener( 'blur', cancel, options );
		return () => controller.abort();
	}, [ viewport, selectionReplyShortcut ] );

	if ( ! selection || sidebarFlyout !== 'closed' ) return null;
	const shortcut = selectionReplyShortcut ? keyboardShortcut.primary( 'l' ) : undefined;
	return (
		<Popover.Root
			open
			modal={ false }
			onOpenChange={ ( open ) => {
				if ( ! open ) setSelection( undefined );
			} }
		>
			<Popover.Popup
				aria-label={ __( 'Reply to selection' ) }
				variant="compact"
				container={ frame }
				anchor={ selection.anchor }
				side="top"
				align="center"
				sideOffset={ 6 }
				initialFocus={ false }
				finalFocus={ false }
			>
				<Button
					ref={ button }
					variant="ghost"
					layout="inline"
					aria-keyshortcuts={ shortcut?.ariaKeyShortcut }
					onMouseDown={ ( event ) => event.preventDefault() }
					onClick={ () => {
						setSelection( undefined );
						document.getSelection()?.removeAllRanges();
						onReply( selection.entryId, selection.text );
					} }
				>
					{ __( 'Add to chat' ) }
					{ shortcut && <Menu.Shortcut>{ shortcut.displayShortcut }</Menu.Shortcut> }
				</Button>
			</Popover.Popup>
		</Popover.Root>
	);
}

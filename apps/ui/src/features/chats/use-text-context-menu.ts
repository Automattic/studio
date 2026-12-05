import { useEffect } from 'react';
import { useConnector } from '@/data/core';
import { emitComposerTextQuote } from '@/features/chats/composer-text-quote';
import { SAVE_IMAGE_ATTRIBUTE, saveImage } from '@/features/chats/save-image';

// Elements carrying a message's full text opt in with this attribute, so a
// right-click anywhere inside one can offer to copy the whole thing.
export const MESSAGE_TEXT_ATTRIBUTE = 'data-message-text';
export const CODE_TEXT_ATTRIBUTE = 'data-code-text';
export const QUOTABLE_TEXT_ATTRIBUTE = 'data-quotable-text';

const TEXT_INPUT_TYPES = new Set( [
	'email',
	'number',
	'password',
	'search',
	'tel',
	'text',
	'url',
] );

function getTextControlAt( target: Element ): HTMLInputElement | HTMLTextAreaElement | null {
	const control = target.closest( 'input, textarea' );
	if ( control instanceof HTMLTextAreaElement ) {
		return control;
	}
	if ( control instanceof HTMLInputElement && TEXT_INPUT_TYPES.has( control.type ) ) {
		return control;
	}
	return null;
}

function isEditableAt(
	target: Element,
	textControl: HTMLInputElement | HTMLTextAreaElement | null
): boolean {
	if ( textControl ) {
		return ! textControl.disabled && ! textControl.readOnly;
	}
	const contentEditable = target.closest( '[contenteditable]' );
	return Boolean(
		contentEditable && contentEditable.getAttribute( 'contenteditable' ) !== 'false'
	);
}

// Only a selection the pointer is actually inside counts. A highlight left
// behind elsewhere in the app must not put Copy on an unrelated right-click,
// where choosing it would copy something the user can't even see.
function getSelectionTextAt(
	target: Element,
	textControl: HTMLInputElement | HTMLTextAreaElement | null
): string {
	if ( textControl ) {
		const start = textControl.selectionStart;
		const end = textControl.selectionEnd;
		return start === null || end === null ? '' : textControl.value.slice( start, end );
	}

	const selection = window.getSelection();
	if ( ! selection || selection.isCollapsed || selection.rangeCount === 0 ) {
		return '';
	}
	return selection.getRangeAt( 0 ).intersectsNode( target ) ? selection.toString() : '';
}

/**
 * Routes right-clicks to the host's native text context menu.
 *
 * Only the renderer knows which message the pointer landed on, so it drives the
 * menu rather than the main process listening for `context-menu` — pushing the
 * message text over afterwards would race the browser's own menu request.
 * Hosts without a native menu to pop (the browser builds, which already have a
 * real one) don't implement the method, and the default menu is left alone.
 */
export function useTextContextMenu(): void {
	const connector = useConnector();
	const showTextContextMenu = connector.showTextContextMenu;

	useEffect( () => {
		if ( ! showTextContextMenu ) {
			return;
		}

		const handleContextMenu = ( event: MouseEvent ) => {
			const target = event.target instanceof Element ? event.target : null;
			if ( ! target ) {
				return;
			}

			const messageHost = target.closest( `[${ MESSAGE_TEXT_ATTRIBUTE }]` );
			const messageText = messageHost?.getAttribute( MESSAGE_TEXT_ATTRIBUTE ) || undefined;
			const codeHost = target.closest( `[${ CODE_TEXT_ATTRIBUTE }]` );
			const codeText = codeHost?.getAttribute( CODE_TEXT_ATTRIBUTE ) || undefined;
			const quotableTextHost = target.closest( `[${ QUOTABLE_TEXT_ATTRIBUTE }]` );
			const textControl = getTextControlAt( target );
			const isEditable = isEditableAt( target, textControl );
			const selectionText = getSelectionTextAt( target, textControl );
			const image = target.closest( `img[${ SAVE_IMAGE_ATTRIBUTE }]` );

			// Right-clicking something that isn't text — a menu, a button, the
			// sidebar, empty canvas — has nothing to offer, so stay out of the
			// way entirely rather than opening a menu of unrelated actions.
			if ( ! messageText && ! codeText && ! isEditable && ! selectionText.trim() && ! image ) {
				return;
			}

			// Nothing else would handle it, but claiming the event keeps a host
			// menu from ever stacking on top of ours.
			event.preventDefault();
			void showTextContextMenu( {
				selectionText,
				isEditable,
				messageText,
				...( codeText ? { codeText } : {} ),
				...( quotableTextHost && selectionText.trim() ? { canQuoteSelection: true } : {} ),
				...( image ? { canSaveImage: true } : {} ),
			} ).then( ( result ) => {
				if ( result?.action === 'save-image' && image instanceof HTMLImageElement ) {
					saveImage( image.src, image.getAttribute( SAVE_IMAGE_ATTRIBUTE ) || 'image' );
				}
				if ( result?.action === 'quote-selection' ) {
					const entryId = messageHost?.getAttribute( 'data-message-id' );
					const sessionId = messageHost
						?.closest( '[data-session-id]' )
						?.getAttribute( 'data-session-id' );
					emitComposerTextQuote(
						result.selectionText,
						connector.capabilities.messageReplies && entryId && sessionId
							? { entryId, sessionId, excerpt: result.selectionText.slice( 0, 4000 ) }
							: undefined
					);
				}
			} );
		};

		document.addEventListener( 'contextmenu', handleContextMenu );
		return () => document.removeEventListener( 'contextmenu', handleContextMenu );
	}, [ showTextContextMenu, connector.capabilities.messageReplies ] );
}

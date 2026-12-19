import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { isDialogOpen, isShortcut } from '@/lib/keyboard';
import { startPreviewFind, stopPreviewFind } from './preview-find';
import {
	getActivePreviewWebview,
	getWebviewContentsId,
	subscribePreviewFind,
	type WebviewFoundInPageEvent,
	type WebviewTag,
} from './preview-surface/webview';

export function usePreviewFind( {
	enabled,
	surfaceId,
	rootRef,
	viewportRef,
}: {
	enabled: boolean;
	surfaceId: string;
	rootRef: RefObject< HTMLElement | null >;
	viewportRef: RefObject< HTMLElement | null >;
} ) {
	const [ guest, setGuest ] = useState< WebviewTag | null >( null );
	const [ query, setQuery ] = useState( '' );
	const [ result, setResult ] = useState< WebviewFoundInPageEvent[ 'result' ] | null >( null );
	const [ focusNonce, setFocusNonce ] = useState( 0 );
	const request = useRef( 0 );
	const returnFocus = useRef< HTMLElement | null >( null );

	const closeFind = () => {
		setGuest( null );
		const trigger = returnFocus.current;
		( trigger?.isConnected ? trigger : guest )?.focus();
	};

	useEffect( () => {
		if ( ! enabled ) return;
		const open = ( webview: WebviewTag, trigger: HTMLElement ) => {
			if ( ! guest ) returnFocus.current = trigger;
			setGuest( webview );
			setFocusNonce( ( nonce ) => nonce + 1 );
		};
		const handleKeyDown = ( event: KeyboardEvent ) => {
			if ( ! isShortcut( event, 'f' ) || isDialogOpen() ) return;
			const target = event.target;
			if ( ! ( target instanceof HTMLElement ) || ! rootRef.current?.contains( target ) ) return;
			const webview = getActivePreviewWebview( viewportRef.current );
			if ( ! webview ) return;
			event.preventDefault();
			event.stopPropagation();
			open( webview, target );
		};
		const unsubscribe = subscribePreviewFind( ( _event, { guestId } ) => {
			const webview = getActivePreviewWebview( viewportRef.current );
			if ( ! webview || isDialogOpen() ) return;
			try {
				if ( getWebviewContentsId( webview ) === guestId ) open( webview, webview );
			} catch {
				// The guest detached while its shortcut was in flight.
			}
		} );
		document.addEventListener( 'keydown', handleKeyDown, { capture: true } );
		return () => {
			unsubscribe?.();
			document.removeEventListener( 'keydown', handleKeyDown, { capture: true } );
		};
	}, [ enabled, guest, rootRef, viewportRef ] );

	// Switching surfaces keeps the old guest mounted but inert. Clear its selection.
	useEffect( () => {
		setGuest( null );
	}, [ enabled, surfaceId ] );

	useEffect( () => {
		if ( ! guest ) return;
		const handleFound = ( event: Event ) => {
			const { result: update } = event as WebviewFoundInPageEvent;
			if ( update?.finalUpdate && request.current && update.requestId === request.current ) {
				setResult( update );
			}
		};
		guest.addEventListener( 'found-in-page', handleFound );
		return () => {
			request.current = 0;
			guest.removeEventListener( 'found-in-page', handleFound );
			stopPreviewFind( guest );
		};
	}, [ guest ] );

	const search = useCallback(
		( forward?: boolean ) => {
			if ( ! guest ) return;
			if ( forward === undefined ) setResult( null );
			request.current = startPreviewFind( guest, query, {
				findNext: forward === undefined,
				forward,
			} );
		},
		[ guest, query ]
	);

	useEffect( () => {
		if ( ! guest ) return;
		const refresh = () => search();
		refresh();
		guest.addEventListener( 'did-finish-load', refresh );
		return () => guest.removeEventListener( 'did-finish-load', refresh );
	}, [ guest, search ] );

	return {
		open: !! guest,
		query,
		matches: result?.matches ?? 0,
		activeMatch: result?.activeMatchOrdinal ?? 0,
		pending: !! query && ! result,
		focusNonce,
		closeFind,
		updateQuery: setQuery,
		findNext: () => search( true ),
		findPrevious: () => search( false ),
	};
}

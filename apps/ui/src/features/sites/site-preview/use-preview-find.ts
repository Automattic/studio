import { useCallback, useEffect, useState, type RefObject } from 'react';
import { isDialogOpen, isShortcut } from '@/lib/keyboard';
import { startPreviewFind, stopPreviewFind } from './preview-find';
import {
	getActivePreviewWebview,
	getWebviewContentsId,
	subscribePreviewFind,
	type WebviewFoundInPageEvent,
} from './preview-surface/webview';

function previewOwnsTarget( root: HTMLElement | null, target: EventTarget | null ) {
	return !! root && target instanceof Node && root.contains( target );
}

export function usePreviewFind( {
	enabled,
	rootRef,
	viewportRef,
}: {
	enabled: boolean;
	rootRef: RefObject< HTMLElement | null >;
	viewportRef: RefObject< HTMLElement | null >;
} ) {
	const [ open, setOpen ] = useState( false );
	const [ query, setQuery ] = useState( '' );
	const [ matches, setMatches ] = useState( 0 );
	const [ activeMatch, setActiveMatch ] = useState( 0 );
	const [ focusNonce, setFocusNonce ] = useState( 0 );
	const getWebview = useCallback(
		() => getActivePreviewWebview( viewportRef.current ),
		[ viewportRef ]
	);

	const resetResults = useCallback( () => {
		setMatches( 0 );
		setActiveMatch( 0 );
	}, [] );

	const runFind = useCallback(
		( text: string, findNext: boolean, forward: boolean ) => {
			const webview = getWebview();
			if ( ! webview ) {
				resetResults();
				return;
			}
			if ( ! text ) {
				stopPreviewFind( webview );
				resetResults();
				return;
			}
			startPreviewFind( webview, text, { findNext: ! findNext, forward } );
		},
		[ getWebview, resetResults ]
	);

	const closeFind = useCallback( () => {
		stopPreviewFind( getWebview() );
		setOpen( false );
		resetResults();
		getWebview()?.focus();
	}, [ getWebview, resetResults ] );

	const openFind = useCallback( () => {
		setOpen( true );
		setFocusNonce( ( nonce ) => nonce + 1 );
		if ( query ) {
			runFind( query, false, true );
		}
	}, [ query, runFind ] );

	const updateQuery = useCallback(
		( next: string ) => {
			setQuery( next );
			runFind( next, false, true );
		},
		[ runFind ]
	);

	useEffect( () => {
		if ( enabled ) return;
		if ( open ) {
			stopPreviewFind( getWebview() );
			setOpen( false );
			resetResults();
		}
	}, [ enabled, getWebview, open, resetResults ] );

	useEffect( () => {
		if ( ! enabled ) return;
		const handleKeyDown = ( event: KeyboardEvent ) => {
			if ( ! isShortcut( event, 'f' ) || isDialogOpen() ) return;
			const root = rootRef.current;
			if (
				! previewOwnsTarget( root, event.target ) &&
				! previewOwnsTarget( root, document.activeElement )
			) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			openFind();
		};
		document.addEventListener( 'keydown', handleKeyDown, { capture: true } );
		return () => document.removeEventListener( 'keydown', handleKeyDown, { capture: true } );
	}, [ enabled, openFind, rootRef ] );

	useEffect( () => {
		if ( ! enabled ) return;
		return subscribePreviewFind( ( _event, request ) => {
			const webview = getWebview();
			if ( ! webview ) return;
			try {
				if ( getWebviewContentsId( webview ) !== request.guestId ) return;
			} catch {
				return;
			}
			openFind();
		} );
	}, [ enabled, getWebview, openFind ] );

	useEffect( () => {
		if ( ! open ) return;
		const webview = getWebview();
		if ( ! webview ) return;
		const handleFound = ( event: Event ) => {
			const { result } = event as WebviewFoundInPageEvent;
			if ( ! result?.finalUpdate ) return;
			setMatches( result.matches );
			setActiveMatch( result.matches ? result.activeMatchOrdinal : 0 );
		};
		const handleNavigate = () => {
			if ( query ) runFind( query, false, true );
			else resetResults();
		};
		webview.addEventListener( 'found-in-page', handleFound );
		webview.addEventListener( 'did-navigate', handleNavigate );
		return () => {
			webview.removeEventListener( 'found-in-page', handleFound );
			webview.removeEventListener( 'did-navigate', handleNavigate );
		};
	}, [ getWebview, open, query, resetResults, runFind ] );

	return {
		open,
		query,
		matches,
		activeMatch,
		focusNonce,
		openFind,
		closeFind,
		updateQuery,
		findNext: () => runFind( query, true, true ),
		findPrevious: () => runFind( query, true, false ),
	};
}

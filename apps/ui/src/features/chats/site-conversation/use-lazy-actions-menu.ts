import { useLayoutEffect, useRef, useState } from 'react';

const FRESH_MS = 10_000;

// Check what someone may do only when they reach for the menu. It starts when they point at the
// button, and the menu opens right away and shows that it's checking until the answer arrives.
// With `known`, there is nothing to check.
export function useLazyActionsMenu< T >( load: () => Promise< T >, known?: T ) {
	const request = useRef( 0 );
	const [ open, setOpen ] = useState( false );
	const [ checking, setChecking ] = useState( false );
	const [ access, setAccess ] = useState< T >();
	// When the check was asked for. One made while pointing past the button can be long ago.
	const requested = useRef( 0 );
	const byKeyboard = useRef( false );
	// The keyboard starts on the first action, which wasn't there yet when the menu opened.
	useLayoutEffect( () => {
		if ( open && ! known && ! checking && byKeyboard.current )
			document
				.querySelector< HTMLElement >(
					'[role="menu"] [role="menuitem"]:not([aria-disabled="true"])'
				)
				?.focus();
	}, [ open, known, checking ] );
	const check = () => {
		if ( known ) return;
		const current = ++request.current;
		requested.current = Date.now();
		setAccess( undefined );
		setChecking( true );
		void load()
			.catch( () => undefined )
			.then( ( result ) => {
				if ( current !== request.current ) return;
				setAccess( result );
				setChecking( false );
			} );
	};
	return {
		access: known ?? access,
		checking: ! known && checking,
		menu: {
			open,
			onOpenChange( next: boolean, { event }: { event: Event } ) {
				// A click made with the keyboard has no click count.
				byKeyboard.current = ! ( event instanceof MouseEvent && event.detail > 0 );
				if ( next && ( Date.now() - requested.current > FRESH_MS || ( ! checking && ! access ) ) )
					check();
				// Check again the next time it opens.
				if ( ! next ) requested.current = 0;
				setOpen( next );
			},
		},
		trigger: {
			onPointerEnter: () => {
				if ( ! open && ! checking ) check();
			},
		},
	};
}

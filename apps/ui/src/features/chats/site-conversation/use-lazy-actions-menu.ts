import { useLayoutEffect, useRef, useState } from 'react';

// Check what someone may do only when they reach for the menu. It starts when they point at the
// button, and the menu opens right away and shows that it's checking until the answer arrives.
export function useLazyActionsMenu< T >( load: () => Promise< T > ) {
	const request = useRef( 0 );
	const [ open, setOpen ] = useState( false );
	const [ checking, setChecking ] = useState( false );
	const [ access, setAccess ] = useState< T >();
	const requested = useRef( false );
	const byKeyboard = useRef( false );
	// The keyboard starts on the first action, which wasn't there yet when the menu opened.
	useLayoutEffect( () => {
		if ( open && ! checking && byKeyboard.current )
			document
				.querySelector< HTMLElement >(
					'[role="menu"] [role="menuitem"]:not([aria-disabled="true"])'
				)
				?.focus();
	}, [ open, checking ] );
	const check = () => {
		const current = ++request.current;
		requested.current = true;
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
		access,
		checking,
		menu: {
			open,
			onOpenChange( next: boolean, { event }: { event: Event } ) {
				// A click made with the keyboard has no click count.
				byKeyboard.current = ! ( event instanceof MouseEvent && event.detail > 0 );
				if ( next && ! requested.current ) check();
				// Check again the next time it opens.
				if ( ! next ) requested.current = false;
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

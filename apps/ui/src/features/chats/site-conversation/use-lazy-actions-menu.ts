import { useRef, useState } from 'react';

// Resolve the actions before showing the popup so it doesn't resize under the pointer.
export function useLazyActionsMenu< T >( load: () => Promise< T > ) {
	const request = useRef( 0 );
	const [ open, setOpen ] = useState( false );
	const [ checking, setChecking ] = useState( false );
	const [ access, setAccess ] = useState< T >();
	const cancel = () => {
		if ( ! checking ) return;
		request.current++;
		setChecking( false );
	};
	return {
		access,
		menu: {
			open,
			onOpenChange( next: boolean ) {
				if ( ! next ) {
					cancel();
					setOpen( false );
					return;
				}
				if ( checking ) return;
				const current = ++request.current;
				setChecking( true );
				void load()
					.catch( () => undefined )
					.then( ( result ) => {
						if ( current !== request.current ) return;
						setAccess( result );
						setChecking( false );
						setOpen( true );
					} );
			},
		},
		trigger: {
			'aria-busy': checking || undefined,
			onBlur: cancel,
			onKeyDown: ( event: { key: string } ) => {
				if ( event.key === 'Escape' ) cancel();
			},
		},
	};
}

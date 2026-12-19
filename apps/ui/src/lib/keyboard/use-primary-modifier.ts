import { useEffect, useState } from 'react';
import { matchesShortcutModifiers } from './shortcuts';

export function usePrimaryModifier() {
	const [ held, setHeld ] = useState( false );
	useEffect( () => {
		const update = ( event: KeyboardEvent ) => setHeld( matchesShortcutModifiers( event ) );
		const reset = () => setHeld( false );
		window.addEventListener( 'keydown', update, true );
		window.addEventListener( 'keyup', update, true );
		window.addEventListener( 'blur', reset );
		return () => {
			window.removeEventListener( 'keydown', update, true );
			window.removeEventListener( 'keyup', update, true );
			window.removeEventListener( 'blur', reset );
		};
	}, [] );
	return held;
}

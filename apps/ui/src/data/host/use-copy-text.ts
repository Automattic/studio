import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dismissToast, errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';

// Electron only permits clipboard writes through its host connector.
export function useCopyText(
	text: string,
	{ inlineError = false }: { inlineError?: boolean } = {}
) {
	const connector = useConnector();
	const [ feedback, setFeedback ] = useState< { text: string; result: 'copied' | 'failed' } >();
	const resetTimer = useRef< ReturnType< typeof setTimeout > | null >( null );
	const unmounted = useRef( false );

	useEffect( () => {
		unmounted.current = false;
		return () => {
			unmounted.current = true;
			if ( resetTimer.current ) clearTimeout( resetTimer.current );
		};
	}, [] );

	const copy = useCallback( async () => {
		let result: 'copied' | 'failed';
		try {
			await connector.copyText( text );
			dismissToast( 'clipboard-error' );
			result = 'copied';
		} catch ( error ) {
			if ( ! inlineError || unmounted.current ) {
				toast.error( __( 'Could not copy' ), {
					id: 'clipboard-error',
					description: errorMessage( error ),
				} );
			}
			result = 'failed';
		}
		if ( ! unmounted.current ) {
			if ( resetTimer.current ) clearTimeout( resetTimer.current );
			setFeedback( { text, result } );
			resetTimer.current = setTimeout( () => setFeedback( undefined ), 2000 );
		}
		return result === 'copied';
	}, [ connector, text, inlineError ] );

	const result = feedback?.text === text ? feedback.result : undefined;
	return { copied: result === 'copied', failed: result === 'failed', copy };
}

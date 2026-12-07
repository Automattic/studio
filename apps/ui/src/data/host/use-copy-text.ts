import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dismissToast, errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';

// Electron only permits clipboard writes through its host connector.
export function useCopyText(
	text: string,
	{
		isInlineFeedbackVisible,
		fallbackSuccessMessage,
	}: { isInlineFeedbackVisible?: () => boolean; fallbackSuccessMessage?: string } = {}
) {
	const connector = useConnector();
	const [ feedback, setFeedback ] = useState< {
		text: string;
		result: 'copied' | 'failed';
		sequence: number;
	} >();
	const feedbackSequence = useRef( 0 );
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
			if ( fallbackSuccessMessage && ! isInlineFeedbackVisible?.() ) {
				toast.success( fallbackSuccessMessage, { id: 'clipboard-success' } );
			}
			result = 'copied';
		} catch ( error ) {
			if ( ! isInlineFeedbackVisible?.() ) {
				toast.error( __( 'Could not copy' ), {
					id: 'clipboard-error',
					description: errorMessage( error ),
				} );
			}
			result = 'failed';
		}
		if ( ! unmounted.current ) {
			if ( resetTimer.current ) clearTimeout( resetTimer.current );
			const sequence = ++feedbackSequence.current;
			setFeedback( { text, result, sequence } );
			resetTimer.current = setTimeout( () => setFeedback( undefined ), 2000 );
		}
		return result === 'copied';
	}, [ connector, text, isInlineFeedbackVisible, fallbackSuccessMessage ] );

	const current = feedback?.text === text ? feedback : undefined;
	return {
		copied: current?.result === 'copied',
		failed: current?.result === 'failed',
		feedbackSequence: current?.sequence,
		copy,
	};
}

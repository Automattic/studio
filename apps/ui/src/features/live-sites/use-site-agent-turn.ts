import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { appendLiveSiteMessages, getLiveSiteConversation } from '@/data/live-sites';
import {
	getTurnMessages,
	isTurnOver,
	reduceTurn,
	startTurn,
	type TurnState,
	type TurnEvent,
} from './turn';

// Runs one site agent turn at a time for a live site: stores the user's message, streams the
// turn, then stores what the agent said. `onCompleted` runs when the agent finishes its reply.
export function useSiteAgentTurn( blogId: number, onCompleted: () => void ) {
	const connector = useConnector();
	const [ turn, setTurn ] = useState< TurnState | null >( null );
	const controllerRef = useRef< AbortController | null >( null );
	const onCompletedRef = useRef( onCompleted );
	useEffect( () => {
		onCompletedRef.current = onCompleted;
	}, [ onCompleted ] );
	useEffect( () => () => controllerRef.current?.abort(), [ blogId ] );

	const send = useCallback(
		async ( text: string ) => {
			const stream = connector.streamSiteAgentTurn;
			if ( ! stream || controllerRef.current ) return;
			const { sessionId } = getLiveSiteConversation( blogId );
			appendLiveSiteMessages( blogId, [ { id: crypto.randomUUID(), role: 'user', text } ] );
			const controller = new AbortController();
			controllerRef.current = controller;
			let state = startTurn();
			const apply = ( event: TurnEvent ) => {
				state = reduceTurn( state, event );
				setTurn( state );
			};
			setTurn( state );
			try {
				for await ( const event of stream( {
					blogId,
					sessionId,
					text,
					signal: controller.signal,
				} ) ) {
					apply( event );
					if ( isTurnOver( state ) ) break;
				}
				if ( ! isTurnOver( state ) ) {
					apply( {
						type: 'failed',
						message: __( 'The site’s agent ended the turn without a reply.' ),
					} );
				}
			} catch ( error ) {
				apply(
					controller.signal.aborted
						? { type: 'cancelled' }
						: { type: 'failed', message: getErrorMessage( error ) ?? __( 'Something went wrong.' ) }
				);
			} finally {
				if ( controllerRef.current === controller ) controllerRef.current = null;
				appendLiveSiteMessages( blogId, getTurnMessages( state ) );
				setTurn( null );
				if ( state.status === 'completed' ) onCompletedRef.current();
			}
		},
		[ blogId, connector ]
	);

	const cancel = useCallback( () => controllerRef.current?.abort(), [] );

	return { turn, send, cancel };
}

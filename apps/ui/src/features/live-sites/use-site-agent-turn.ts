import { toImageDataUrl, type StudioChatImage } from '@studio/agent/protocol/chat-images';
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
	// Previews of the images sent in this window, by message id. They stay out of the stored
	// history, which keeps only the count.
	const [ imagePreviews, setImagePreviews ] = useState< Record< string, string[] > >( {} );
	const controllerRef = useRef< AbortController | null >( null );
	const onCompletedRef = useRef( onCompleted );
	useEffect( () => {
		onCompletedRef.current = onCompleted;
	}, [ onCompleted ] );
	useEffect( () => () => controllerRef.current?.abort(), [ blogId ] );

	const send = useCallback(
		async ( text: string, images: StudioChatImage[] = [] ) => {
			const stream = connector.streamSiteAgentTurn;
			if ( ! stream || controllerRef.current ) return;
			const { sessionId } = getLiveSiteConversation( blogId );
			const messageId = crypto.randomUUID();
			if ( images.length ) {
				setImagePreviews( ( current ) => ( {
					...current,
					[ messageId ]: images.map( ( image ) =>
						toImageDataUrl( image.mimeType, image.dataBase64 )
					),
				} ) );
			}
			appendLiveSiteMessages( blogId, [
				{
					id: messageId,
					role: 'user',
					text,
					...( images.length ? { imageCount: images.length } : {} ),
				},
			] );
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
					images,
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

	return { turn, send, cancel, imagePreviews };
}

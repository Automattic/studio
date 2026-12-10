import { Alert, AlertActions, AlertDescription, AlertTitle, Button } from '@studio/ds';
import { ChatIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { memo, useState } from 'react';
import styles from './style.module.css';
import type { NewChatOffer } from '@studio/agent/protocol/chat-artifacts';

// The agent's offer to go on with a site it created in a chat of that site's own,
// starting with the first message it wrote.
export const NewChatOfferCard = memo( function NewChatOfferCard( {
	offer,
	onStart,
}: {
	offer: NewChatOffer;
	onStart?: ( offer: NewChatOffer ) => Promise< void >;
} ) {
	const [ starting, setStarting ] = useState( false );
	// translators: %s is the name of a site.
	const title = sprintf( __( 'Continue on “%s” in a new chat' ), offer.siteName );
	return (
		<Alert role="group" aria-label={ title } className={ styles.card }>
			<ChatIcon />
			<AlertTitle>{ title }</AlertTitle>
			<AlertDescription>
				<p className={ styles.prompt }>{ offer.prompt }</p>
			</AlertDescription>
			{ onStart ? (
				<AlertActions>
					<Button
						variant="accent"
						loading={ starting }
						onClick={ async () => {
							setStarting( true );
							try {
								await onStart( offer );
							} finally {
								setStarting( false );
							}
						} }
					>
						{ __( 'Start chat' ) }
					</Button>
				</AlertActions>
			) : null }
		</Alert>
	);
} );

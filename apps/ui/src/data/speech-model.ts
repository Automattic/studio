import { __, sprintf } from '@wordpress/i18n';
import { clearToast, toast } from '@/data/app-messages';
import type { Connector } from '@/data/core';
import type { SpeechModelId } from '@studio/common/lib/voice-input-format';

type VoiceInputConnector = Connector &
	Required<
		Pick< Connector, 'getVoiceInputStatus' | 'prepareVoiceInput' | 'transcribeVoiceInput' >
	>;

const TOAST_ID = 'voice-input-model';
const POLL_MS = 1000;

export function hasVoiceInput( connector: Connector ): connector is VoiceInputConnector {
	return (
		!! connector.getVoiceInputStatus &&
		!! connector.prepareVoiceInput &&
		!! connector.transcribeVoiceInput
	);
}

/**
 * Has the host download a speech model, the one chosen in Settings unless told which, if it doesn't
 * have it. A notice follows the download.
 */
export async function prepareSpeechModel(
	connector: VoiceInputConnector,
	model?: SpeechModelId
): Promise< void > {
	if ( ( await connector.getVoiceInputStatus( model ) ).model === 'ready' ) {
		return;
	}
	let settled = false;
	const show = ( description?: string ) =>
		toast.processing( __( 'Downloading the speech model' ), {
			id: TOAST_ID,
			durationMs: 0,
			description,
		} );
	show();
	const poll = setInterval( () => {
		void connector.getVoiceInputStatus( model ).then( ( status ) => {
			if ( ! settled && status.model === 'downloading' ) {
				show(
					sprintf(
						/* translators: 1: percentage downloaded. 2: size of the download in megabytes. */
						__( '%1$d%% of %2$d MB' ),
						Math.floor( ( status.downloadedBytes / status.totalBytes ) * 100 ),
						Math.round( status.totalBytes / 1_000_000 )
					)
				);
			}
		} );
	}, POLL_MS );
	try {
		await connector.prepareVoiceInput( model );
		settled = true;
		clearToast( TOAST_ID );
	} catch ( error ) {
		settled = true;
		toast.error( __( 'Couldn’t download the speech model' ), { id: TOAST_ID } );
		throw error;
	} finally {
		clearInterval( poll );
	}
}

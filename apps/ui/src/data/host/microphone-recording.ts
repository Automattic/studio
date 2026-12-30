export interface MicrophoneRecording {
	/** Ends the recording and returns its mono samples at the rate asked for. */
	stop(): Promise< Float32Array >;
	/** Ends the recording and drops it. */
	cancel(): void;
}

export function canRecordMicrophone(): boolean {
	return (
		typeof MediaRecorder !== 'undefined' &&
		typeof OfflineAudioContext !== 'undefined' &&
		!! navigator.mediaDevices?.getUserMedia
	);
}

/**
 * Records the microphone until stopped. Rejects with the browser's own error when the person
 * refuses the microphone (`NotAllowedError`) or there is none (`NotFoundError`).
 */
export async function startMicrophoneRecording(
	sampleRate: number
): Promise< MicrophoneRecording > {
	const stream = await navigator.mediaDevices.getUserMedia( { audio: { channelCount: 1 } } );
	const release = () => stream.getTracks().forEach( ( track ) => track.stop() );
	const chunks: Blob[] = [];
	let recorder: MediaRecorder;
	try {
		recorder = new MediaRecorder( stream );
		recorder.addEventListener( 'dataavailable', ( event ) => chunks.push( event.data ) );
		recorder.start();
	} catch ( error ) {
		release();
		throw error;
	}
	return {
		async stop() {
			const stopped = new Promise< void >( ( resolve ) =>
				recorder.addEventListener( 'stop', () => resolve(), { once: true } )
			);
			recorder.stop();
			await stopped;
			release();
			const encoded = await new Blob( chunks ).arrayBuffer();
			if ( ! encoded.byteLength ) {
				return new Float32Array( 0 );
			}
			// Decoding resamples to the context's rate.
			const audio = await new OfflineAudioContext( 1, 1, sampleRate ).decodeAudioData( encoded );
			const samples = new Float32Array( audio.length );
			for ( let channel = 0; channel < audio.numberOfChannels; channel++ ) {
				const data = audio.getChannelData( channel );
				for ( let index = 0; index < data.length; index++ ) {
					samples[ index ] += data[ index ] / audio.numberOfChannels;
				}
			}
			return samples;
		},
		cancel() {
			if ( recorder.state !== 'inactive' ) {
				recorder.stop();
			}
			release();
		},
	};
}

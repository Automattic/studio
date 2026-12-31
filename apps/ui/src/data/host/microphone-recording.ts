import { openMicrophone } from './microphones';

export interface MicrophoneRecording {
	/** The browser's label for the microphone. */
	label: string;
	/** How loud the sound is now, from 0 (a quiet room) to 1 (loud speech). */
	getLevel(): number;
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

// Decibels, relative to the loudest sound the microphone can record.
const QUIET_DB = -50;
const LOUD_DB = -8;

function meterLevel( stream: MediaStream ) {
	const context = new AudioContext();
	const analyser = context.createAnalyser();
	analyser.fftSize = 1024;
	context.createMediaStreamSource( stream ).connect( analyser );
	void context.resume();
	const samples = new Float32Array( analyser.fftSize );
	return {
		getLevel() {
			analyser.getFloatTimeDomainData( samples );
			const power = samples.reduce( ( sum, sample ) => sum + sample * sample, 0 ) / samples.length;
			const level = ( 10 * Math.log10( power ) - QUIET_DB ) / ( LOUD_DB - QUIET_DB );
			// The curve sets words apart from each other.
			return Math.min( 1, Math.max( 0, level ) ) ** 1.5;
		},
		close: () => void context.close(),
	};
}

/**
 * Records the microphone with this name until stopped, or the system's default one. Rejects with the browser's own error when the person
 * refuses the microphone (`NotAllowedError`) or there is none (`NotFoundError`).
 */
export async function startMicrophoneRecording(
	sampleRate: number,
	microphone?: string | null
): Promise< MicrophoneRecording > {
	const stream = await openMicrophone( microphone );
	let meter: ReturnType< typeof meterLevel > | undefined;
	const release = () => {
		meter?.close();
		stream.getTracks().forEach( ( track ) => track.stop() );
	};
	const chunks: Blob[] = [];
	let recorder: MediaRecorder;
	try {
		meter = meterLevel( stream );
		recorder = new MediaRecorder( stream );
		recorder.addEventListener( 'dataavailable', ( event ) => chunks.push( event.data ) );
		recorder.start();
	} catch ( error ) {
		release();
		throw error;
	}
	return {
		label: stream.getAudioTracks()[ 0 ]?.label ?? '',
		getLevel: meter.getLevel,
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

import {
	VOICE_INPUT_MAX_SAMPLES,
	VOICE_INPUT_SAMPLE_RATE,
} from '@studio/common/lib/voice-input-format';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clearToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	canRecordMicrophone,
	startMicrophoneRecording,
	type MicrophoneRecording,
} from '@/data/host/microphone-recording';
import { getMicrophoneName } from '@/data/host/microphones';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenSettings } from '@/data/use-open-settings';
import type { Connector } from '@/data/core';

export type VoiceInputPhase = 'idle' | 'starting' | 'recording' | 'transcribing';

type VoiceInputConnector = Connector &
	Required<
		Pick< Connector, 'getVoiceInputStatus' | 'prepareVoiceInput' | 'transcribeVoiceInput' >
	>;

const TOAST_ID = 'voice-input';
const MODEL_TOAST_ID = 'voice-input-model';
const MODEL_POLL_MS = 1000;
const MAX_RECORDING_MS = ( VOICE_INPUT_MAX_SAMPLES / VOICE_INPUT_SAMPLE_RATE ) * 1000;
// Less than this is a slip of the finger, not speech.
const MIN_SAMPLES = VOICE_INPUT_SAMPLE_RATE * 0.3;
// A speech model makes up words for a silent recording, so it never gets one.
const SILENCE_LEVEL = 0.01;

function hasVoiceInput( connector: Connector ): connector is VoiceInputConnector {
	return (
		!! connector.getVoiceInputStatus &&
		!! connector.prepareVoiceInput &&
		!! connector.transcribeVoiceInput
	);
}

function microphoneErrorTitle( error: unknown ): string {
	const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
	if ( name === 'NotAllowedError' ) {
		return __( 'Allow microphone access to dictate' );
	}
	if ( name === 'NotFoundError' ) {
		return __( 'No microphone found' );
	}
	return __( 'Couldn’t start the microphone' );
}

// The host downloads the speech model the first time. A notice follows the download.
async function prepareModel( connector: VoiceInputConnector ): Promise< void > {
	if ( ( await connector.getVoiceInputStatus() ).model === 'ready' ) {
		return;
	}
	let settled = false;
	const show = ( description?: string ) =>
		toast.processing( __( 'Downloading the speech model' ), {
			id: MODEL_TOAST_ID,
			durationMs: 0,
			description,
		} );
	show();
	const poll = setInterval( () => {
		void connector.getVoiceInputStatus().then( ( status ) => {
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
	}, MODEL_POLL_MS );
	try {
		await connector.prepareVoiceInput();
		settled = true;
		clearToast( MODEL_TOAST_ID );
	} catch ( error ) {
		settled = true;
		toast.error( __( 'Couldn’t download the speech model' ), { id: MODEL_TOAST_ID } );
		throw error;
	} finally {
		clearInterval( poll );
	}
}

/**
 * Dictation into a text field: records the microphone, and gives `onText` what the host's speech
 * model heard. `available` is false where the host has no speech model or the feature is off.
 * `download.open` is true while it waits for a yes to download the speech model. `getLevel` is
 * there while it records, and says how loud the sound is.
 */
export function useVoiceInput( onText: ( text: string ) => void ) {
	const connector = useConnector();
	const openSettings = useOpenSettings();
	const preferences = useUserPreferences().data;
	const available =
		!! preferences?.voiceInput && hasVoiceInput( connector ) && canRecordMicrophone();
	const [ phase, setPhase ] = useState< VoiceInputPhase >( 'idle' );
	const [ download, setDownload ] = useState( { open: false, totalBytes: 0 } );
	const active = useRef<
		| {
				recording: MicrophoneRecording;
				model: Promise< void >;
				limit: ReturnType< typeof setTimeout >;
		  }
		| undefined
	>( undefined );
	const [ getLevel, setGetLevel ] = useState< MicrophoneRecording[ 'getLevel' ] >();
	const mounted = useRef( true );
	const latest = useRef( {
		onText,
		locale: preferences?.locale,
		microphone: preferences?.microphone,
	} );
	useEffect( () => {
		latest.current = {
			onText,
			locale: preferences?.locale,
			microphone: preferences?.microphone,
		};
	} );

	const stop = useCallback( async () => {
		const current = active.current;
		if ( ! current || ! hasVoiceInput( connector ) ) {
			return;
		}
		active.current = undefined;
		clearTimeout( current.limit );
		setGetLevel( undefined );
		setPhase( 'transcribing' );
		try {
			const samples = await current.recording.stop();
			if ( samples.length < MIN_SAMPLES ) {
				return;
			}
			if ( ! samples.some( ( sample ) => Math.abs( sample ) > SILENCE_LEVEL ) ) {
				const name = await getMicrophoneName( current.recording.label );
				toast.info(
					name
						? /* translators: %s: a microphone's name. */
						  sprintf( __( 'No sound from %s' ), name )
						: __( 'No sound from the microphone' ),
					{
						id: TOAST_ID,
						action: {
							label: __( 'Choose microphone' ),
							onClick: () => openSettings( 'general', undefined, 'microphone' ),
						},
					}
				);
				return;
			}
			try {
				await current.model;
			} catch {
				// `prepareModel` has reported it.
				return;
			}
			const text = await connector.transcribeVoiceInput(
				samples.length > VOICE_INPUT_MAX_SAMPLES
					? samples.slice( 0, VOICE_INPUT_MAX_SAMPLES )
					: samples,
				latest.current.locale
			);
			if ( text && mounted.current ) {
				latest.current.onText( text );
			}
		} catch ( error ) {
			console.error( error );
			toast.error( __( 'Couldn’t transcribe the recording' ), { id: TOAST_ID } );
		} finally {
			if ( mounted.current ) {
				setPhase( 'idle' );
			}
		}
	}, [ connector, openSettings ] );

	const record = useCallback( async () => {
		if ( ! hasVoiceInput( connector ) ) {
			return;
		}
		setPhase( 'starting' );
		let recording: MicrophoneRecording;
		try {
			recording = await startMicrophoneRecording(
				VOICE_INPUT_SAMPLE_RATE,
				latest.current.microphone
			);
		} catch ( error ) {
			if ( mounted.current ) {
				setPhase( 'idle' );
			}
			toast.error( microphoneErrorTitle( error ), { id: TOAST_ID } );
			return;
		}
		if ( ! mounted.current ) {
			recording.cancel();
			return;
		}
		const model = prepareModel( connector );
		// Read when the recording stops; until then a failure has no handler.
		model.catch( () => undefined );
		active.current = { recording, model, limit: setTimeout( () => void stop(), MAX_RECORDING_MS ) };
		setGetLevel( () => recording.getLevel );
		setPhase( 'recording' );
	}, [ connector, stop ] );

	// The first use downloads the speech model, so it asks first.
	const start = useCallback( async () => {
		if ( ! hasVoiceInput( connector ) ) {
			return;
		}
		setPhase( 'starting' );
		const status = await connector.getVoiceInputStatus().catch( () => undefined );
		if ( ! mounted.current ) {
			return;
		}
		if ( status?.model === 'missing' ) {
			setDownload( { open: true, totalBytes: status.totalBytes } );
			setPhase( 'idle' );
			return;
		}
		await record();
	}, [ connector, record ] );

	const confirmDownload = useCallback( () => {
		setDownload( ( current ) => ( { ...current, open: false } ) );
		void record();
	}, [ record ] );

	const cancelDownload = useCallback( () => {
		setDownload( ( current ) => ( { ...current, open: false } ) );
	}, [] );

	useEffect( () => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			if ( active.current ) {
				clearTimeout( active.current.limit );
				active.current.recording.cancel();
				active.current = undefined;
			}
		};
	}, [] );

	const toggle = useCallback( () => {
		if ( phase === 'idle' ) {
			void start();
		} else if ( phase === 'recording' ) {
			void stop();
		}
	}, [ phase, start, stop ] );

	return { available, phase, getLevel, toggle, download, confirmDownload, cancelDownload };
}

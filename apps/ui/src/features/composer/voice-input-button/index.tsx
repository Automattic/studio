import { IconButton, Spinner } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { MicIcon } from 'lucide-react';
import { useRef } from 'react';
import { SpeechModelDownloadDialog } from '@/features/speech-model';
import { RecordingIcon } from './recording-icon';
import type { useVoiceInput } from '@/data/use-voice-input';

/** Dictation: a press starts the microphone, the next one writes what was said. */
export function VoiceInputButton( { voice }: { voice: ReturnType< typeof useVoiceInput > } ) {
	const { available, phase, getLevel, toggle, download, confirmDownload, cancelDownload } = voice;
	const button = useRef< HTMLButtonElement >( null );
	if ( ! available ) {
		return null;
	}
	const recording = phase === 'recording';
	const transcribing = phase === 'transcribing';
	return (
		<>
			<IconButton
				ref={ button }
				variant="accent-ghost"
				label={ __( 'Dictate' ) }
				tooltipLabel={
					recording
						? __( 'Stop dictation' )
						: transcribing
						? __( 'Transcribing…' )
						: __( 'Dictate' )
				}
				icon={
					transcribing ? (
						<Spinner aria-hidden />
					) : getLevel ? (
						<RecordingIcon getLevel={ getLevel } />
					) : (
						<MicIcon />
					)
				}
				aria-pressed={ recording }
				aria-busy={ transcribing }
				disabled={ phase === 'starting' || transcribing }
				onClick={ toggle }
			/>
			<SpeechModelDownloadDialog
				open={ download.open }
				totalBytes={ download.totalBytes }
				returnFocus={ button }
				onCancel={ cancelDownload }
				onConfirm={ confirmDownload }
			/>
		</>
	);
}

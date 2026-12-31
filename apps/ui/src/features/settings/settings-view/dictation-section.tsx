import { __ } from '@wordpress/i18n';
import { canRecordMicrophone } from '@/data/host/microphone-recording';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { ExperimentalFeatureRow } from './experimental-section';
import { MicrophoneRow } from './microphone-row';
import { SettingsGroup } from './rows';
import { SpeechModelRow } from './speech-model-row';

/** Voice input and its settings, or nothing where the host has no voice input. */
export function DictationSection() {
	const { data: saved } = useUserPreferences();
	if ( saved?.experimentalFeatures?.voiceInput === undefined ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'Dictation' ) }
			description={ __( 'We’re still working on this feature. It may change or go away.' ) }
		>
			<ExperimentalFeatureRow id="voiceInput" />
			{ saved.voiceInput && canRecordMicrophone() && (
				<>
					<MicrophoneRow />
					<SpeechModelRow />
				</>
			) }
		</SettingsGroup>
	);
}

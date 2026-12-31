import { __ } from '@wordpress/i18n';
import { canRecordMicrophone } from '@/data/host/microphone-recording';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { ExperimentalFeatureRow } from './experimental-section';
import { MicrophoneRow } from './microphone-row';
import { SettingsGroup } from './rows';
import { SpeechModelRow } from './speech-model-row';
import styles from './style.module.css';

export function VoicePanel() {
	const { data: saved } = useUserPreferences();
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup
				title={ __( 'Dictation' ) }
				description={ __( 'We’re still working on this feature. It may change or go away.' ) }
			>
				<ExperimentalFeatureRow id="voiceInput" />
				{ saved?.voiceInput && canRecordMicrophone() && (
					<>
						<MicrophoneRow />
						<SpeechModelRow />
					</>
				) }
			</SettingsGroup>
		</div>
	);
}

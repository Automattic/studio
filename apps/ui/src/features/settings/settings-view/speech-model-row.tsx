import {
	DEFAULT_SPEECH_MODEL,
	SPEECH_MODEL_BYTES,
	type SpeechModelId,
} from '@studio/common/lib/voice-input-format';
import { useMutation, useQuery } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useConnector } from '@/data/core';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { getAppSettingLabels } from '@/data/settings-sections';
import { hasVoiceInput, prepareSpeechModel } from '@/data/speech-model';
import { SpeechModelDownloadDialog } from '@/features/speech-model';
import { SettingsRow, SettingsSelect } from './rows';

const inMegabytes = ( bytes: number ) => Math.round( bytes / 1_000_000 );

const getSpeechModelOptions = (): Array< {
	value: SpeechModelId;
	label: string;
	description: string;
} > => [
	{
		value: 'system',
		label: __( 'Built-in' ),
		description: __( 'Comes with macOS. Writes the language you use in WordPress Studio.' ),
	},
	{
		value: 'whisper-base',
		label: __( 'Small' ),
		description: sprintf(
			/* translators: %d: the size of the download in megabytes. "Whisper Base" is a product name. */
			__( '%d MB, 99 languages. Whisper Base by OpenAI.' ),
			inMegabytes( SPEECH_MODEL_BYTES[ 'whisper-base' ] )
		),
	},
	{
		value: 'parakeet-v3',
		label: __( 'Large' ),
		description: sprintf(
			/* translators: %d: the size of the download in megabytes. "Parakeet v3" is a product name. */
			__( 'High accuracy. %d MB, 25 languages. Parakeet v3 by NVIDIA.' ),
			inMegabytes( SPEECH_MODEL_BYTES[ 'parakeet-v3' ] )
		),
	},
];

/** Which speech model writes what voice input hears. One the host doesn't have is downloaded. */
export function SpeechModelRow() {
	const connector = useConnector();
	const { data: preferences } = useUserPreferences();
	const locale = preferences?.locale;
	const saved = preferences?.speechModel ?? DEFAULT_SPEECH_MODEL;
	const { mutateAsync: save } = useSaveUserPreferences();
	const [ download, setDownload ] = useState< {
		open: boolean;
		model: SpeechModelId;
		totalBytes?: number;
	} >( { open: false, model: saved } );
	const { data: hasBuiltIn = false } = useQuery( {
		queryKey: [ 'built-in-speech-model', locale ],
		queryFn: async () =>
			hasVoiceInput( connector ) &&
			( await connector.getVoiceInputStatus( 'system' ) ).model !== 'unavailable',
	} );
	const choose = useMutation( {
		mutationFn: async ( { model, confirmed }: { model: SpeechModelId; confirmed?: boolean } ) => {
			if ( ! hasVoiceInput( connector ) ) {
				return;
			}
			const status = await connector.getVoiceInputStatus( model );
			if ( status.model === 'missing' && ! confirmed ) {
				setDownload( { open: true, model, totalBytes: status.totalBytes } );
				return;
			}
			await save( { speechModel: model } );
			// It reports a failure itself, and the next dictation offers the download again.
			void prepareSpeechModel( connector, model ).catch( () => undefined );
		},
	} );
	const title = getAppSettingLabels().speechModel;
	const close = () => setDownload( ( current ) => ( { ...current, open: false } ) );

	return (
		<>
			<SettingsRow
				settingId="speech-model"
				title={ title }
				error={
					choose.isError
						? __( 'An error occurred while saving settings. Please try again.' )
						: undefined
				}
			>
				<SettingsSelect
					label={ title }
					value={ saved }
					options={ getSpeechModelOptions().filter(
						( { value } ) => value !== 'system' || value === saved || hasBuiltIn
					) }
					onChange={ ( model ) => choose.mutate( { model } ) }
				/>
			</SettingsRow>
			<SpeechModelDownloadDialog
				open={ download.open }
				totalBytes={ download.totalBytes }
				onCancel={ close }
				onConfirm={ () => {
					close();
					choose.mutate( { model: download.model, confirmed: true } );
				} }
			/>
		</>
	);
}

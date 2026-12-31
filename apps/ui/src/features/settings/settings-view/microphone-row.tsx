import { Button } from '@studio/ds';
import { useMutation } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { allowMicrophone, getMicrophoneTitle } from '@/data/host/microphones';
import { useMicrophones } from '@/data/queries/use-microphones';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { getAppSettingLabels } from '@/data/settings-sections';
import { UNSET } from './preferences';
import { SettingsRow, SettingsSelect } from './rows';

/** Which microphone voice input records. */
export function MicrophoneRow() {
	const { data: microphones, refetch } = useMicrophones();
	const saved = useUserPreferences().data?.microphone;
	const { mutate, isError } = useSaveUserPreferences();
	const allow = useMutation( { mutationFn: allowMicrophone, onSuccess: () => refetch() } );
	const title = getAppSettingLabels().microphone;

	if ( microphones?.hidden ) {
		return (
			<SettingsRow
				settingId="microphone"
				title={ title }
				description={ __( 'Allow the microphone to see the ones you can choose.' ) }
				error={
					allow.isError
						? __( 'Allow the microphone for this page in your browser’s settings.' )
						: undefined
				}
			>
				<Button disabled={ allow.isPending } onClick={ () => allow.mutate() }>
					{ __( 'Allow microphone' ) }
				</Button>
			</SettingsRow>
		);
	}

	const names = microphones?.names ?? [];
	return (
		<SettingsRow
			settingId="microphone"
			title={ title }
			error={
				isError ? __( 'An error occurred while saving settings. Please try again.' ) : undefined
			}
		>
			<SettingsSelect
				label={ title }
				value={ saved ?? UNSET }
				wrapLabel
				options={ [
					{
						value: UNSET,
						label: microphones?.defaultName
							? sprintf(
									/* translators: %s: the name of the microphone the system uses. */
									__( 'System default (%s)' ),
									getMicrophoneTitle( microphones.defaultName, names )
							  )
							: __( 'System default' ),
					},
					...names.map( ( name ) => ( { value: name, label: getMicrophoneTitle( name, names ) } ) ),
					// Keep the saved microphone in the list while it is unplugged.
					...( saved && microphones && ! names.includes( saved )
						? [
								{
									value: saved,
									/* translators: %s: a microphone's name. */
									label: sprintf( __( '%s (not connected)' ), getMicrophoneTitle( saved, names ) ),
								},
						  ]
						: [] ),
				] }
				onChange={ ( value ) => mutate( { microphone: value === UNSET ? null : value } ) }
			/>
		</SettingsRow>
	);
}

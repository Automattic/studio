import { useMutationState } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { SettingsLoadState, SettingsRow, SettingsToggle } from './settings-view/rows';

const saveKey = [ 'save-automatic-checkpoints' ];

export function AutomaticCheckpointsRow() {
	const preferences = useUserPreferences();
	const save = useSaveUserPreferences( saveKey );
	const [ pending ] = useMutationState( {
		filters: { mutationKey: saveKey, exact: true, status: 'pending' },
		select: ( mutation ) =>
			( mutation.state.variables as { checkpointsEnabled: boolean } ).checkpointsEnabled,
	} );
	if ( ! preferences.data ) {
		return (
			<SettingsLoadState
				loadFailed={ preferences.isError }
				onRetry={ () => void preferences.refetch() }
			/>
		);
	}

	const label = __( 'Save checkpoints automatically' );
	return (
		<SettingsRow
			settingId="checkpoints-enabled"
			title={ label }
			description={ __(
				'Saves a checkpoint before chat messages, pulls, and imports. Applies to all sites.'
			) }
			error={
				save.isError
					? __( 'An error occurred while saving settings. Please try again.' )
					: undefined
			}
		>
			<SettingsToggle
				label={ label }
				checked={ pending ?? preferences.data.checkpointsEnabled ?? true }
				disabled={ pending !== undefined }
				onChange={ ( checkpointsEnabled ) => save.mutate( { checkpointsEnabled } ) }
			/>
		</SettingsRow>
	);
}

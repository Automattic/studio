import {
	EXPERIMENTAL_FEATURES,
	EXPERIMENTAL_FEATURE_IDS,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';
import { __ } from '@wordpress/i18n';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { experimentalSettingId } from '@/data/settings-sections';
import { SettingsGroup, SettingsRow, SettingsToggle } from './rows';

export function ExperimentalFeatureRow( { id }: { id: ExperimentalFeatureId } ) {
	const { data: saved } = useUserPreferences();
	const { mutate, isPending, isError, variables } = useSaveUserPreferences();
	const change = variables?.experimentalFeatureChange;
	const name = EXPERIMENTAL_FEATURES[ id ].name();
	return (
		<SettingsRow
			settingId={ experimentalSettingId( id ) }
			title={ name }
			description={ EXPERIMENTAL_FEATURES[ id ].description() }
			error={
				isError ? __( 'An error occurred while saving settings. Please try again.' ) : undefined
			}
		>
			<SettingsToggle
				label={ name }
				checked={ isPending && change ? change.enabled : !! saved?.experimentalFeatures?.[ id ] }
				onChange={ ( enabled ) => mutate( { experimentalFeatureChange: { id, enabled } } ) }
			/>
		</SettingsRow>
	);
}

/**
 * A toggle for each experimental feature the host has, or nothing when there are none. Voice input
 * is in the Dictation group, with its settings.
 */
export function ExperimentalSection() {
	const { data: saved } = useUserPreferences();
	const features = EXPERIMENTAL_FEATURE_IDS.filter(
		( id ) => id !== 'voiceInput' && saved?.experimentalFeatures?.[ id ] !== undefined
	);
	if ( ! features.length ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'Experimental' ) }
			description={ __( 'Try features we’re still working on. They may change or go away.' ) }
		>
			{ features.map( ( id ) => (
				<ExperimentalFeatureRow key={ id } id={ id } />
			) ) }
		</SettingsGroup>
	);
}

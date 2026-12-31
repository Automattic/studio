import {
	EXPERIMENTAL_FEATURES,
	EXPERIMENTAL_FEATURE_IDS,
} from '@studio/common/lib/experimental-features-list';
import { __ } from '@wordpress/i18n';
import { Fragment } from 'react';
import { canRecordMicrophone } from '@/data/host/microphone-recording';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { experimentalSettingId } from '@/data/settings-sections';
import { MicrophoneRow } from './microphone-row';
import { SettingsGroup, SettingsRow, SettingsToggle } from './rows';

/** A toggle for each experimental feature the host has, or nothing when there are none. */
export function ExperimentalSection() {
	const { data: saved } = useUserPreferences();
	const { mutate, isPending, isError, variables } = useSaveUserPreferences();
	const change = variables?.experimentalFeatureChange;
	const features = EXPERIMENTAL_FEATURE_IDS.filter(
		( id ) => saved?.experimentalFeatures?.[ id ] !== undefined
	);
	if ( ! features.length ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'Experimental' ) }
			description={ __( 'Try features we’re still working on. They may change or go away.' ) }
		>
			{ features.map( ( id ) => {
				const name = EXPERIMENTAL_FEATURES[ id ].name();
				return (
					<Fragment key={ id }>
						<SettingsRow
							settingId={ experimentalSettingId( id ) }
							title={ name }
							description={ EXPERIMENTAL_FEATURES[ id ].description() }
							error={
								isError && change?.id === id
									? __( 'An error occurred while saving settings. Please try again.' )
									: undefined
							}
						>
							<SettingsToggle
								label={ name }
								checked={
									isPending && change?.id === id
										? change.enabled
										: !! saved?.experimentalFeatures?.[ id ]
								}
								onChange={ ( enabled ) => mutate( { experimentalFeatureChange: { id, enabled } } ) }
							/>
						</SettingsRow>
						{ id === 'voiceInput' && saved?.voiceInput && canRecordMicrophone() && (
							<MicrophoneRow />
						) }
					</Fragment>
				);
			} ) }
		</SettingsGroup>
	);
}

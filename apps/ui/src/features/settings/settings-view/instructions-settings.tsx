import { __ } from '@wordpress/i18n';
import {
	useAgentInstructionsEnabled,
	useSetAgentInstructionsEnabled,
} from '@/data/queries/use-agent-instructions';
import { AboutYou } from './about-you';
import { InstructionsEditor } from './instructions-editor';
import { SettingsGroup, SettingsRow, SettingsSectionLink, SettingsToggle } from './rows';
import styles from './style.module.css';

export function InstructionsSettings( {
	forBots,
	onManageSite,
}: {
	forBots?: boolean;
	onManageSite?: () => void;
} ) {
	const { data: enabled } = useAgentInstructionsEnabled();
	const setEnabled = useSetAgentInstructionsEnabled();
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup title={ forBots ? __( 'For all bots' ) : __( 'Across all sites' ) }>
				<SettingsRow
					title={ __( 'Use custom instructions' ) }
					description={
						forBots
							? __(
									'Every bot follows these in new chats. What one bot does is in its own settings.'
							  )
							: __( 'Apply your guidance to new chats across all sites.' )
					}
					additionalContent={
						onManageSite ? (
							<SettingsSectionLink onClick={ onManageSite }>
								{ __( 'Manage instructions for this site' ) }
							</SettingsSectionLink>
						) : null
					}
					error={ setEnabled.error?.message }
				>
					<SettingsToggle
						label={ __( 'Use custom instructions' ) }
						checked={ enabled ?? true }
						disabled={ enabled === undefined }
						onChange={ ( value ) => setEnabled.mutate( value ) }
					/>
				</SettingsRow>
				<InstructionsEditor forBots={ forBots } />
			</SettingsGroup>
			{ forBots && <AboutYou /> }
		</div>
	);
}

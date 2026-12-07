import { getMcpServerConfigJson } from '@studio/common/lib/mcp-config';
import { CodeBlock, Field, FieldDescription } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { SettingsHelpLink } from '../settings-help-link';
import { CopyButton } from '@/features/chats';
import { AgentAppsSection } from './agent-apps-section';
import { SettingsGroup } from './rows';
import styles from './style.module.css';

const INSTALL_COMMAND = 'npm install -g wp-studio';

function CopyableCode( {
	code,
	language,
	label,
}: {
	code: string;
	language: string;
	label: string;
} ) {
	return (
		<CodeBlock code={ code } language={ language }>
			<CopyButton text={ code } label={ label } className={ styles.codeBlockCopyButton } />
		</CodeBlock>
	);
}

function ManualMcpSetup() {
	return (
		<SettingsGroup
			title={ __( 'Manual MCP setup' ) }
			settingId="mcp-server"
			description={
				<>
					{ __( 'Connect another MCP app to your local sites.' ) }{ ' ' }
					<SettingsHelpLink docsLinksKey="docsMcp" />
				</>
			}
		>
			<Field>
				<FieldDescription width="full">
					{ __( 'Install the WordPress Studio CLI.' ) }
				</FieldDescription>
				<CopyableCode
					code={ INSTALL_COMMAND }
					language="bash"
					label={ __( 'Copy install command' ) }
				/>
				<FieldDescription width="full">
					{ __( 'Then add this configuration to your app.' ) }
				</FieldDescription>
				<CopyableCode
					code={ getMcpServerConfigJson() }
					language="json"
					label={ __( 'Copy MCP configuration' ) }
				/>
			</Field>
		</SettingsGroup>
	);
}

export function ExternalAppsPanel() {
	return (
		<div className={ styles.preferencesPanel }>
			<AgentAppsSection />
			<ManualMcpSetup />
		</div>
	);
}

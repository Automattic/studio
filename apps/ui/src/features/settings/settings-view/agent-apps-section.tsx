import { AGENT_APP_NAMES, AGENT_PLUGIN_URLS } from '@studio/common/lib/agent-apps';
import { Badge, Button } from '@studio/ds';
import { ExternalLinkIcon, PlugIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector, type AgentApp } from '@/data/core';
import { useAgentApps, useConnectAgentApp } from '@/data/queries/use-agent-apps';
import { getAgentAppDescription } from '@/data/settings-sections';
import { AppIcon } from '@/features/sites';
import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';

function AgentAppRow( { app }: { app: AgentApp } ) {
	const appName = AGENT_APP_NAMES[ app.id ];
	const connector = useConnector();
	const connect = useConnectAgentApp();
	const connected = app.installed && app.connected;
	const pluginUrl = ! connected && AGENT_PLUGIN_URLS[ app.id ];
	let description = getAgentAppDescription( app.id );
	if ( pluginUrl ) {
		description =
			app.id === 'cursor'
				? __( 'Install or manage the WordPress Studio plugin in Cursor.' )
				: __( 'Install the WordPress Studio plugin in ChatGPT.' );
	}
	const isUpdate = !! app.updateStatus;
	const pending = connect.isPending || app.updateStatus === 'updating';
	const canRetry = !! connect.error || app.updateStatus === 'failed';
	const showAction = ! connected || isUpdate || pending || canRetry;
	const getActionLabel = () => {
		if ( ! app.installed ) {
			return __( 'Not installed' );
		}
		if ( connect.isPending && connect.variables.retry ) {
			return __( 'Retrying' );
		}
		if ( pending ) {
			return isUpdate ? __( 'Updating' ) : __( 'Installing' );
		}
		if ( canRetry ) {
			return __( 'Retry' );
		}
		if ( isUpdate ) return __( 'Update' );
		// translators: %s is the name of an agent app, such as Claude Code.
		return sprintf( __( 'Add to %s' ), appName );
	};
	return (
		<SettingsRow
			title={ appName }
			settingId={ `agent-app-${ app.id }` }
			badge={
				connected ? (
					<Badge size="xs" variant="accent">
						{ __( 'Installed' ) }
					</Badge>
				) : null
			}
			icon={
				<AppIcon
					app={ app.id }
					fallback={
						<span className={ styles.appIconFallback }>
							<PlugIcon />
						</span>
					}
				/>
			}
			description={
				<>
					{ description }
					{ connect.error ? (
						<span role="alert" className={ styles.agentAppError }>
							{ connect.error.message }
						</span>
					) : null }
				</>
			}
		>
			{ ( control ) => {
				if ( pluginUrl ) {
					return (
						<Button { ...control } onClick={ () => void connector.openExternalUrl( pluginUrl ) }>
							{ __( 'View plugin' ) }
							<ExternalLinkIcon data-icon="inline-end" />
						</Button>
					);
				}
				return showAction ? (
					<Button
						{ ...control }
						disabled={ ! app.installed || pending }
						disabledAppearance={ pending ? 'outline' : undefined }
						aria-busy={ pending || undefined }
						aria-invalid={ connect.error ? true : undefined }
						onClick={ () => connect.mutate( { id: app.id, retry: canRetry } ) }
					>
						{ getActionLabel() }
					</Button>
				) : null;
			} }
		</SettingsRow>
	);
}

export function AgentAppsSection() {
	const apps = useAgentApps();
	return (
		<SettingsGroup settingId="external-ai-apps" title={ __( 'Agent apps' ) }>
			{ apps.isPending ? <SettingsRow title={ __( 'Loading apps…' ) } /> : null }
			{ apps.isError ? (
				<SettingsRow title={ __( 'Couldn’t load apps.' ) }>
					<Button onClick={ () => void apps.refetch() }>{ __( 'Retry' ) }</Button>
				</SettingsRow>
			) : null }
			{ apps.data?.map( ( app ) => <AgentAppRow key={ app.id } app={ app } /> ) }
		</SettingsGroup>
	);
}

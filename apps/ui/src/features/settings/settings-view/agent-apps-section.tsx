import { AGENT_APP_NAMES, AGENT_PLUGIN_URLS, BOT_APP_NAMES } from '@studio/common/lib/agent-apps';
import { Badge, Button } from '@studio/ds';
import { ExternalLinkIcon, PlugIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector, type AgentApp } from '@/data/core';
import { useAgentApps, useConnectAgentApp } from '@/data/queries/use-agent-apps';
import {
	useOrganizationBots,
	useUpdateOrganizationBots,
} from '@/data/queries/use-organization-bots';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { getAgentAppDescription } from '@/data/settings-sections';
import { AppIcon } from '@/features/sites';
import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';

function AgentAppRow( {
	app,
	multiplayer,
	added,
}: {
	app: AgentApp;
	multiplayer: boolean;
	added: boolean;
} ) {
	const appName = AGENT_APP_NAMES[ app.id ];
	const connector = useConnector();
	const connect = useConnectAgentApp();
	const add = useUpdateOrganizationBots();
	const botApp = multiplayer ? app.botApp : undefined;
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
				connected || added ? (
					<>
						{ connected && (
							<Badge size="xs" variant="accent">
								{ __( 'Installed' ) }
							</Badge>
						) }
						{ added && <Badge size="xs">{ __( 'Bot' ) }</Badge> }
					</>
				) : null
			}
			icon={ <AppIcon app={ app.id } fallback={ <PlugIcon /> } /> }
			description={
				<>
					{ description }
					{ botApp && app.botIssue && (
						<span className={ styles.agentAppError }>{ app.botIssue }</span>
					) }
					{ add.error && (
						<span role="alert" className={ styles.agentAppError }>
							{ add.error.message }
						</span>
					) }
					{ connect.error ? (
						<span role="alert" className={ styles.agentAppError }>
							{ connect.error.message }
						</span>
					) : null }
				</>
			}
		>
			{ ( control ) => {
				return (
					<>
						{ pluginUrl ? (
							<Button { ...control } onClick={ () => void connector.openExternalUrl( pluginUrl ) }>
								{ __( 'View plugin' ) }
								<ExternalLinkIcon data-icon="inline-end" />
							</Button>
						) : showAction ? (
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
						) : null }
						{ botApp && ! added && (
							<Button
								{ ...control }
								loading={ add.isPending }
								aria-label={ sprintf(
									/* translators: %s: Claude Code or Codex. */
									__( 'Add %s as bot' ),
									BOT_APP_NAMES[ botApp ]
								) }
								onClick={ () => add.mutate( { app: botApp } ) }
							>
								{ __( 'Add as bot' ) }
							</Button>
						) }
					</>
				);
			} }
		</SettingsRow>
	);
}

export function AgentAppsSection() {
	const apps = useAgentApps();
	const connector = useConnector();
	const preferences = useUserPreferences();
	const multiplayer = connector.capabilities.localMachine && !! preferences.data?.multiplayer;
	const { data: bots } = useOrganizationBots( { enabled: multiplayer } );
	return (
		<SettingsGroup
			settingId="external-ai-apps"
			title={ __( 'AI apps' ) }
			description={ __( 'Use WordPress Studio from Claude, ChatGPT and other AI apps.' ) }
		>
			{ apps.isPending ? <SettingsRow title={ __( 'Loading apps…' ) } /> : null }
			{ apps.isError ? (
				<SettingsRow title={ __( 'Couldn’t load apps.' ) }>
					<Button onClick={ () => void apps.refetch() }>{ __( 'Retry' ) }</Button>
				</SettingsRow>
			) : null }
			{ apps.data?.map( ( app ) => (
				<AgentAppRow
					key={ app.id }
					app={ app }
					multiplayer={ multiplayer }
					added={ multiplayer && !! bots?.some( ( bot ) => bot.app === app.id ) }
				/>
			) ) }
		</SettingsGroup>
	);
}

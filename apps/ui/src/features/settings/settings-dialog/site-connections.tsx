import { Button, IconButton, Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { EllipsisVerticalIcon, PlusIcon } from '@studio/ds/icons';
import { getProvider, getProviderSites, type SitesProviderId } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConnectedHostingProviders, useSitesProviders } from '@/data/queries/use-remote-sites';
import { useIsSiteBusy } from '@/data/queries/use-sites';
import { useEditRemoteSite, useTestRemoteSite } from '@/data/queries/use-sync-site';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteHostname } from '@/data/remote-site-name';
import { useSiteSyncActivity } from '@/data/sync-activity';
import { ConnectSiteForm } from '@/features/remote-site-picker';
import { SettingsHelpLink } from '@/features/settings/settings-help-link';
import {
	SettingsGroup,
	SettingsLoadState,
	SettingsRow,
} from '@/features/settings/settings-view/rows';
import {
	DisconnectSiteDialog,
	ExistingSiteStep,
	HostedSiteMenuItems,
	isNewDestination,
	LiveSiteAction,
	ProviderLogo,
	useSiteConnections,
} from '@/features/site-delivery';
import { useSettingsDialog, useSettingsSubpage } from './context';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

type Connection = ReturnType< typeof useSiteConnections >[ 'connections' ][ number ];

function useTransferTimes( { provider, remote }: Connection ) {
	const locale = useUserLocale();
	const format = ( timestamp: string ) =>
		new Date( timestamp ).toLocaleString( locale, { dateStyle: 'medium', timeStyle: 'short' } );
	const { lastPushTimestamp, lastPullTimestamp } = remote;
	const times: string[] = [
		lastPushTimestamp
			? /* translators: %s: date and time */
			  sprintf( __( 'Published %s' ), format( lastPushTimestamp ) )
			: __( 'Not published yet' ),
	];
	if ( getProviderSites( provider ).pull ) {
		times.push(
			lastPullTimestamp
				? /* translators: %s: date and time */
				  sprintf( __( 'Pulled %s' ), format( lastPullTimestamp ) )
				: __( 'Not pulled yet' )
		);
	}
	return times;
}

function ConnectionRow( {
	site,
	connection,
	onEdit,
}: {
	site: SiteDetails;
	connection: Connection;
	onEdit: () => void;
} ) {
	const { provider, remote, label } = connection;
	const descriptor = getProviderSites( provider );
	const times = useTransferTimes( connection );
	const offline = useOffline();
	const siteBusy = useIsSiteBusy( site );
	const activity = useSiteSyncActivity( site.id );
	const test = useTestRemoteSite();
	const [ dialog, setDialog ] = useState< 'publish' | 'pull' | 'disconnect' >();
	const publishButton = useRef< HTMLButtonElement >( null );
	const pullButton = useRef< HTMLButtonElement >( null );
	const menuButton = useRef< HTMLButtonElement >( null );
	const close = () => setDialog( undefined );

	const transfer = activity?.kind === 'pending' ? activity : undefined;
	const transferring =
		transfer?.provider === provider && transfer.remoteSiteId === remote.id
			? transfer.direction
			: undefined;
	const busy = siteBusy || !! transfer;
	const disabled = busy || offline;
	const hostname = getRemoteSiteHostname( remote.url );
	const address = [
		hostname,
		...descriptor.describe( remote ).details.map( ( detail ) => detail.value ),
	]
		.filter( ( value ) => value && value !== label )
		.join( ' · ' );

	return (
		<>
			<SettingsRow
				title={ label }
				icon={ <ProviderLogo provider={ provider } site={ remote } /> }
				description={
					<>
						{ address && <span className={ styles.connectionLine }>{ address }</span> }
						{ times.map( ( time ) => (
							<span key={ time } className={ styles.connectionLine }>
								{ time }
							</span>
						) ) }
					</>
				}
				additionalContent={
					test.isIdle ? undefined : test.error ? (
						<p role="alert" className={ styles.error }>
							{ test.error.message }
						</p>
					) : (
						<p role="status">
							{ test.isPending ? __( 'Testing the connection…' ) : __( 'The connection works.' ) }
						</p>
					)
				}
			>
				{ ( control ) => (
					<div className={ styles.rowActions }>
						{ descriptor.pull && ! isNewDestination( remote ) && (
							<Button
								{ ...control }
								ref={ pullButton }
								disabled={ disabled }
								loading={ transferring === 'pull' }
								onClick={ () => setDialog( 'pull' ) }
							>
								{ __( 'Pull…' ) }
							</Button>
						) }
						<Button
							{ ...control }
							ref={ publishButton }
							disabled={ disabled }
							loading={ transferring === 'push' }
							onClick={ () => setDialog( 'publish' ) }
						>
							{ __( 'Publish…' ) }
						</Button>
						<Menu.Root>
							<Menu.Trigger
								render={
									<IconButton
										{ ...control }
										ref={ menuButton }
										variant="outline"
										icon={ <EllipsisVerticalIcon /> }
										label={ sprintf(
											/* translators: %s: a connected site's address */
											__( '%s actions' ),
											hostname || label
										) }
									/>
								}
							/>
							<Menu.Popup align="end">
								{ descriptor.connect && (
									<Menu.Item disabled={ disabled } onClick={ onEdit }>
										{ __( 'Edit connection' ) }
									</Menu.Item>
								) }
								<Menu.Item
									disabled={ offline || test.isPending }
									onClick={ () =>
										test.mutate( { provider, siteId: site.id, remoteSiteId: remote.id } )
									}
								>
									{ __( 'Test connection' ) }
								</Menu.Item>
								<Menu.Separator />
								<HostedSiteMenuItems provider={ provider } site={ remote } url={ remote.url } />
								<Menu.Separator />
								<Menu.Item
									destructive
									disabled={ busy }
									onClick={ () => setDialog( 'disconnect' ) }
								>
									{ __( 'Disconnect site…' ) }
								</Menu.Item>
							</Menu.Popup>
						</Menu.Root>
					</div>
				) }
			</SettingsRow>
			{ ( dialog === 'publish' || dialog === 'pull' ) && (
				<LiveSiteAction
					site={ site }
					provider={ provider }
					remote={ remote }
					direction={ dialog === 'publish' ? 'push' : 'pull' }
					confirmation={ dialog === 'publish' ? 'changes' : undefined }
					forceEntireSite={ isNewDestination( remote ) }
					disabled={ disabled }
					onBack={ close }
					returnFocus={ dialog === 'publish' ? publishButton : pullButton }
				/>
			) }
			{ dialog === 'disconnect' && (
				<DisconnectSiteDialog
					siteId={ site.id }
					provider={ provider }
					remote={ remote }
					hostname={ hostname }
					returnFocus={ menuButton }
					onClose={ close }
					onDisconnected={ close }
				/>
			) }
		</>
	);
}

function EditConnection( {
	site,
	connection: { provider, remote },
	onClose,
}: {
	site: SiteDetails;
	connection: Connection;
	onClose: () => void;
} ) {
	const edit = useEditRemoteSite();
	useSettingsSubpage( __( 'Edit connection' ), onClose );
	return (
		<ConnectSiteForm
			provider={ provider }
			siteId={ site.id }
			site={ remote }
			disabled={ false }
			onCancel={ onClose }
			onSite={ async ( edited ) => {
				await edit.mutateAsync( {
					provider,
					siteId: site.id,
					remoteSiteId: remote.id,
					site: edited,
				} );
				onClose();
			} }
		/>
	);
}

function AddConnection( {
	site,
	onManageProviders,
	onClose,
}: {
	site: SiteDetails;
	onManageProviders: () => void;
	onClose: () => void;
} ) {
	const providers = useSitesProviders( 'publish' );
	const { connected } = useConnectedHostingProviders( providers );
	const [ form, setForm ] = useState< SitesProviderId >();
	useSettingsSubpage(
		form
			? sprintf(
					/* translators: %s: how to connect a site, such as "SSH". */
					__( 'Add %s connection' ),
					getProvider( form ).label
			  )
			: __( 'Add connection' ),
		form ? () => setForm( undefined ) : onClose
	);
	return (
		<ExistingSiteStep
			providers={ form ? [ form ] : connected }
			availableProviders={ form ? [] : providers }
			siteId={ site.id }
			disabled={ false }
			onConnectProvider={ onManageProviders }
			onShowConnectForm={ form ? undefined : setForm }
			onConnected={ onClose }
		/>
	);
}

/** The live sites a local site is connected to, and what can be done with each. */
export function SiteConnections( {
	site,
	onManageProviders,
}: {
	site: SiteDetails;
	onManageProviders: () => void;
} ) {
	const { connections, isPending, unavailableProviders, retry, signedOutProviders } =
		useSiteConnections( site.id );
	const offline = useOffline();
	const { actions } = useSettingsDialog();
	const [ adding, setAdding ] = useState( false );
	const [ editing, setEditing ] = useState< Connection >();

	if ( editing ) {
		return (
			<EditConnection
				site={ site }
				connection={ editing }
				onClose={ () => setEditing( undefined ) }
			/>
		);
	}
	if ( adding ) {
		return (
			<AddConnection
				site={ site }
				onManageProviders={ onManageProviders }
				onClose={ () => setAdding( false ) }
			/>
		);
	}
	return (
		<>
			{ actions &&
				createPortal(
					<Button disabled={ offline } onClick={ () => setAdding( true ) }>
						<PlusIcon data-icon="inline-start" aria-hidden="true" />
						{ __( 'Add connection' ) }
					</Button>,
					actions
				) }
			<SettingsGroup
				settingId="site-connection-list"
				title={ __( 'Connected sites' ) }
				description={
					<>
						{ __( 'The live sites this site publishes to and pulls from.' ) }{ ' ' }
						<SettingsHelpLink url="https://wordpress.studio/docs/sync/" />
					</>
				}
			>
				{ isPending && <SettingsLoadState loadFailed={ false } onRetry={ retry } /> }
				{ connections.map( ( connection ) => (
					<ConnectionRow
						key={ connection.key }
						site={ site }
						connection={ connection }
						onEdit={ () => setEditing( connection ) }
					/>
				) ) }
				{ unavailableProviders.map( ( provider ) => (
					<SettingsRow
						key={ provider }
						title={ getProvider( provider ).label }
						error={ sprintf(
							/* translators: %s: hosting provider name. */
							__( 'Couldn’t load your %s sites.' ),
							getProvider( provider ).label
						) }
					>
						<Button onClick={ retry }>{ __( 'Try again' ) }</Button>
					</SettingsRow>
				) ) }
				{ signedOutProviders.map( ( provider ) => (
					<SettingsRow
						key={ provider }
						title={ getProvider( provider ).label }
						description={ __( 'Log in to see the sites connected with this account.' ) }
					>
						<Button onClick={ onManageProviders }>{ __( 'Log in' ) }</Button>
					</SettingsRow>
				) ) }
				{ ! isPending &&
					! connections.length &&
					! unavailableProviders.length &&
					! signedOutProviders.length && (
						<SettingsRow
							title={ __( 'No connected sites yet' ) }
							description={ __(
								'Add a connection to publish to a site you already have, or pull from it.'
							) }
						/>
					) }
			</SettingsGroup>
		</>
	);
}

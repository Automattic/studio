import {
	compareProviders,
	ConnectProviderItems,
	getAvailableAiProviderOptions,
	getConnectableAiProviders,
	getProviderConnectMethods,
} from '@/features/model-presentation';
import { SettingsHelpLink } from '../settings-help-link';
import { getLocalizedLink } from '@studio/common/lib/docs-links';
import { Button, IconButton, Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import {
	ChevronDownIcon,
	EllipsisVerticalIcon,
	ExternalLinkIcon,
	PlusIcon,
} from '@studio/ds/icons';
import { getProvider, getProviderAccountLabel, getProviderSites } from '@studio/providers';
import { __, _x } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useSetAiProvider,
	useSetImageProvider,
} from '@/data/queries/use-ai-settings';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useConnectedHostingProviders, useSitesProviders } from '@/data/queries/use-remote-sites';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { ProviderBetaBadge } from '@/features/account';
import { GetDomainDialog } from '@/features/domains';
import { AiProviders } from './ai-panel';
import { ProviderGroups } from './provider-groups';
import { ProviderLogo } from './provider-logo';
import { SettingsGroup, SettingsRow, SettingsSelect } from './rows';
import { SpacefastProviderRow, type SpacefastConnectControl } from './spacefast-provider-row';
import styles from './style.module.css';
import type { AiProviderId, ProviderId, SitesProviderId } from '@studio/providers';

const AUTOMATIC = 'automatic';

function DefaultProviderRow< Id extends ProviderId >( {
	title,

	settingId,
	connected,
	value,
	loading,
	disabled,
	error,
	automatic,
	selectOnlyProvider = true,
	onChange,
}: {
	title: string;

	settingId: string;
	connected: Id[];
	value: Id | null;
	loading: boolean;
	disabled: boolean;
	error?: string;
	// Offers to pick automatically, as a null value.
	automatic?: boolean;
	selectOnlyProvider?: boolean;
	onChange: ( value: Id | null ) => void;
} ) {
	const { data: aiSettings } = useAiSettings();
	const connectionMethod = ( id: Id ) => {
		const account = aiSettings?.accounts[ id ];
		return account?.connected ? account.method : undefined;
	};
	const shown =
		selectOnlyProvider && connected.length === 1 && ! automatic ? connected[ 0 ] : value;
	const hasProviders = connected.length > 0;
	const placeholder = hasProviders
		? __( 'Choose a provider' )
		: loading
		? __( 'Loading…' )
		: __( 'No providers' );

	return (
		<SettingsRow title={ title } settingId={ settingId } error={ error }>
			<SettingsSelect< Id | typeof AUTOMATIC >
				label={ title }
				value={ shown ?? ( automatic && hasProviders ? AUTOMATIC : null ) }
				placeholder={ placeholder }
				disabled={ disabled || ! hasProviders }
				options={ [
					...( automatic
						? [
								{
									value: AUTOMATIC,
									label: _x(
										'Auto',
										'Default image provider option, short for automatic: try the current chat provider first'
									),
								} as const,
						  ]
						: [] ),
					...connected
						.slice()
						.sort( compareProviders )
						.map( ( id ) => ( {
							value: id,
							label: getProviderAccountLabel( id, aiSettings?.accounts[ id ] ),
							icon: (
								<span className={ styles.providerSelectIcon } aria-hidden="true">
									<ProviderLogo provider={ id } method={ connectionMethod( id ) } />
								</span>
							),
						} ) ),
				] }
				onChange={ ( next ) => onChange( next === AUTOMATIC ? null : next ) }
			/>
		</SettingsRow>
	);
}

function AiDefaults( {
	providers,
	onConnect,
}: {
	providers: AiProviderId[];
	onConnect: ( id: AiProviderId, method?: string ) => void;
} ) {
	const settings = useAiSettings();
	const setAiProvider = useSetAiProvider();
	const setImageProvider = useSetImageProvider();
	const sorted = providers.slice().sort( compareProviders );
	const connected = sorted.filter( ( id ) => settings.data?.accounts[ id ].connected );
	const { loopbackSignIn } = useConnector().capabilities;
	const available = getAvailableAiProviderOptions( sorted, loopbackSignIn, settings.data );
	const current =
		connected.length === 1
			? connected[ 0 ]
			: connected.find( ( id ) => id === settings.data?.provider );
	const label = ( id: AiProviderId ) => {
		const account = settings.data?.accounts[ id ];
		return (
			<>
				<span className={ styles.providerSelectIcon } data-icon="inline-start">
					<ProviderLogo
						provider={ id }
						method={ account?.connected ? account.method : undefined }
					/>
				</span>
				{ getProviderAccountLabel( id, account ) }
			</>
		);
	};
	const availableItems = <ConnectProviderItems options={ available } onConnect={ onConnect } />;
	return (
		<SettingsGroup
			title={ __( 'Defaults' ) }
			description={ __( 'Choose what powers AI features.' ) }
		>
			<SettingsRow
				title={ __( 'Chat provider' ) }
				settingId="default-provider"
				error={ setAiProvider.error?.message }
			>
				<Menu.Root>
					<Menu.Trigger
						render={
							<Button
								variant="outline"
								aria-label={ __( 'Chat provider' ) }
								disabled={ ! settings.data || setAiProvider.isPending }
							/>
						}
					>
						{ ! connected.length && <PlusIcon data-icon="inline-start" aria-hidden="true" /> }
						{ current
							? label( current )
							: connected.length
							? __( 'Choose a provider' )
							: __( 'Connect provider' ) }
						<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
					</Menu.Trigger>
					<Menu.Popup align="end">
						{ connected.length > 0 ? (
							<>
								<Menu.RadioGroup value={ current ?? '' }>
									{ connected.map( ( id ) => (
										<Menu.RadioItem
											key={ id }
											value={ id }
											onClick={ () => setAiProvider.mutate( id ) }
										>
											{ label( id ) }
										</Menu.RadioItem>
									) ) }
								</Menu.RadioGroup>
								{ available.length > 0 && (
									<>
										<Menu.Separator />
										<Menu.SubmenuRoot>
											<Menu.SubmenuTrigger>
												<PlusIcon data-icon="inline-start" aria-hidden="true" />
												{ __( 'Connect provider' ) }
											</Menu.SubmenuTrigger>
											<Menu.SubmenuPopup>{ availableItems }</Menu.SubmenuPopup>
										</Menu.SubmenuRoot>
									</>
								) }
							</>
						) : (
							availableItems
						) }
					</Menu.Popup>
				</Menu.Root>
			</SettingsRow>
			<DefaultProviderRow
				title={ __( 'Image generation provider' ) }
				settingId="default-image-provider"
				connected={ settings.data?.imageProviders ?? [] }
				value={ settings.data?.imageProvider ?? null }
				loading={ settings.isPending }
				disabled={ setImageProvider.isPending }
				error={ setImageProvider.error?.message }
				automatic
				onChange={ ( provider ) => setImageProvider.mutate( provider ) }
			/>
		</SettingsGroup>
	);
}

function WordPressComHostingMenu() {
	const connector = useConnector();
	const [ findingDomain, setFindingDomain ] = useState( false );
	const trigger = useRef< HTMLButtonElement >( null );
	const links = [
		{ label: __( 'Manage sites' ), url: 'https://my.wordpress.com/sites' },
		...( connector.capabilities.domains
			? []
			: [ { label: __( 'Find a domain' ), url: 'https://wordpress.com/domains/' } ] ),
	];
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<IconButton
							ref={ trigger }
							variant="outline"
							icon={ <EllipsisVerticalIcon /> }
							label={ __( 'WordPress.com hosting actions' ) }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="end">
					{ links.map( ( { label, url } ) => (
						<Menu.Item key={ url } onClick={ () => void connector.openExternalUrl( url ) }>
							{ label }
							<Menu.Shortcut>
								<ExternalLinkIcon data-icon="inline-end" />
							</Menu.Shortcut>
						</Menu.Item>
					) ) }
					{ connector.capabilities.domains && (
						<Menu.Item onClick={ () => setFindingDomain( true ) }>
							{ __( 'Find a domain…' ) }
						</Menu.Item>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ findingDomain && (
				<GetDomainDialog returnFocus={ trigger } onClose={ () => setFindingDomain( false ) } />
			) }
		</>
	);
}

function HostingProviders( {
	providers,
	spacefast,
}: {
	providers: SitesProviderId[];
	spacefast: SpacefastConnectControl;
} ) {
	const auth = useAuthUser();
	const login = useLogin( { source: 'settings' } );
	const offline = useOffline();
	const connector = useConnector();
	const locale = useUserLocale();

	const hosting = useConnectedHostingProviders( providers );
	const preferences = useUserPreferences();
	const save = useSaveUserPreferences();
	const saved = preferences.data?.defaultHostingProvider;
	const defaultProvider =
		saved && hosting.connected.includes( saved )
			? saved
			: hosting.connected.find( ( id ) => getProviderSites( id ).newSite ) ?? null;
	return (
		<>
			<SettingsGroup title={ __( 'Defaults' ) }>
				<DefaultProviderRow
					title={ __( 'Default hosting provider' ) }
					settingId="default-hosting-provider"
					connected={ hosting.connected }
					selectOnlyProvider={ false }
					value={ defaultProvider }
					loading={ hosting.isPending }
					disabled={ ! preferences.data || save.isPending }
					error={ ( save.error ?? preferences.error )?.message }
					onChange={ ( defaultHostingProvider ) =>
						defaultHostingProvider && save.mutate( { defaultHostingProvider } )
					}
				/>
			</SettingsGroup>
			<ProviderGroups
				firstConnected={ defaultProvider }
				providers={ providers }
				availableDescription={
					<>
						{ __( 'Choose where to publish or share previews.' ) }{ ' ' }
						<SettingsHelpLink docsLinksKey="docsHostingProviders" />
					</>
				}
			>
				{ ( id ) =>
					id === 'wpcom' ? (
						<SettingsRow
							key={ id }
							title={ getProvider( id ).label }
							settingId="wpcom-hosting"
							icon={ <ProviderLogo provider={ id } /> }
							description={ __( 'Publish to WordPress.com or Pressable.' ) }
							error={ login.error?.message }
						>
							{ auth.data ? (
								<WordPressComHostingMenu />
							) : (
								<Button
									className={ styles.externalConnect }
									aria-label={ __( 'Connect to WordPress.com' ) }
									disabled={ auth.isPending || login.isPending || offline }
									onClick={ () => login.mutate() }
								>
									{ __( 'Connect' ) }
									<ExternalLinkIcon data-icon="inline-end" />
								</Button>
							) }
						</SettingsRow>
					) : id === 'spacefast' ? (
						<SpacefastProviderRow key={ id } { ...spacefast } />
					) : (
						<SettingsRow
							key={ id }
							title={ getProvider( id ).label }
							settingId={ `${ id }-provider` }
							icon={ <ProviderLogo provider={ id } /> }
							description={ getProvider( id ).description?.() }
							badge={ <ProviderBetaBadge provider={ id } className={ styles.providerBetaBadge } /> }
						>
							{ id === 'ssh' && (
								<Button
									aria-label={ __( 'Learn more about SSH' ) }
									onClick={ () =>
										void connector.openExternalUrl( getLocalizedLink( locale, 'docsSyncSsh' ) )
									}
								>
									{ __( 'Learn more' ) }
									<ExternalLinkIcon data-icon="inline-end" />
								</Button>
							) }
						</SettingsRow>
					)
				}
			</ProviderGroups>
		</>
	);
}

export function ProvidersPanel( {
	onManageCredits,
	onResumeTour,
	spacefast,
	section,
}: {
	onManageCredits: () => void;
	onResumeTour: () => void;
	section: 'providers' | 'hosting';
	spacefast: SpacefastConnectControl;
} ) {
	const { loopbackSignIn } = useConnector().capabilities;
	const aiProviders = getConnectableAiProviders( loopbackSignIn );
	// A provider without an account has nothing to connect here, and is always ready.
	const hostingProviders = useSitesProviders( 'publish' ).filter(
		( id ) =>
			id === 'wpcom' ||
			! getProvider( id ).account ||
			getProviderConnectMethods( id, loopbackSignIn ).length > 0
	);

	const ai = section === 'providers';
	return (
		<div
			className={ styles.preferencesPanel }
			data-settings-target={ ai ? 'ai-providers' : 'hosting-providers' }
		>
			{ ai ? (
				<>
					<AiProviders
						Defaults={ AiDefaults }
						providers={ aiProviders }
						onManageCredits={ onManageCredits }
						onResumeTour={ onResumeTour }
					/>
				</>
			) : (
				<HostingProviders providers={ hostingProviders } spacefast={ spacefast } />
			) }
		</div>
	);
}

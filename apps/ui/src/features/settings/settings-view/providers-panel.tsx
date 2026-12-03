import { Button } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { getProvider, getProviderSites } from '@studio/providers';
import { __, _x } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useSetAiProvider,
	useSetImageProvider,
} from '@/data/queries/use-ai-settings';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useConnectedHostingProviders, useSitesProviders } from '@/data/queries/use-remote-sites';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { SETTINGS_AI_PROVIDER_IDS } from '@/data/settings-sections';
import { ProviderBetaBadge } from '@/features/account';
import { LearnMoreLink } from '@/features/onboarding';
import { AiProviders, getProviderConnectMethods, ProviderRow } from './ai-panel';
import { ProviderLogo } from './provider-logo';
import { connectedBadge, SettingsGroup, SettingsRow, SettingsSelect } from './rows';
import { SpacefastProviderRow, type SpacefastConnectControl } from './spacefast-provider-row';
import styles from './style.module.css';
import type { AiProviderId, ProviderId, SitesProviderId } from '@studio/providers';

const AUTOMATIC = 'automatic';

function DefaultProviderRow< Id extends ProviderId >( {
	title,
	description,
	settingId,
	connected,
	value,
	loading,
	disabled,
	error,
	automatic,
	implied,
	onChange,
}: {
	title: string;
	description: string;
	settingId: string;
	connected: Id[];
	value: Id | null;
	loading: boolean;
	disabled: boolean;
	error?: string;
	// Offers to pick automatically, as a null value.
	automatic?: boolean;
	// What's used while none is chosen, when not the only connected provider.
	implied?: Id | null;
	onChange: ( value: Id | null ) => void;
} ) {
	const onlyProvider = connected.length === 1 && ! automatic ? connected[ 0 ] : undefined;
	const shown =
		implied === undefined
			? onlyProvider ?? value
			: ( value && connected.includes( value ) ? value : null ) ?? implied;
	const hasProviders = connected.length > 0;
	const placeholder = hasProviders
		? __( 'Choose a provider' )
		: loading
		? __( 'Loading…' )
		: __( 'No providers' );

	return (
		<SettingsRow
			title={ title }
			description={ description }
			settingId={ settingId }
			error={ error }
		>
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
										'Default image provider option, short for automatic: use the AI provider when it can generate images, otherwise WordPress.com'
									),
								} as const,
						  ]
						: [] ),
					...connected.map( ( id ) => ( {
						value: id,
						label: getProvider( id ).label,
						icon: (
							<span className={ styles.providerSelectIcon } aria-hidden="true">
								<ProviderLogo provider={ id } />
							</span>
						),
					} ) ),
				] }
				onChange={ ( next ) => onChange( next === AUTOMATIC ? null : next ) }
			/>
		</SettingsRow>
	);
}

function ProviderDefaults( {
	aiProviders,
	hostingProviders,
}: {
	aiProviders: AiProviderId[];
	hostingProviders: SitesProviderId[];
} ) {
	const settings = useAiSettings();
	const hosting = useConnectedHostingProviders( hostingProviders );
	const setAiProvider = useSetAiProvider();
	const setImageProvider = useSetImageProvider();
	const preferences = useUserPreferences();
	const save = useSaveUserPreferences();

	return (
		<SettingsGroup>
			<DefaultProviderRow
				title={ __( 'Default AI provider' ) }
				description={ __( 'For working on sites.' ) }
				settingId="default-provider"
				connected={ aiProviders.filter( ( id ) => settings.data?.accounts[ id ].connected ) }
				value={ settings.data?.provider ?? null }
				loading={ settings.isPending }
				disabled={ setAiProvider.isPending }
				error={ setAiProvider.error?.message }
				onChange={ ( provider ) => provider && setAiProvider.mutate( provider ) }
			/>
			<DefaultProviderRow
				title={ __( 'Default image provider' ) }
				description={ __( 'For generating images. Auto uses the AI provider when it can.' ) }
				settingId="default-image-provider"
				connected={ settings.data?.imageProviders ?? [] }
				value={ settings.data?.imageProvider ?? null }
				loading={ settings.isPending }
				disabled={ setImageProvider.isPending }
				error={ setImageProvider.error?.message }
				automatic
				onChange={ ( provider ) => setImageProvider.mutate( provider ) }
			/>
			<DefaultProviderRow
				title={ __( 'Default hosting provider' ) }
				description={ __( 'For publishing sites.' ) }
				settingId="default-hosting-provider"
				connected={ hosting.connected }
				// As Publish: a provider that only connects sites the user has isn't the default.
				implied={ hosting.connected.find( ( id ) => getProviderSites( id ).newSite ) ?? null }
				value={ preferences.data?.defaultHostingProvider ?? null }
				loading={ hosting.isPending }
				disabled={ ! preferences.data || save.isPending }
				error={ ( save.error ?? preferences.error )?.message }
				onChange={ ( defaultHostingProvider ) =>
					defaultHostingProvider && save.mutate( { defaultHostingProvider } )
				}
			/>
		</SettingsGroup>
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
	const { loopbackSignIn } = useConnector().capabilities;

	return (
		<SettingsGroup
			title={ __( 'Hosting providers' ) }
			settingId="hosting-providers"
			description={
				<>
					{ __( 'Publish your site when it’s ready, or share a preview through WordPress.com.' ) }{ ' ' }
					<LearnMoreLink docsLinksKey="docsHostingProviders" />
				</>
			}
		>
			{ providers.map( ( id ) =>
				id === 'wpcom' ? (
					<SettingsRow
						key={ id }
						title={ getProvider( id ).label }
						settingId="wpcom-hosting"
						icon={ <ProviderLogo provider={ id } /> }
						description={ __(
							'Publish new sites or update existing ones on WordPress.com or Pressable.'
						) }
						badge={ auth.data ? connectedBadge() : null }
						error={ login.error?.message }
					>
						{ ! auth.data ? (
							<Button
								className={ styles.externalConnect }
								aria-label={ __( 'Connect to WordPress.com' ) }
								disabled={ auth.isPending || login.isPending || offline }
								onClick={ () => login.mutate() }
							>
								{ __( 'Connect' ) }
								<ExternalLinkIcon data-icon="inline-end" />
							</Button>
						) : null }
					</SettingsRow>
				) : id === 'spacefast' ? (
					<SpacefastProviderRow key={ id } { ...spacefast } />
				) : ! getProvider( id ).account ? (
					<SettingsRow
						key={ id }
						title={ getProvider( id ).label }
						settingId={ `${ id }-provider` }
						icon={ <ProviderLogo provider={ id } /> }
						description={ getProviderSites( id ).intro.description() }
						badge={ <ProviderBetaBadge provider={ id } /> }
					/>
				) : (
					<ProviderRow
						key={ id }
						provider={ id }
						methods={ getProviderConnectMethods( id, loopbackSignIn ) }
					/>
				)
			) }
		</SettingsGroup>
	);
}

export function ProvidersPanel( {
	onManageCredits,
	onResumeTour,
	spacefast,
}: {
	onManageCredits: () => void;
	onResumeTour: () => void;
	spacefast: SpacefastConnectControl;
} ) {
	const { loopbackSignIn } = useConnector().capabilities;
	const aiProviders = SETTINGS_AI_PROVIDER_IDS.filter(
		( id ) => id === 'wpcom' || getProviderConnectMethods( id, loopbackSignIn ).length > 0
	);
	// A provider without an account has nothing to connect here, and is always ready.
	const hostingProviders = useSitesProviders( 'publish' ).filter(
		( id ) =>
			id === 'wpcom' ||
			! getProvider( id ).account ||
			getProviderConnectMethods( id, loopbackSignIn ).length > 0
	);

	return (
		<div className={ styles.preferencesPanel }>
			<ProviderDefaults aiProviders={ aiProviders } hostingProviders={ hostingProviders } />
			<AiProviders
				providers={ aiProviders }
				onManageCredits={ onManageCredits }
				onResumeTour={ onResumeTour }
			/>
			<HostingProviders providers={ hostingProviders } spacefast={ spacefast } />
		</div>
	);
}

import { getAiProviderOptions, getProviderConnectMethods } from '@/features/model-presentation';
import { SettingsHelpLink } from '../settings-help-link';
import { Button, FeaturePopover } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { getProviderAccountLabel, type AiProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { Fragment, useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { getProviderIntent } from '@/data/account-analytics';
import { AVAILABLE_MODEL_PROVIDERS } from '@/data/settings-sections';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useConnectProvider,
	useSetAiProvider,
} from '@/data/queries/use-ai-settings';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useTourProgress } from '@/data/queries/use-tour-progress';
import { useTourTracking } from '@/data/tour-analytics';
import { ProviderLogo } from '@/features/account';
import { ModelProviderConnectionRow } from './model-provider-connection-row';
import { ModelProviderStatus } from './model-provider-status';
import { ProviderGroups } from './provider-groups';
import { PinnedModels, FixedProviderModels, ProviderModels } from './provider-models';
import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';

export function AiProviders( {
	Defaults,
	providers,
	onManageCredits,
	onResumeTour,
}: {
	providers: AiProviderId[];
	Defaults: ComponentType< {
		providers: AiProviderId[];
		onConnect: ( id: AiProviderId, method?: string ) => void;
	} >;
	onManageCredits: () => void;
	onResumeTour: () => void;
} ) {
	const launchers = useRef( new Map< string, ( onSuccess?: () => void ) => void >() );
	const settings = useAiSettings();
	const openAiConnection = useConnectProvider( 'openai' );
	const { cancel: cancelOpenAiSignIn } = openAiConnection;
	useEffect( () => cancelOpenAiSignIn, [ cancelOpenAiSignIn ] );
	const { data: user, isLoading: userLoading } = useAuthUser();
	const connector = useConnector();
	const origin = getProviderIntent( connector );
	const { loopbackSignIn } = connector.capabilities;
	const { promptRef, ...login } = useLogin( {
		source: 'settings',
		analytics: {
			placement: 'settings_ai',
			intent: origin?.intent ?? 'build',
			journey_id: origin?.journey_id,
		},
		scope: origin?.scope,
		trackExposure: ! user && ! userLoading,
	} );
	const setProvider = useSetAiProvider();
	const isOffline = useOffline();
	const [ wpcomRequested, setWpcomRequested ] = useState< 'settings' | 'tour' >();

	const { data: progress } = useTourProgress();
	const [ connectButton, setConnectButton ] = useState< HTMLButtonElement | null >( null );
	const [ dismissedJourney, setDismissedJourney ] = useState< string >();
	const connectRef = useCallback(
		( button: HTMLButtonElement | null ) => {
			promptRef( button );
			setConnectButton( button );
		},
		[ promptRef ]
	);
	const isTourConnection =
		progress?.step === 'composer' && ! progress.pause && origin?.intent === 'build';
	const tourOpen =
		!! connectButton &&
		! user &&
		! userLoading &&
		! isOffline &&
		isTourConnection &&
		dismissedJourney !== origin?.journey_id;
	const trackTour = useTourTracking( 'wpcom-connect', tourOpen );
	const dismissTour = () => setDismissedJourney( origin?.journey_id );

	// Connecting WordPress.com finishes once the sign-in lands.
	const { mutate: selectProvider } = setProvider;
	useEffect( () => {
		if ( wpcomRequested && user ) {
			setWpcomRequested( undefined );
			selectProvider( 'wpcom', {
				onSuccess: () => {
					if ( wpcomRequested === 'tour' ) {
						trackTour( 'authenticated', 'resumed' );
						onResumeTour();
					}
				},
			} );
		}
	}, [ wpcomRequested, user, selectProvider, onResumeTour, trackTour ] );

	return (
		<>
			{ settings.isError && (
				<SettingsGroup title={ __( 'Models' ) }>
					<SettingsRow title={ __( "Couldn't load providers." ) }>
						<Button onClick={ () => void settings.refetch() }>{ __( 'Retry' ) }</Button>
					</SettingsRow>
				</SettingsGroup>
			) }
			<Defaults
				providers={ providers }
				onConnect={ ( id, method ) => {
					if ( id === 'wpcom' ) {
						connectButton?.click();
						return;
					}
					launchers.current.get( method ? id + ':' + method : id )?.( () => {
						selectProvider( id );
						if ( isTourConnection ) onResumeTour();
					} );
				} }
			/>
			<PinnedModels />
			<ProviderGroups
				firstConnected={ settings.data?.provider }
				providers={ providers }
				optionsFor={ ( id ) => {
					const options = getAiProviderOptions( [ id ], loopbackSignIn );
					const account = settings.data?.accounts[ id ];
					if (
						( id === 'openai' || id === 'xai' ) &&
						account?.connected &&
						account.method &&
						! options.some( ( option ) => option.method === account.method )
					) {
						options.push( {
							id,
							method: account.method,
							label: getProviderAccountLabel( id, account ),
						} );
					}
					return options;
				} }
				connectedDescription={ __(
					'Manage your provider connections and choose which models to pin.'
				) }
				availableTitle={ __( 'Available model providers' ) }
				availableSettingId={ AVAILABLE_MODEL_PROVIDERS }
				availableDescription={
					<>
						{ __( 'Connect a provider to use its models in chat.' ) }{ ' ' }
						<SettingsHelpLink docsLinksKey="docsAiProviders" />
					</>
				}
			>
				{ ( id, method ) =>
					id === 'wpcom' ? (
						<Fragment key={ id }>
							{ ' ' }
							<SettingsRow
								key={ id }
								title={ __( 'WordPress.com' ) }
								settingId="wpcom-provider"
								icon={ <ProviderLogo provider="wpcom" /> }
								description={
									user ? (
										<ModelProviderStatus detail={ user.email } />
									) : (
										<>
											{ __( 'Sign in for free starter AI credits.' ) }{ ' ' }
											<SettingsHelpLink docsLinksKey="docsWordPressComProvider" />
										</>
									)
								}
								error={ login.error?.message }
							>
								<Button
									className={ styles.externalConnect }
									disabled={ userLoading || ( ! user && isOffline ) }
									ref={ connectRef }
									aria-label={ user ? undefined : __( 'Connect to WordPress.com' ) }
									onClick={ () => {
										if ( user ) {
											onManageCredits();
											return;
										}
										if ( isTourConnection ) trackTour( 'connect' );
										dismissTour();
										setWpcomRequested( isTourConnection ? 'tour' : 'settings' );
										login.mutate( undefined, {
											onError: () => {
												if ( isTourConnection ) trackTour( 'authentication_failed' );
												setWpcomRequested( undefined );
											},
										} );
									} }
								>
									{ user ? __( 'View usage' ) : __( 'Connect' ) }
									{ ! user ? <ExternalLinkIcon data-icon="inline-end" /> : null }
								</Button>
								{ tourOpen && connectButton ? (
									<FeaturePopover.Root
										open
										modal={ false }
										onOpenChange={ ( open, details ) => {
											if ( ! open && details.reason === 'escape-key' ) {
												details.event.stopPropagation();
												trackTour( 'escape' );
												dismissTour();
											}
										} }
									>
										<FeaturePopover.Popup
											anchor={ connectButton }
											side="right"
											align="start"
											sideOffset={ 8 }
											backdrop={ false }
											initialFocus={ false }
											finalFocus={ false }
											title={ __( 'Connect with WordPress.com' ) }
											description={ __(
												'Sign in or create a free account to start making changes to your site through chat.'
											) }
											footer={
												<FeaturePopover.Navigation
													nextLabel={ __( 'Got it' ) }
													onNext={ () => {
														trackTour( 'dismiss' );
														dismissTour();
														connectButton.focus();
													} }
												/>
											}
										/>
									</FeaturePopover.Root>
								) : null }
							</SettingsRow>
							{ settings.data?.accounts.wpcom.connected &&
								( settings.data.accounts.wpcom.models ? (
									<ProviderModels provider="wpcom" account={ settings.data.accounts.wpcom } />
								) : (
									<FixedProviderModels provider="wpcom" account={ settings.data.accounts.wpcom } />
								) ) }
						</Fragment>
					) : (
						<ModelProviderConnectionRow
							key={ method ? id + ':' + method : id }
							method={ method }
							connection={ id === 'openai' ? openAiConnection : undefined }
							connectRef={ ( launch ) => {
								if ( launch ) launchers.current.set( method ? id + ':' + method : id, launch );
								else launchers.current.delete( method ? id + ':' + method : id );
							} }
							provider={ id }
							methods={ getProviderConnectMethods( id, loopbackSignIn ).filter(
								( item ) => ! method || item.id === method
							) }
							onConnected={ isTourConnection ? onResumeTour : undefined }
						/>
					)
				}
			</ProviderGroups>
		</>
	);
}

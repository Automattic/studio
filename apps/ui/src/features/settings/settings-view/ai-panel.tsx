import {
	getProviderConnectMethods,
	pendingProviderConnection,
} from '@/features/model-presentation';
import { SettingsHelpLink } from '../settings-help-link';
import { Button, FeaturePopover } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { type AiProviderId, type ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { Fragment, useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { getProviderIntent } from '@/data/account-analytics';
import { useConnector } from '@/data/core';
import { useAiSettings, useSetAiProvider } from '@/data/queries/use-ai-settings';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useTourProgress } from '@/data/queries/use-tour-progress';
import { useTourTracking } from '@/data/tour-analytics';
import { ProviderLogo } from '@/features/account';
import { ModelProviderConnectionRow } from './model-provider-connection-row';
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
	Defaults: ComponentType< { providers: AiProviderId[]; onConnect: ( id: AiProviderId ) => void } >;
	onManageCredits: () => void;
	onResumeTour: () => void;
} ) {
	const launchers = useRef( new Map< ProviderId, ( onSuccess: () => void ) => void >() );
	const settings = useAiSettings();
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

	useEffect( () => {
		const id = pendingProviderConnection.getSnapshot();
		if ( ! id || ! settings.data || ( id === 'wpcom' && ( ! connectButton || userLoading ) ) )
			return;
		pendingProviderConnection.clear( id );
		if ( settings.data.accounts[ id ].connected ) return;
		if ( id === 'wpcom' ) connectButton?.click();
		else launchers.current.get( id )?.( () => {} );
	}, [ settings.data, connectButton, userLoading ] );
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
				onConnect={ ( id ) => {
					if ( id === 'wpcom' ) {
						connectButton?.click();
						return;
					}
					launchers.current.get( id )?.( () => {
						selectProvider( id );
						if ( isTourConnection ) onResumeTour();
					} );
				} }
			/>
			<PinnedModels />
			<ProviderGroups
				firstConnected={ settings.data?.provider }
				providers={ providers }
				availableTitle={ __( 'Available model providers' ) }
				availableDescription={
					<>
						{ __( 'Connect a provider to use its models in chat.' ) }{ ' ' }
						<SettingsHelpLink docsLinksKey="docsAiProviders" />
					</>
				}
			>
				{ ( id ) =>
					id === 'wpcom' ? (
						<Fragment key={ id }>
							{ ' ' }
							<SettingsRow
								key={ id }
								title={ __( 'WordPress.com' ) }
								settingId="wpcom-provider"
								icon={ <ProviderLogo provider="wpcom" /> }
								description={
									user
										? __( 'Models for quick edits, everyday work, and complex tasks.' )
										: __( 'Sign in for free starter AI credits.' )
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
							key={ id }
							connectRef={ ( launch ) => {
								if ( launch ) launchers.current.set( id, launch );
								else launchers.current.delete( id );
							} }
							provider={ id }
							methods={ getProviderConnectMethods( id, loopbackSignIn ) }
							onConnected={ isTourConnection ? onResumeTour : undefined }
						/>
					)
				}
			</ProviderGroups>
		</>
	);
}

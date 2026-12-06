import {
	getProviderConnectMethods,
	pendingProviderConnection,
} from '@/features/model-presentation';
import { SettingsHelpLink } from '../settings-help-link';
import { Button, FeaturePopover, IconButton, Input, Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ChevronDownIcon, EllipsisVerticalIcon, ExternalLinkIcon } from '@studio/ds/icons';
import {
	getFormFields,
	getProvider,
	type AiProviderId,
	type ConnectMethod,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import {
	Fragment,
	useCallback,
	useContext,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
	type ComponentType,
	type Ref,
} from 'react';
import { getProviderIntent } from '@/data/account-analytics';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useConnectProvider,
	useDisconnectProvider,
	useSetAiProvider,
} from '@/data/queries/use-ai-settings';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useTourProgress } from '@/data/queries/use-tour-progress';
import { useTourTracking } from '@/data/tour-analytics';
import { ProviderLogo } from '@/features/account';
import { Markdown } from '@/features/chats';
import { ModelProviderConnectionRow } from './model-provider-connection-row';
import { ProviderGroups } from './provider-groups';
import {
	FavoriteModels,
	FixedProviderModels,
	ProviderModels,
	ResetModelsMenuItem,
} from './provider-models';
import { SettingsGroup, SettingsRow } from './rows';
import { ProviderSignInContext } from '../settings-dialog/context';
import styles from './style.module.css';

// A provider's row: the ways its account connects, as a button or a menu, a form for the method
// that asks for one, and where to sign in while a sign-in on its site is pending.
export function ProviderRow( {
	provider,
	methods,
	onConnected,
	connectRef,
}: {
	provider: ProviderId;
	methods: ConnectMethod[];
	onConnected?: () => void;
	connectRef?: Ref< ( onSuccess: () => void ) => void >;
} ) {
	const openSignIn = useContext( ProviderSignInContext );
	const settings = useAiSettings();
	const connect = useConnectProvider( provider );
	const disconnect = useDisconnectProvider( provider );
	const offline = useOffline();
	const descriptor = getProvider( provider );
	const account = settings.data?.accounts[ provider ];
	const connectedMethod = account?.connected ? account.method : undefined;
	const [ formMethod, setFormMethod ] = useState< ConnectMethod >();
	const [ values, setValues ] = useState< Record< string, string > >( {} );
	const fields = formMethod?.kind === 'form' ? getFormFields( formMethod.input() ) : [];
	const instructions = formMethod?.instructions?.();
	const signingIn = connect.isPending && connect.pending !== null;
	// A sign-in waiting on the browser doesn't block connecting another way.
	const pending =
		settings.isLoading || ( connect.isPending && ! signingIn ) || disconnect.isPending;
	const filled = fields.every( ( field ) => ! field.required || values[ field.name ]?.trim() );
	const [ onlyMethod ] = methods;
	const error = ( connect.error ?? disconnect.error )?.message;

	const [ methodsOpen, setMethodsOpen ] = useState( false );
	const formRef = useRef< HTMLFormElement >( null );
	const afterConnect = useRef< () => void >( undefined );
	const closeForm = () => {
		setValues( {} );
		setFormMethod( undefined );
	};
	const pick = ( method: ConnectMethod ) => {
		if ( method.kind === 'form' ) {
			setFormMethod( method );
			return;
		}
		closeForm();
		openSignIn( provider, method.id, afterConnect.current ?? onConnected );
	};
	const save = async () => {
		await connect.mutateAsync( { method: formMethod!.id, input: values } );
		closeForm();
		( afterConnect.current ?? onConnected )?.();
	};

	useImperativeHandle( connectRef, () => ( onSuccess ) => {
		afterConnect.current = onSuccess;
		if ( methods.length > 1 ) setMethodsOpen( true );
		else pick( onlyMethod );
	} );
	useEffect( () => {
		if ( formMethod && afterConnect.current )
			formRef.current?.querySelector< HTMLElement >( 'input, textarea, select' )?.focus();
	}, [ formMethod ] );
	let control;
	if ( account?.connected && descriptor.ai?.catalog && ! formMethod ) {
		control = (
			<Menu.Root>
				<Menu.Trigger
					render={
						<IconButton
							variant="outline"
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf( __( '%s actions' ), descriptor.label ) }
							disabled={ pending }
						/>
					}
				/>
				<Menu.Popup align="end">
					{ methods.map( ( method ) => (
						<Menu.Item key={ method.id } onClick={ () => pick( method ) }>
							{ method.label() }
						</Menu.Item>
					) ) }
					<ResetModelsMenuItem provider={ provider } account={ account } />
					<Menu.Separator />
					<Menu.Item destructive onClick={ () => disconnect.mutate() }>
						{ __( 'Disconnect' ) }
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
		);
	} else if ( methods.length > 1 && ! formMethod ) {
		control = (
			<Menu.Root open={ methodsOpen } onOpenChange={ setMethodsOpen }>
				<Menu.Trigger
					render={
						<Button
							disabled={ pending }
							onClick={ () => {
								afterConnect.current = undefined;
							} }
						/>
					}
				>
					{ account?.connected ? __( 'Manage' ) : __( 'Connect' ) }
					<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
				</Menu.Trigger>
				<Menu.Popup side="bottom" align="end">
					<Menu.RadioGroup value={ connectedMethod ?? '' }>
						{ methods.map( ( method ) => (
							<Menu.RadioItem
								key={ method.id }
								value={ method.id }
								onClick={ () => pick( method ) }
							>
								{ method.label() }
							</Menu.RadioItem>
						) ) }
					</Menu.RadioGroup>
					{ account?.connected ? (
						<Menu.Item onClick={ () => disconnect.mutate() }>{ __( 'Disconnect' ) }</Menu.Item>
					) : null }
				</Menu.Popup>
			</Menu.Root>
		);
	} else if ( onlyMethod.kind === 'form' || formMethod ) {
		control = (
			<Button
				className={ styles.providerFormToggle }
				aria-expanded={ !! formMethod }
				disabled={ pending }
				onClick={ () => {
					afterConnect.current = undefined;
					if ( formMethod ) closeForm();
					else pick( onlyMethod );
				} }
			>
				{ account?.connected ? __( 'Manage' ) : __( 'Connect' ) }
				<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
			</Button>
		);
	} else if ( account?.connected ) {
		control = (
			<Button disabled={ disconnect.isPending } onClick={ () => disconnect.mutate() }>
				{ __( 'Disconnect' ) }
			</Button>
		);
	} else {
		control = (
			<Button
				className={ styles.externalConnect }
				disabled={ settings.isLoading || offline }
				loading={ connect.isPending && ! signingIn }
				onClick={ () => {
					afterConnect.current = undefined;
					pick( onlyMethod );
				} }
			>
				{ /* Signing in again starts over, for when the browser tab was closed. */ }
				{ signingIn ? __( 'Try again' ) : __( 'Connect' ) }
				<ExternalLinkIcon data-icon="inline-end" />
			</Button>
		);
	}

	let description;
	if ( signingIn && ! formMethod && connect.pending?.code ) {
		description = sprintf(
			/* translators: 1: a sign-in code, 2: a service name such as Spacefast */
			__( 'Approve the code %1$s on %2$s to connect.' ),
			connect.pending.code,
			descriptor.label
		);
	} else if ( signingIn && ! formMethod ) {
		description = sprintf(
			/* translators: %s: a service name such as ChatGPT */
			__( 'Finish signing in to %s in your browser.' ),
			descriptor.label
		);
	} else if ( account?.connected ) {
		description = account.summary;
	} else {
		description = descriptor.description?.();
	}

	return (
		<>
			<SettingsRow
				title={ descriptor.label }
				settingId={ `${ provider }-provider` }
				icon={ <ProviderLogo provider={ provider } /> }
				description={ description }
				error={ formMethod ? undefined : error }
			>
				{ control }
			</SettingsRow>
			{ formMethod ? (
				<form
					ref={ formRef }
					className={ styles.connectForm }
					aria-label={ sprintf(
						/* translators: %s: provider name */
						__( '%s connection' ),
						descriptor.label
					) }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( ! pending && filled ) {
							void save().catch( () => {} );
						}
					} }
				>
					{ instructions ? (
						<SettingsRow title={ __( 'How to connect' ) } stacked>
							<div className={ styles.connectInstructions }>
								<Markdown>{ instructions }</Markdown>
							</div>
						</SettingsRow>
					) : null }
					{ fields.map( ( field, index ) => (
						<SettingsRow
							key={ field.name }
							title={ field.title }
							description={ field.description }
							error={ index === fields.length - 1 ? error : undefined }
							stacked
						>
							<div className={ styles.keyForm }>
								<Input
									className={ styles.apiKeyInput }
									type={ field.secret ? 'password' : 'text' }
									autoComplete="off"
									aria-label={ field.title }
									placeholder={ field.placeholder }
									value={ values[ field.name ] ?? '' }
									disabled={ pending }
									onChange={ ( event ) =>
										setValues( { ...values, [ field.name ]: event.target.value } )
									}
									onPaste={ ( event ) => {
										event.preventDefault();
										const { value, selectionStart, selectionEnd } = event.currentTarget;
										const pasted = event.clipboardData.getData( 'text' );
										const next =
											value.slice( 0, selectionStart ?? value.length ) +
											pasted +
											value.slice( selectionEnd ?? value.length );
										setValues( { ...values, [ field.name ]: field.clean( next ) } );
									} }
								/>
								{ index === fields.length - 1 ? (
									<>
										<Button
											variant="accent"
											type="submit"
											disabled={ pending || ! filled }
											loading={ connect.isPending && ! signingIn }
											loadingAnnouncement={ __( 'Saving' ) }
										>
											{ __( 'Save' ) }
										</Button>
										{ account?.connected && methods.length === 1 ? (
											<Button
												disabled={ pending }
												onClick={ () => disconnect.mutate( undefined, { onSuccess: closeForm } ) }
											>
												{ __( 'Disconnect' ) }
											</Button>
										) : (
											<Button disabled={ pending } onClick={ closeForm }>
												{ __( 'Cancel' ) }
											</Button>
										) }
									</>
								) : null }
							</div>
						</SettingsRow>
					) ) }
				</form>
			) : null }
			{ account?.connected && descriptor.ai && ! formMethod ? (
				descriptor.ai.catalog ? (
					<ProviderModels provider={ provider } account={ account } />
				) : (
					<FixedProviderModels provider={ provider } account={ account } />
				)
			) : null }
		</>
	);
}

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
				<SettingsGroup title={ __( 'Model providers' ) }>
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
			<FavoriteModels />
			<ProviderGroups
				firstConnected={ settings.data?.provider }
				providers={ providers }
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
								description={ user ? undefined : __( 'Sign in for free starter AI credits.' ) }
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
									{ user ? __( 'Manage AI credits' ) : __( 'Connect' ) }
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
							{ settings.data?.accounts.wpcom.connected && (
								<FixedProviderModels provider="wpcom" account={ settings.data.accounts.wpcom } />
							) }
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

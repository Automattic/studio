import {
	DEFAULT_THINKING_LEVEL,
	getThinkingOptions,
	type ThinkingSetting,
} from '@studio/agent/protocol/thinking';
import {
	Button,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Menu,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@studio/ds';
import {
	BrainIcon,
	SearchIcon,
	ChevronDownIcon,
	ModelsIcon,
	PlusIcon,
	PinIcon,
	SettingsIcon,
	TriangleAlertIcon,
	XIcon,
} from '@studio/ds/icons';
import {
	findAiModel,
	getAiModels,
	getProvider,
	getProviderAccountLabel,
	THINKING_LEVELS,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';

import { useLayoutEffect, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useLogin } from '@/data/queries/use-auth-user';
import { useConnector } from '@/data/core';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenSettings } from '@/data/use-open-settings';
import {
	compareProviders,
	ModelProviderIcon,
	useChangePinnedModels,
	ConnectProviderItems,
	getConnectableAiProviders,
	getAvailableAiProviderOptions,
	pendingProviderConnection,
} from '@/features/model-presentation';
import { getCreditsLabel } from '@/features/composer/model-options';
import styles from './style.module.css';
import type { AiModelId } from '@/data/core';

interface ModelPickerProps {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	model: AiModelId;
	// The providers this chat can use, and the one it is on.
	providers: ProviderId[];
	sessionProvider: ProviderId;
	isModelLocked: ( id: AiModelId ) => boolean;
	disabled: boolean;
	anchor: HTMLElement | null;
	onChange: ( provider: ProviderId, model: AiModelId ) => void;
	// How much the model thinks in this chat; without `onThinkingChange`, the menu doesn't offer it.
	thinking?: ThinkingSetting;
	onThinkingChange?: ( thinking: ThinkingSetting ) => void;
}

// Leave 4px of overlap across the parent popup’s 6px inset and 1px border.
const MODEL_SUBMENU_OFFSET = 3;
const MODEL_SEARCH_THRESHOLD = 5;

export function ModelPicker( {
	open,
	onOpenChange,
	model,
	providers,
	sessionProvider,
	isModelLocked,
	disabled,
	anchor,
	onChange,
	thinking = 'default',
	onThinkingChange,
}: ModelPickerProps ) {
	const [ query, setQuery ] = useState( '' );
	const triggerRef = useRef< HTMLButtonElement >( null );
	const activeRowRef = useRef< HTMLDivElement >( null );
	const manageModelsRef = useRef< HTMLDivElement >( null );
	const pinFocus = useRef< { key: string; pinned: boolean; catalog: boolean } | null >( null );
	const searchRef = useRef< HTMLInputElement >( null );
	// Settings takes the focus when a locked model opens it, so the menu doesn't hand it back.
	const leavingForSettings = useRef( false );
	const catalogRef = useRef< HTMLDivElement >( null );
	const openSettings = useOpenSettings();
	const login = useLogin( { source: 'assistant_tab' } );
	const connector = useConnector();
	const {
		data: quota,
		isError: isQuotaError,
		refetch: refetchQuota,
	} = useStudioAssistantQuota( { refetchOnWindowFocus: 'always' } );
	const { data: preferences } = useUserPreferences();
	const { ready: canChangePins, update: changePins } = useChangePinnedModels();
	const { data: aiSettings } = useAiSettings();
	const isWpcom = sessionProvider === 'wpcom';

	const account = aiSettings?.accounts[ sessionProvider ];
	const note = account?.connected ? account.note : undefined;
	// A provider whose plan decides which models it runs offers only those.
	const modelsOf = ( provider: ProviderId ) => {
		const account = aiSettings?.accounts[ provider ];
		return getAiModels( provider, account?.connected ? account : undefined );
	};
	const activeModel =
		modelsOf( sessionProvider ).find( ( item ) => item.id === model ) ??
		findAiModel( model )?.model;
	const modelLabel = activeModel?.label() ?? model;
	const supportsThinking = activeModel?.thinking !== false;
	const local = getProvider( sessionProvider ).ai?.local;
	const thinkingOptions = getThinkingOptions( local );
	// A model on the user's own server thinks as the server says until the chat picks a level.
	const defaultThinking = local ? undefined : DEFAULT_THINKING_LEVEL;
	const currentThinking = thinking === 'default' ? defaultThinking : thinking;
	const effortLabel =
		supportsThinking && currentThinking && currentThinking !== defaultThinking
			? thinkingOptions[ currentThinking ].label
			: undefined;
	const modelDetails = [ modelLabel, getProviderAccountLabel( sessionProvider, account ) ];
	if ( effortLabel ) {
		modelDetails.push(
			sprintf(
				/* translators: %s: a thinking level, such as Off */
				__( 'Thinking: %s' ),
				effortLabel
			)
		);
	}
	if ( isWpcom ) {
		modelDetails.push( getCreditsLabel( isQuotaError ? null : quota, preferences?.locale ) );
	}
	if ( note ) {
		modelDetails.push( note );
	}
	const providerMethod = ( provider: ProviderId ) => {
		const providerAccount = aiSettings?.accounts[ provider ];
		return providerAccount?.connected ? providerAccount.method : undefined;
	};
	const models = [ ...providers ]
		.sort( ( a, b ) => compareProviders( a, b, aiSettings?.provider ) )
		.flatMap( ( provider ) =>
			modelsOf( provider ).map( ( item ) => ( {
				provider,
				id: item.id,
				label: item.label(),
				method: providerMethod( provider ),
				key: provider + ':' + item.id,
				// A paid model the account has no credits for: listed, and it leads to buying them.
				locked: isModelLocked( item.id ),
			} ) )
		);
	const current = models.find( ( item ) => item.id === model && item.provider === sessionProvider );
	const pinnedModels = ( preferences?.pinnedModels ?? [] ).flatMap( ( key ) => {
		const item = models.find( ( item ) => item.key === key );
		return item && aiSettings?.accounts[ item.provider ]?.connected ? [ item ] : [];
	} );
	const mainModels =
		current && ! pinnedModels.includes( current ) ? [ ...pinnedModels, current ] : pinnedModels;
	const otherModels = models.filter( ( item ) => ! mainModels.includes( item ) );
	const showSearch = otherModels.length > MODEL_SEARCH_THRESHOLD;
	if ( ! showSearch && query ) setQuery( '' );
	const filter = showSearch ? query.trim().toLocaleLowerCase() : '';
	const { loopbackSignIn } = connector.capabilities;
	const availableProviders = getAvailableAiProviderOptions(
		getConnectableAiProviders( loopbackSignIn ),
		loopbackSignIn,
		aiSettings
	);
	const filtered = otherModels.filter( ( item ) =>
		(
			item.label +
			' ' +
			getProviderAccountLabel( item.provider, aiSettings?.accounts[ item.provider ] ) +
			' ' +
			item.key
		)
			.toLocaleLowerCase()
			.includes( filter )
	);
	useLayoutEffect( () => {
		const pending = pinFocus.current;
		if ( ! pending || preferences?.pinnedModels?.includes( pending.key ) !== pending.pinned )
			return;
		pinFocus.current = null;
		const frame = requestAnimationFrame( () => {
			const target = pending.catalog
				? searchRef.current ??
				  catalogRef.current?.querySelector< HTMLElement >( '[role="menuitemradio"]' ) ??
				  manageModelsRef.current
				: activeRowRef.current;
			const doc = target?.ownerDocument;
			if ( doc && doc.activeElement === doc.body ) target?.focus();
		} );
		return () => cancelAnimationFrame( frame );
	}, [ preferences?.pinnedModels ] );

	function togglePin( key: string, pinned: boolean, catalog: boolean ) {
		pinFocus.current = key === current?.key ? null : { key, pinned, catalog };
		changePins( { key, pinned } );
	}

	const modelRows = ( items: typeof models, catalog = false ) => (
		<Menu.RadioGroup
			value={ current?.key ?? '' }
			onValueChange={ ( key: string ) => {
				const item = models.find( ( item ) => item.key === key );
				if ( item?.locked ) {
					leavingForSettings.current = true;
					openSettings( 'usage', undefined, 'add-credits' );
				} else if ( item ) {
					onChange( item.provider, item.id as AiModelId );
				}
			} }
		>
			{ items.map( ( item ) => {
				const row = (
					<Menu.RadioItem
						ref={ ! catalog && item === current ? activeRowRef : undefined }
						data-has-icon
						className={ catalog ? styles.catalogRow : undefined }
						data-locked={ item.locked || undefined }
						aria-description={ item.locked ? __( 'Needs credits' ) : undefined }
						key={ item.key }
						value={ item.key }
					>
						<ModelProviderIcon provider={ item.provider } method={ item.method } />
						<span>{ item.label }</span>
						{ item.locked ? (
							<TriangleAlertIcon data-icon="inline-end" className={ styles.lockedIcon } />
						) : (
							( catalog ||
								items.some(
									( other ) => other.key !== item.key && other.label === item.label
								) ) && (
								<span className={ styles.modelDetail }>
									{ getProviderAccountLabel(
										item.provider,
										aiSettings?.accounts[ item.provider ]
									) }
								</span>
							)
						) }
					</Menu.RadioItem>
				);
				// A locked model can't be used, so its row explains why in place of the pin.
				if ( item.locked ) {
					return (
						<Tooltip key={ item.key }>
							<TooltipTrigger render={ row } />
							<TooltipContent side="inline-end">{ __( 'Needs credits' ) }</TooltipContent>
						</Tooltip>
					);
				}
				const action = row;
				if ( ! preferences?.pinnedModels ) return action;
				const pinned = preferences.pinnedModels.includes( item.key );
				const pinLabel = sprintf( pinned ? __( 'Unpin %s' ) : __( 'Pin %s' ), item.label );
				return (
					<Menu.Group key={ item.key } className={ styles.modelChoice }>
						{ action }
						<Tooltip>
							<TooltipTrigger
								render={
									<Menu.CheckboxItem
										className={ styles.modelPin }
										aria-label={ pinLabel }
										aria-description={ getProviderAccountLabel(
											item.provider,
											aiSettings?.accounts[ item.provider ]
										) }
										label={ pinLabel }
										checked={ pinned }
										showIndicator={ false }
										closeOnClick={ false }
										disabled={ ! canChangePins }
										onCheckedChange={ ( next ) => togglePin( item.key, next, catalog ) }
									/>
								}
							>
								<PinIcon data-icon="inline-end" fill={ pinned ? 'currentColor' : 'none' } />
							</TooltipTrigger>
							<TooltipContent>{ pinLabel }</TooltipContent>
						</Tooltip>
					</Menu.Group>
				);
			} ) }
		</Menu.RadioGroup>
	);
	const showEffort = supportsThinking && !! onThinkingChange;
	const modelSettingsActions = (
		<>
			{ availableProviders.length > 0 && (
				<Menu.SubmenuRoot>
					<Menu.SubmenuTrigger>
						<PlusIcon />
						{ __( 'Connect providers' ) }
					</Menu.SubmenuTrigger>
					<Menu.SubmenuPopup
						sideOffset={ MODEL_SUBMENU_OFFSET }
						alignOffset={ -3 }
						container={ anchor?.ownerDocument.body }
						aria-label={ __( 'Connect providers' ) }
					>
						<ConnectProviderItems
							options={ availableProviders }
							onConnect={ ( provider, method ) => {
								if ( provider === 'wpcom' ) {
									if ( ! login.isPending )
										login.mutate( undefined, {
											onError: ( error ) =>
												toast.error( __( 'Could not open WordPress.com sign-in' ), {
													description: errorMessage( error ),
												} ),
										} );
									return;
								}
								pendingProviderConnection.set( {
									provider,
									method,
									returnFocus: triggerRef.current,
								} );
							} }
						/>
					</Menu.SubmenuPopup>
				</Menu.SubmenuRoot>
			) }
			<Menu.Item ref={ manageModelsRef } onClick={ () => openSettings( 'providers' ) }>
				<SettingsIcon />
				{ __( 'Manage models…' ) }
			</Menu.Item>
		</>
	);

	return (
		<Menu.Root
			modal={ false }
			open={ open }
			onOpenChange={ ( next ) => {
				if ( ! next ) pinFocus.current = null;
				if ( next ) leavingForSettings.current = false;
				onOpenChange( next );
				if ( next && isWpcom ) void refetchQuota();
			} }
		>
			<Menu.Trigger
				render={
					<Button
						variant="ghost"
						ref={ triggerRef }
						aria-label={ __( 'Model' ) }
						aria-description={ modelDetails.join( ' · ' ) }
						title={ modelDetails.join( ' · ' ) }
						disabled={ disabled }
					/>
				}
			>
				<span>{ modelLabel }</span>
				{ effortLabel && <span className={ styles.modelDetail }>{ effortLabel }</span> }
				<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
			</Menu.Trigger>
			<Menu.Popup
				side="top"
				align="start"
				container={ anchor?.ownerDocument.body }
				className={ styles.modelMenu }
				finalFocus={ () =>
					! leavingForSettings.current &&
					pendingProviderConnection.getSnapshot()?.returnFocus !== triggerRef.current
				}
				aria-label={ __( 'Choose a model' ) }
			>
				{ modelRows( mainModels ) }
				{ mainModels.length > 0 && <Menu.Separator /> }
				{ showEffort && (
					<Menu.SubmenuRoot>
						<Menu.SubmenuTrigger>
							<BrainIcon />
							{ __( 'Effort' ) }
							<span className={ styles.effortValue }>
								{ currentThinking
									? thinkingOptions[ currentThinking ].label
									: thinkingOptions.default.description }
							</span>
						</Menu.SubmenuTrigger>
						<Menu.SubmenuPopup
							container={ anchor?.ownerDocument.body }
							sideOffset={ MODEL_SUBMENU_OFFSET }
							alignOffset={ -3 }
						>
							<Menu.RadioGroup
								aria-label={ __( 'Effort' ) }
								value={ currentThinking ?? '' }
								onValueChange={ ( picked: ThinkingSetting ) => {
									onOpenChange( false );
									onThinkingChange?.( picked );
								} }
							>
								{ THINKING_LEVELS.map( ( id ) => (
									<Menu.RadioItem key={ id } value={ id }>
										{ thinkingOptions[ id ].label }
									</Menu.RadioItem>
								) ) }
							</Menu.RadioGroup>
						</Menu.SubmenuPopup>
					</Menu.SubmenuRoot>
				) }
				<Menu.SubmenuRoot
					onOpenChange={ ( next ) => {
						if ( ! next ) setQuery( '' );
					} }
				>
					<Menu.SubmenuTrigger>
						<ModelsIcon />
						{ __( 'Other models' ) }
					</Menu.SubmenuTrigger>
					<Menu.SubmenuPopup
						sideOffset={ MODEL_SUBMENU_OFFSET }
						alignOffset={ -3 }
						container={ anchor?.ownerDocument.body }
						aria-label={ __( 'Other models' ) }
						className={ showSearch ? styles.searchableModelMenu : undefined }
					>
						{ otherModels.length > 0 && (
							<>
								{ showSearch && (
									<InputGroup>
										<InputGroupInput
											ref={ searchRef }
											autoFocus
											role="searchbox"
											enterKeyHint="search"
											aria-label={ __( 'Search models' ) }
											placeholder={ __( 'Search' ) }
											value={ query }
											onChange={ ( e ) => setQuery( e.target.value ) }
											onKeyDown={ ( e ) => {
												if ( e.key === 'ArrowDown' || e.key === 'Enter' ) {
													const first =
														catalogRef.current?.querySelector< HTMLElement >(
															'[role="menuitemradio"]'
														);
													e.preventDefault();
													e.stopPropagation();
													if ( e.key === 'Enter' ) first?.click();
													else first?.focus();
												} else if ( e.key !== 'Escape' && e.key !== 'Tab' ) e.stopPropagation();
											} }
										/>
										<InputGroupAddon>
											<SearchIcon />
										</InputGroupAddon>
										{ query && (
											<InputGroupAddon align="inline-end">
												<IconButton
													size="compact"
													icon={ <XIcon /> }
													label={ __( 'Clear search' ) }
													onClick={ () => {
														setQuery( '' );
														searchRef.current?.focus();
													} }
												/>
											</InputGroupAddon>
										) }
									</InputGroup>
								) }
								<div ref={ catalogRef } className={ styles.modelResults }>
									{ modelRows( filtered, true ) }
									{ ! filtered.length && (
										<div role="status" className={ styles.modelEmpty }>
											{ __( 'No models found.' ) }
										</div>
									) }
								</div>
								<Menu.Separator />
							</>
						) }
						{ modelSettingsActions }
					</Menu.SubmenuPopup>
				</Menu.SubmenuRoot>
			</Menu.Popup>
		</Menu.Root>
	);
}

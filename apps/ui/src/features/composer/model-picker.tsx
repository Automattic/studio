import {
	DEFAULT_THINKING_LEVEL,
	getThinkingOptions,
	type ThinkingSetting,
} from '@studio/agent/protocol/thinking';
import { getStudioCodeAiAccessState } from '@studio/common/lib/studio-assistant-quota';
import { Button, InputGroup, InputGroupAddon, InputGroupInput, Menu } from '@studio/ds';
import {
	BrainIcon,
	SearchIcon,
	ChevronDownIcon,
	ExternalLinkIcon,
	ModelsIcon,
	PlusIcon,
	PinIcon,
} from '@studio/ds/icons';
import {
	findAiModel,
	getAiModels,
	getProvider,
	THINKING_LEVELS,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';

import { useRef, useState } from 'react';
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
	onAddCredits: () => void;
}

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
	onAddCredits,
}: ModelPickerProps ) {
	const [ query, setQuery ] = useState( '' );
	const activeRowRef = useRef< HTMLDivElement >( null );
	const searchRef = useRef< HTMLInputElement >( null );
	const catalogRef = useRef< HTMLDivElement >( null );
	const openSettings = useOpenSettings();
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

	const credits = getCreditsLabel( isQuotaError ? null : quota, preferences?.locale );
	const canPurchaseCredits =
		isWpcom &&
		!! quota &&
		credits.hasCredits &&
		getStudioCodeAiAccessState( quota ) === 'available' &&
		quota.hasPaymentMethod;
	const account = aiSettings?.accounts[ sessionProvider ];
	const { note, links = [] } = account?.connected ? account : {};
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
	const modelDetails = [ modelLabel, getProvider( sessionProvider ).label ];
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
		modelDetails.push( credits.label );
	}
	if ( note ) {
		modelDetails.push( note );
	}
	const models = [ ...providers ]
		.sort( ( a, b ) => compareProviders( a, b, aiSettings?.provider ) )
		.flatMap( ( provider ) =>
			modelsOf( provider )
				.filter( ( item ) => ! isModelLocked( item.id ) )
				.map( ( item ) => ( {
					provider,
					id: item.id,
					label: item.label(),
					key: provider + ':' + item.id,
				} ) )
		);
	const current =
		models.find( ( item ) => item.id === model && item.provider === sessionProvider ) ??
		models.find( ( item ) => item.id === model );
	const pinnedModels = ( preferences?.pinnedModels ?? [] ).flatMap( ( key ) => {
		const item = models.find( ( item ) => item.key === key );
		return item && aiSettings?.accounts[ item.provider ]?.connected ? [ item ] : [];
	} );
	const mainModels =
		current && ! pinnedModels.includes( current ) ? [ ...pinnedModels, current ] : pinnedModels;
	const otherModels = models.filter( ( item ) => ! mainModels.includes( item ) );
	const filter = query.trim().toLocaleLowerCase();
	const availableProviders = getConnectableAiProviders( connector.capabilities.loopbackSignIn )
		.filter( ( id ) => aiSettings && ! aiSettings.accounts[ id ].connected )
		.sort( compareProviders );
	const filtered = otherModels.filter( ( item ) =>
		( item.label + ' ' + getProvider( item.provider ).label + ' ' + item.key )
			.toLocaleLowerCase()
			.includes( filter )
	);
	function togglePin( key: string, pinned: boolean, catalog: boolean ) {
		changePins( { key, pinned }, () => {
			if ( key === current?.key ) return;
			const keepSearching = catalog && otherModels.length > 1;
			if ( catalog && ! keepSearching ) setQuery( '' );
			requestAnimationFrame( () => {
				const target = keepSearching ? searchRef.current : activeRowRef.current;
				const doc = target?.ownerDocument;
				// Only restore focus if removing the row left the menu without it.
				if ( doc && doc.activeElement === doc.body ) target?.focus();
			} );
		} );
	}

	const modelRows = ( items: typeof models, catalog = false ) => (
		<Menu.RadioGroup
			value={ current?.key ?? '' }
			onValueChange={ ( key: string ) => {
				const item = models.find( ( item ) => item.key === key );
				if ( item ) onChange( item.provider, item.id as AiModelId );
			} }
		>
			{ items.map( ( item ) => {
				const action = (
					<Menu.RadioItem
						ref={ ! catalog && item === current ? activeRowRef : undefined }
						data-has-icon
						className={ catalog ? styles.catalogRow : undefined }
						key={ item.key }
						value={ item.key }
					>
						<ModelProviderIcon provider={ item.provider } />
						<span>{ item.label }</span>
						{ ( catalog ||
							items.some( ( other ) => other.key !== item.key && other.label === item.label ) ) && (
							<span className={ styles.modelDetail }>{ getProvider( item.provider ).label }</span>
						) }
					</Menu.RadioItem>
				);
				if ( ! preferences?.pinnedModels ) return action;
				const pinned = preferences.pinnedModels.includes( item.key );
				const pinLabel = sprintf( pinned ? __( 'Unpin %s' ) : __( 'Pin %s' ), item.label );
				return (
					<Menu.Group key={ item.key } className={ styles.modelChoice }>
						{ action }
						<Menu.CheckboxItem
							className={ styles.modelPin }
							aria-label={ pinLabel }
							aria-description={ getProvider( item.provider ).label }
							label={ pinLabel }
							checked={ pinned }
							showIndicator={ false }
							closeOnClick={ false }
							disabled={ ! canChangePins }
							onCheckedChange={ ( next ) => togglePin( item.key, next, catalog ) }
						>
							<PinIcon data-icon="inline-end" fill={ pinned ? 'currentColor' : 'none' } />
						</Menu.CheckboxItem>
					</Menu.Group>
				);
			} ) }
		</Menu.RadioGroup>
	);
	const nestConnectProviders =
		otherModels.length > 0 && models.some( ( item ) => item.provider !== 'wpcom' );
	const connectProvidersMenu = availableProviders.length > 0 && (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger>
				<PlusIcon />
				{ __( 'Connect providers' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup
				container={ anchor?.ownerDocument.body }
				aria-label={ __( 'Connect providers' ) }
			>
				<ConnectProviderItems
					providers={ availableProviders }
					onConnect={ ( id ) => {
						pendingProviderConnection.set( id );
						openSettings( 'providers', undefined, id + '-provider' );
					} }
				/>
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);

	return (
		<Menu.Root
			modal={ false }
			open={ open }
			onOpenChange={ ( next ) => {
				onOpenChange( next );
				if ( next && isWpcom ) void refetchQuota();
			} }
		>
			<Menu.Trigger
				render={
					<Button
						variant="ghost"
						aria-label={ __( 'Model' ) }
						aria-description={ modelDetails.join( ' · ' ) }
						title={ modelDetails.join( ' · ' ) }
						disabled={ disabled }
					/>
				}
			>
				<ModelsIcon data-icon="inline-start" />
				<span>{ modelLabel }</span>
				{ effortLabel && <span className={ styles.modelDetail }>{ effortLabel }</span> }
				<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
			</Menu.Trigger>
			<Menu.Popup
				side="top"
				align="end"
				container={ anchor }
				className={ styles.modelMenu }
				aria-label={ __( 'Choose a model' ) }
			>
				{ modelRows( mainModels ) }
				{ mainModels.length > 0 && <Menu.Separator /> }
				{ onThinkingChange && supportsThinking && (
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
						<Menu.SubmenuPopup container={ anchor?.ownerDocument.body }>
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
				{ otherModels.length > 0 && (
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
							container={ anchor?.ownerDocument.body }
							className={ styles.modelPopover }
							aria-label={ __( 'Other models' ) }
						>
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
							</InputGroup>
							<div ref={ catalogRef } className={ styles.modelResults }>
								{ modelRows( filtered, true ) }
								{ ! filtered.length && (
									<span role="status" className={ styles.modelDetail }>
										{ __( 'No models found.' ) }
									</span>
								) }
							</div>
							{ nestConnectProviders && connectProvidersMenu && (
								<>
									<Menu.Separator />
									{ connectProvidersMenu }
								</>
							) }
						</Menu.SubmenuPopup>
					</Menu.SubmenuRoot>
				) }
				{ ! nestConnectProviders && connectProvidersMenu }
				{ ( canPurchaseCredits || links.length > 0 ) && <Menu.Separator /> }
				{ canPurchaseCredits && (
					<Menu.Item onClick={ () => onAddCredits() }>
						<PlusIcon />
						{ __( 'Get more credits' ) }
						<span className={ styles.modelDetail }>{ credits.label }</span>
					</Menu.Item>
				) }
				{ links.map( ( link ) => (
					<Menu.Item key={ link.url } onClick={ () => void connector.openExternalUrl( link.url ) }>
						<ExternalLinkIcon />
						{ link.label }
						<span className={ styles.modelDetail }>{ note }</span>
					</Menu.Item>
				) ) }
			</Menu.Popup>
		</Menu.Root>
	);
}

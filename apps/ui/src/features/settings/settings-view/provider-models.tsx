import {
	DEFAULT_THINKING_LEVEL,
	getThinkingOptions,
	type ThinkingSetting,
} from '@studio/agent/protocol/thinking';
import { ModelProviderIcon, useChangePinnedModels } from '@/features/model-presentation';
import {
	Button,
	Checkbox,
	Field,
	FieldError,
	FieldLabel,
	IconButton,
	Menu,
	Switch,
	ReorderableList,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import {
	ArrowDownIcon,
	ArrowUpIcon,
	DragHandleIcon,
	EllipsisVerticalIcon,
	PinIcon,
	TriangleAlertIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import {
	getAiModels,
	THINKING_LEVELS,
	getProvider,
	getProviderAccountLabel,
	AI_PROVIDER_IDS,
	withOwnerImages,
	type CatalogModel,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import {
	useAiSettings,
	useProviderCatalog,
	useSelectProviderModels,
} from '@/data/queries/use-ai-settings';
import { errorMessage, toast } from '@/data/app-messages';
import { SettingsGroup, SettingsSelect } from './rows';
import styles from './style.module.css';
import type { ProviderAccount } from '@studio/common/lib/ai-settings';

function ModelPinButton( {
	provider,
	model,
	label,
	enable,
	disabled,
	showUnpinIcon,
}: {
	provider: ProviderId;
	model: string;
	label: string;
	enable?: () => Promise< unknown >;
	disabled?: boolean;
	showUnpinIcon?: boolean;
} ) {
	const { data } = useUserPreferences();
	const { ready, update } = useChangePinnedModels();
	if ( ! data?.pinnedModels ) return null;
	const key = provider + ':' + model;
	const pinned = data.pinnedModels.includes( key );
	return (
		<IconButton
			variant="muted-ghost"
			aria-description={ model }
			disabled={ disabled || ! ready }
			label={ sprintf( pinned ? __( 'Unpin %s' ) : __( 'Pin %s' ), label ) }
			icon={
				pinned && showUnpinIcon ? (
					<UnpinIcon />
				) : (
					<PinIcon fill={ pinned ? 'currentColor' : 'none' } />
				)
			}
			onClick={ async () => {
				if ( pinned ) {
					update( { key, pinned: false } );
					return;
				}
				try {
					await enable?.();
					update( { key, pinned: true } );
				} catch ( error ) {
					toast.error( errorMessage( error ) );
				}
			} }
		/>
	);
}
function ModelRow( {
	id,
	label,
	description,
	needsCredits,
	children,
}: {
	id: string;
	label: string;
	description?: string;
	// A paid model the account has no credits for.
	needsCredits?: boolean;
	children: ReactNode;
} ) {
	return (
		<div data-model-row className={ styles.modelChoice }>
			<span
				className={ styles.modelLabel }
				title={ [ description, id ].filter( Boolean ).join( ' · ' ) }
			>
				{ label }
				{ needsCredits && (
					<Tooltip>
						<TooltipTrigger
							render={
								<span
									role="img"
									aria-label={ __( 'Needs credits' ) }
									className={ styles.modelNeedsCredits }
								/>
							}
						>
							<TriangleAlertIcon />
						</TooltipTrigger>
						<TooltipContent>{ __( 'Needs credits' ) }</TooltipContent>
					</Tooltip>
				) }
			</span>
			{ children }
		</div>
	);
}
export function FixedProviderModels( {
	provider,
	account,
}: {
	provider: ProviderId;
	account: ProviderAccount & { connected: true };
} ) {
	return (
		<div
			className={ styles.providerModels }
			data-setting-id={ provider + '-models' }
			role="group"
			aria-label={ sprintf(
				__( '%s models' ),
				getProviderAccountLabel( provider, account.method )
			) }
		>
			<div>
				{ getAiModels( provider, account ).map( ( model ) => (
					<ModelRow key={ model.id } id={ model.id } label={ model.label() }>
						<ModelPinButton provider={ provider } model={ model.id } label={ model.label() } />
					</ModelRow>
				) ) }
			</div>
		</div>
	);
}
function PinnedEffort( {
	modelKey,
	label,
	provider,
}: {
	modelKey: string;
	label: string;
	provider: ProviderId;
} ) {
	const { data } = useUserPreferences();
	const save = useSaveUserPreferences();
	const local = getProvider( provider ).ai?.local;
	const options = getThinkingOptions( local );
	const levels: readonly ThinkingSetting[] = local
		? [ 'default', ...THINKING_LEVELS ]
		: THINKING_LEVELS;
	return (
		<SettingsSelect
			label={ sprintf( __( 'Effort for %s' ), label ) }
			variant="ghost"
			value={
				data?.pinnedModelEfforts?.[ modelKey ] ?? ( local ? 'default' : DEFAULT_THINKING_LEVEL )
			}
			options={ levels.map( ( value ) => ( {
				value,
				label: value === 'default' ? options.default.description : options[ value ].label,
			} ) ) }
			disabled={ save.isPending }
			onChange={ ( level ) =>
				save.mutate(
					{ pinnedEffortChange: { key: modelKey, level: level === 'default' ? null : level } },
					{ onError: ( error ) => toast.error( errorMessage( error ) ) }
				)
			}
		/>
	);
}
export function PinnedModels() {
	const { data: preferences } = useUserPreferences();
	const { ready, update } = useChangePinnedModels();
	const { data } = useAiSettings();
	const [ moveAnnouncement, setMoveAnnouncement ] = useState( '' );
	const items = AI_PROVIDER_IDS.flatMap( ( provider ) => {
		const account = data?.accounts[ provider ];
		return account?.connected
			? getAiModels( provider, account ).map( ( model ) => ( {
					key: provider + ':' + model.id,
					id: model.id,
					supportsEffort: model.thinking !== false,
					provider,
					label: model.label(),
					providerLabel: getProviderAccountLabel( provider, account.method ),
					providerMethod: account.method,
			  } ) )
			: [];
	} );
	const visible = ( preferences?.pinnedModels ?? [] ).flatMap(
		( key ) => items.find( ( item ) => item.key === key ) ?? []
	);
	if ( ! visible.length ) return null;
	const reorderable = ready && visible.length > 1;
	const ModelLead = visible.length > 1 ? 'button' : 'div';
	const moveModel = ( key: string, offset: -1 | 1 ) => {
		const index = visible.findIndex( ( item ) => item.key === key );
		const next = index + offset;
		if ( ! reorderable || index === -1 || next < 0 || next >= visible.length ) return;
		const order = visible.map( ( item ) => item.key );
		[ order[ index ], order[ next ] ] = [ order[ next ], order[ index ] ];
		update( { order }, () =>
			setMoveAnnouncement(
				sprintf(
					/* translators: 1: name of the moved model, 2: its new position, 3: number of models. */
					__( '%1$s moved to position %2$d of %3$d' ),
					visible[ index ].label,
					next + 1,
					order.length
				)
			)
		);
	};
	return (
		<SettingsGroup
			title={ __( 'Pinned' ) }
			description={ __( 'Reorder the models you want quick access to in the composer.' ) }
		>
			<ReorderableList
				className={ styles.pinnedModels }
				items={ visible }
				getItemId={ ( item ) => item.key }
				getItemLabel={ ( item ) => item.label }
				disabled={ ! reorderable }
				handleSelector="[data-model-handle]"
				itemClassName={ styles.pinnedModelItem }
				previewClassName={ styles.pinnedModelItem }
				reorderOnDrag
				portalPreview
				onReorder={ ( order ) => update( { order } ) }
				renderItem={ (
					{ key, id, provider, label, providerLabel, providerMethod, supportsEffort },
					props
				) => (
					<li key={ key } { ...props }>
						<div className={ styles.pinnedModelRow }>
							<ModelLead
								type={ visible.length > 1 ? 'button' : undefined }
								disabled={ visible.length > 1 && ! ready }
								className={ styles.pinnedModelLead }
								data-model-handle={ reorderable || undefined }
								aria-label={ visible.length > 1 ? sprintf( __( 'Reorder %s' ), label ) : undefined }
								aria-description={
									visible.length > 1
										? __( 'Drag to reorder, or use the Up and Down arrow keys.' )
										: undefined
								}
								aria-keyshortcuts={ reorderable ? 'ArrowUp ArrowDown' : undefined }
								title={ label + ' · ' + providerLabel }
							>
								{ visible.length > 1 && (
									<span className={ styles.pinnedModelGrip }>
										<DragHandleIcon />
									</span>
								) }
								<ModelProviderIcon
									provider={ provider }
									method={ providerMethod }
									className={ styles.pinnedModelIcon }
								/>
								<span className={ styles.modelLabel }>
									{ label }
									<span className={ styles.modelProviderName }>{ providerLabel }</span>
								</span>
							</ModelLead>
							<div className={ styles.modelActions }>
								{ supportsEffort && (
									<PinnedEffort provider={ provider } modelKey={ key } label={ label } />
								) }
								<ModelPinButton provider={ provider } model={ id } label={ label } showUnpinIcon />
								{ visible.length > 1 && (
									<Menu.Root modal={ false }>
										<Menu.Trigger
											render={
												<IconButton
													className={ styles.pinnedModelMenu }
													variant="outline"
													label={ sprintf( __( 'Move %s' ), label ) }
													icon={ <EllipsisVerticalIcon /> }
												/>
											}
										/>
										<Menu.Popup align="end">
											<Menu.Item
												disabled={ ! reorderable || key === visible[ 0 ].key }
												onClick={ () => moveModel( key, -1 ) }
											>
												<ArrowUpIcon />
												{ __( 'Move up' ) }
											</Menu.Item>
											<Menu.Item
												disabled={ ! reorderable || key === visible.at( -1 )?.key }
												onClick={ () => moveModel( key, 1 ) }
											>
												<ArrowDownIcon />
												{ __( 'Move down' ) }
											</Menu.Item>
										</Menu.Popup>
									</Menu.Root>
								) }
							</div>
						</div>
					</li>
				) }
			/>
			<VisuallyHidden role="status">{ moveAnnouncement }</VisuallyHidden>
		</SettingsGroup>
	);
}

export function ResetModelsMenuItem( {
	provider,
	account,
}: {
	provider: ProviderId;
	account: ProviderAccount & { connected: true };
} ) {
	const catalog = useProviderCatalog( provider );
	const save = useSelectProviderModels( provider );
	const recommended = catalog.data?.filter( ( model ) => model.recommended ) ?? [];
	const selected = getAiModels( provider, account );
	if (
		! recommended.length ||
		( recommended.length === selected.length &&
			recommended.every( ( model, i ) => model.id === selected[ i ].id ) )
	)
		return null;
	return (
		<Menu.Item
			onClick={ () =>
				save.mutate( recommended, { onError: ( error ) => toast.error( errorMessage( error ) ) } )
			}
		>
			{ __( 'Reset to recommended' ) }
		</Menu.Item>
	);
}

// For a model whose server can't say whether it takes images.
function ModelImagesField( {
	label,
	checked,
	disabled,
	onChange,
}: {
	label: string;
	checked: boolean;
	disabled: boolean;
	onChange: ( checked: boolean ) => void;
} ) {
	const id = useId();
	return (
		<Field orientation="horizontal" className={ styles.modelImages }>
			<Checkbox
				id={ id }
				aria-description={ label }
				checked={ checked }
				disabled={ disabled }
				onCheckedChange={ onChange }
			/>
			<FieldLabel htmlFor={ id }>{ __( 'Can see images' ) }</FieldLabel>
		</Field>
	);
}

export function ProviderModels( {
	provider,
	account,
}: {
	provider: ProviderId;
	account: ProviderAccount & { connected: true };
} ) {
	const catalog = useProviderCatalog( provider );
	const [ expanded, setExpanded ] = useState( false );
	const select = useSelectProviderModels( provider );
	const [ pending, setPending ] = useState< CatalogModel[] >();
	const models = ( catalog.data ?? [] ).map( ( model ) =>
		withOwnerImages( model, account.models )
	);
	const byId = new Map( models.map( ( model ) => [ model.id, model ] ) );
	const selected =
		pending ??
		getAiModels( provider, account ).map(
			( model ) =>
				byId.get( model.id ) ?? {
					id: model.id,
					label: model.label(),
					supportsImages:
						account.models?.find( ( item ) => item.id === model.id )?.supportsImages ?? false,
				}
		);
	const enabled = new Set( selected.map( ( model ) => model.id ) );
	const available = models.filter( ( model ) => ! enabled.has( model.id ) );
	const { data: quota } = useStudioAssistantQuota();
	const { data: authUser } = useAuthUser();
	// Until the quota loads, nothing is known to be out of reach.
	const canUsePaidTiers = ! quota || canUsePaidAiModels( quota, authUser?.email );

	const choices = [
		...selected,
		...available.filter( ( model ) => expanded || model.recommended ),
	];
	const visible =
		provider === 'wpcom' && models.length
			? models
			: choices.sort(
					( a, b ) =>
						Number( !! byId.get( b.id )?.recommended ) -
							Number( !! byId.get( a.id )?.recommended ) || a.label.localeCompare( b.label )
			  );
	function save( next: CatalogModel[] ) {
		setPending( next );
		select.mutate( next, {
			onSettled: () => setPending( ( current ) => ( current === next ? undefined : current ) ),
		} );
	}
	return (
		<div
			className={ styles.providerModels }
			data-setting-id={ provider + '-models' }
			role="group"
			aria-label={ sprintf(
				__( '%s models' ),
				getProviderAccountLabel( provider, account.method )
			) }
		>
			<div>
				{ visible.map( ( model ) => {
					const index = selected.findIndex( ( item ) => item.id === model.id );
					return (
						<Fragment key={ model.id }>
							<ModelRow
								id={ model.id }
								label={ model.label }
								needsCredits={
									! canUsePaidTiers &&
									!! getProvider( provider ).ai?.models.find( ( { id } ) => id === model.id )
										?.requiresPaidAiCredits
								}
								description={
									provider !== 'wpcom'
										? [
												model.label,
												model.details,
												model.supportsImages ? '' : __( 'Can’t see screenshots' ),
										  ]
												.filter( Boolean )
												.join( ' · ' )
										: undefined
								}
							>
								<Switch
									aria-label={ model.label }
									checked={ index >= 0 }
									disabled={
										select.isPending || ! catalog.data || ( index >= 0 && selected.length === 1 )
									}
									onCheckedChange={ ( checked ) =>
										save(
											checked
												? [ ...selected, model ]
												: selected.filter( ( item ) => item.id !== model.id )
										)
									}
								/>
								<ModelPinButton
									provider={ provider }
									model={ model.id }
									label={ model.label }
									disabled={ select.isPending || ! catalog.data }
									enable={
										index < 0 ? () => select.mutateAsync( [ ...selected, model ] ) : undefined
									}
								/>
							</ModelRow>
							{ index >= 0 && model.imagesUnknown && (
								<ModelImagesField
									label={ model.label }
									checked={ selected[ index ].supportsImages }
									disabled={ select.isPending || ! catalog.data }
									onChange={ ( supportsImages ) =>
										save(
											selected.map( ( item ) =>
												item.id === model.id ? { ...item, supportsImages } : item
											)
										)
									}
								/>
							) }
						</Fragment>
					);
				} ) }
				{ ( expanded || available.some( ( model ) => ! model.recommended ) ) && (
					<div className={ styles.modelChoice }>
						<Button
							variant="inline-text"
							size="inline"
							highlightOnToggle={ false }
							aria-expanded={ expanded }
							onClick={ () => setExpanded( ! expanded ) }
						>
							{ expanded ? __( 'Show fewer' ) : __( 'Show more' ) }
						</Button>
					</div>
				) }
			</div>
			{ expanded && ! visible.length && <span>{ __( 'No models found.' ) }</span> }
			{ ( catalog.error ?? select.error ) && (
				<FieldError>{ ( catalog.error ?? select.error )?.message }</FieldError>
			) }
		</div>
	);
}

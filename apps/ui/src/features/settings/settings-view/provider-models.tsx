import type { PinnedModelChange } from '@studio/common/lib/user-settings/pinned-models';
import {
	DEFAULT_THINKING_LEVEL,
	getThinkingOptions,
	type ThinkingSetting,
} from '@studio/agent/protocol/thinking';
import { ModelProviderIcon } from '@/features/model-presentation';
import { Button, FieldError, IconButton, Menu, Switch, ReorderableList } from '@studio/ds';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { PinIcon, DragHandleIcon } from '@studio/ds/icons';
import {
	getAiModels,
	THINKING_LEVELS,
	getProvider,
	AI_PROVIDER_IDS,
	type CatalogModel,
	type ProviderId,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useState, type ReactNode } from 'react';
import {
	useAiSettings,
	useProviderCatalog,
	useSelectProviderModels,
} from '@/data/queries/use-ai-settings';
import { errorMessage, toast } from '@/data/app-messages';
import { SettingsGroup, SettingsSelect } from './rows';
import styles from './style.module.css';
import type { ProviderAccount } from '@studio/common/lib/ai-settings';

function usePinnedModels() {
	const preferences = useUserPreferences();
	const save = useSaveUserPreferences();
	return {
		keys: preferences.data?.pinnedModels ?? [],
		supported: preferences.data?.pinnedModels !== undefined,
		ready: ! save.isPending,
		update: ( pinnedModelChange: PinnedModelChange ) =>
			save.mutate(
				{ pinnedModelChange },
				{ onError: ( error ) => toast.error( errorMessage( error ) ) }
			),
	};
}
function ModelPinButton( {
	provider,
	model,
	label,
	enable,
	disabled,
}: {
	provider: ProviderId;
	model: string;
	label: string;
	enable?: () => Promise< unknown >;
	disabled?: boolean;
} ) {
	const { keys, supported, ready, update } = usePinnedModels();
	if ( ! supported ) return null;
	const key = provider + ':' + model;
	const pinned = keys.includes( key );
	return (
		<IconButton
			variant={ pinned ? 'ghost' : 'muted-ghost' }
			aria-description={ model }
			tooltipLabel={ sprintf( pinned ? __( 'Unpin %s' ) : __( 'Pin %s' ), label ) + ' · ' + model }
			disabled={ disabled || ! ready }
			label={ sprintf( pinned ? __( 'Unpin %s' ) : __( 'Pin %s' ), label ) }
			icon={ <PinIcon fill={ pinned ? 'currentColor' : 'none' } /> }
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
	children,
}: {
	id: string;
	label: string;
	description?: string;
	children: ReactNode;
} ) {
	return (
		<div data-model-row className={ styles.modelChoice }>
			<span
				className={ styles.modelLabel }
				title={ [ description, id ].filter( Boolean ).join( ' · ' ) }
			>
				{ label }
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
			aria-label={ sprintf( __( '%s models' ), getProvider( provider ).label ) }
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
	const { keys, ready, update } = usePinnedModels();
	const { data } = useAiSettings();
	const items = AI_PROVIDER_IDS.flatMap( ( provider ) => {
		const account = data?.accounts[ provider ];
		return account?.connected
			? getAiModels( provider, account ).map( ( model ) => ( {
					key: provider + ':' + model.id,
					id: model.id,
					supportsEffort: model.thinking !== false,
					provider,
					label: model.label(),
			  } ) )
			: [];
	} );
	const visible = keys.flatMap( ( key ) => items.find( ( item ) => item.key === key ) ?? [] );
	if ( ! visible.length ) return null;
	return (
		<SettingsGroup title={ __( 'Pinned' ) }>
			<ReorderableList
				className={ styles.pinnedModels }
				items={ visible }
				getItemId={ ( item ) => item.key }
				getItemLabel={ ( item ) => item.label }
				disabled={ ! ready || visible.length < 2 }
				handleSelector="[data-model-handle]"
				reorderOnDrag
				onReorder={ ( order ) => update( { order } ) }
				renderItem={ ( { key, id, provider, label, supportsEffort }, props ) => (
					<li key={ key } { ...props }>
						<div data-has-icon className={ styles.pinnedModelRow }>
							{ visible.length > 1 && (
								<IconButton
									data-model-handle
									variant="muted-ghost"
									icon={ <DragHandleIcon /> }
									disabled={ ! ready }
									label={ sprintf( __( 'Reorder %s' ), label ) }
									aria-description={ __( 'Drag to reorder, or use the Up and Down arrow keys.' ) }
								/>
							) }
							<ModelProviderIcon provider={ provider } />
							<span
								className={ styles.modelLabel }
								title={ label + ' · ' + getProvider( provider ).label }
							>
								{ label }
								<span className={ styles.modelProviderName }>
									{ getProvider( provider ).label }
								</span>
							</span>
							<div className={ styles.modelActions }>
								{ supportsEffort && (
									<PinnedEffort provider={ provider } modelKey={ key } label={ label } />
								) }
								<ModelPinButton provider={ provider } model={ id } label={ label } />
							</div>
						</div>
					</li>
				) }
			/>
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
	const models = catalog.data ?? [];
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

	const visible = [
		...selected,
		...available.filter( ( model ) => expanded || model.recommended ),
	].sort(
		( a, b ) =>
			Number( !! byId.get( b.id )?.recommended ) - Number( !! byId.get( a.id )?.recommended ) ||
			a.label.localeCompare( b.label )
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
			aria-label={ sprintf( __( '%s models' ), getProvider( provider ).label ) }
		>
			<div>
				{ visible.map( ( model ) => {
					const index = selected.findIndex( ( item ) => item.id === model.id );
					return (
						<ModelRow
							key={ model.id }
							id={ model.id }
							label={ model.label }
							description={ [
								model.label,
								model.details,
								model.supportsImages ? '' : __( 'Can’t see screenshots' ),
							]
								.filter( Boolean )
								.join( ' · ' ) }
						>
							<Switch
								aria-label={ model.label }
								checked={ index >= 0 }
								disabled={ ! catalog.data || ( index >= 0 && selected.length === 1 ) }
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
					);
				} ) }
				{ ( expanded || available.some( ( model ) => ! model.recommended ) ) && (
					<div className={ styles.modelChoice }>
						<Button
							variant="inline-text"
							size="inline"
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

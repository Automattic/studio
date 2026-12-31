import { buildSettingsLink } from '@studio/common/lib/settings-link';
import {
	Button,
	type ButtonProps,
	Field,
	FieldContent,
	FieldDescription,
	FieldGroup,
	FieldLegend,
	FieldSet,
	FieldTitle,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Switch,
} from '@studio/ds';
import { ChevronRightIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';

import { createContext, useContext, useId } from 'react';
import { CopyButton } from '@/features/clipboard';
import { findSettingId } from '@/data/settings-sections';
import { SettingsLinkContext } from '@/features/settings/settings-dialog/context';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

/** A card of setting rows, with an optional heading above it. */
export function SettingsGroup( {
	title,
	settingId,
	showCopyLink = false,
	description,
	children,
}: {
	title: string;
	settingId?: string;
	showCopyLink?: boolean;
	description?: ReactNode;
	children: ReactNode;
} ) {
	const linkable = useContext( SettingsLinkContext );
	const linkId = linkable && showCopyLink ? settingId : undefined;
	const titleId = useId();
	return (
		<FieldSet data-settings-target={ settingId } aria-labelledby={ linkId ? titleId : undefined }>
			<FieldLegend variant="label" className={ styles.groupLegend }>
				{ linkId ? (
					<span className={ styles.rowTitle }>
						<span id={ titleId }>{ title }</span>
						<SettingLinkButton id={ linkId } title={ title } />
					</span>
				) : (
					title
				) }
			</FieldLegend>
			{ description ? (
				<FieldDescription width="full" className={ styles.groupDescription }>
					{ description }
				</FieldDescription>
			) : null }
			<FieldGroup variant="settings" className={ styles.settingsGroup }>
				{ children }
			</FieldGroup>
		</FieldSet>
	);
}

type ControlProps = { 'aria-describedby'?: string; 'aria-invalid'?: true };

// Points a row's control at the row's description or error.
const SettingsRowContext = createContext< ControlProps >( {} );

/** A setting: its name and description on the left, its control on the right. */
export function SettingsRow( {
	title,
	clampTitle = false,
	titleAction,
	showCopyLink = true,
	settingId,
	icon,
	badge,
	wrapBadge = false,
	description,
	additionalContent,
	error,
	stacked = false,
	children,
}: {
	title: string;
	// Cuts a long title, like a chat prompt, to two lines, with all of it in a tooltip.
	clampTitle?: boolean;
	titleAction?: ReactNode;
	showCopyLink?: boolean;
	settingId?: string;
	// Shown before the title and description, like an app's logo.
	icon?: ReactNode;
	// Shown next to the title, like a "Connected" status.
	badge?: ReactNode;
	// Lets the badge drop to its own line when it does not fit beside the title, so a long
	// title keeps the full width.
	wrapBadge?: boolean;
	description?: ReactNode;
	// Shown under the description, like a link to a related section.
	additionalContent?: ReactNode;
	// Shown in place of the description.
	error?: string;
	// Puts the control on its own line, for wide controls.
	stacked?: boolean;
	// SettingsToggle and SettingsSelect find the row's description themselves;
	// other controls take it from a function child.
	children?: ReactNode | ( ( control: ControlProps ) => ReactNode );
} ) {
	const linkable = useContext( SettingsLinkContext );
	const id = settingId ?? findSettingId( title, linkable ? 'studio' : 'site' );
	const linkId = linkable && showCopyLink ? id : undefined;
	const rowId = useId();
	const hasDescription = !! ( description || additionalContent || error );
	const control: ControlProps = {
		'aria-describedby': hasDescription ? `${ rowId }-description` : undefined,
		'aria-invalid': error ? true : undefined,
	};
	const content = typeof children === 'function' ? children( control ) : children;
	const fieldTitle = (
		<FieldTitle
			id={ `${ rowId }-title` }
			className={ clampTitle ? styles.clampedTitle : undefined }
			title={ clampTitle ? title : undefined }
		>
			{ title }
		</FieldTitle>
	);
	const fieldContent = (
		<FieldContent className={ styles.rowContent }>
			{ linkId || badge || titleAction ? (
				<div className={ styles.rowTitle } data-wrap={ wrapBadge || undefined }>
					{ fieldTitle }
					{ badge }
					{ linkId ? <SettingLinkButton id={ linkId } title={ title } /> : null }
					{ titleAction && <div className={ styles.titleAction }>{ titleAction }</div> }
				</div>
			) : (
				fieldTitle
			) }
			{ hasDescription ? (
				<FieldDescription
					id={ `${ rowId }-description` }
					className={ styles.rowDescription }
					width={ content ? 'default' : 'full' }
					error={ error }
					additionalContent={ additionalContent }
				>
					{ description }
				</FieldDescription>
			) : null }
		</FieldContent>
	);
	return (
		<Field
			orientation={ stacked || ! content ? 'vertical' : 'horizontal' }
			className={ styles.settingsRow }
			aria-labelledby={ `${ rowId }-title` }
			data-settings-row
			data-setting-id={ id }
		>
			{ icon ? (
				<div className={ styles.rowLead }>
					<div className={ styles.rowIcon }>{ icon }</div>
					{ fieldContent }
				</div>
			) : (
				fieldContent
			) }
			{ content ? (
				<div className={ styles.settingsControl } data-settings-control>
					<SettingsRowContext.Provider value={ control }>{ content }</SettingsRowContext.Provider>
				</div>
			) : null }
		</Field>
	);
}

// Copies a wp-studio:// link that opens Settings on this setting.
function SettingLinkButton( { id, title }: { id: string; title: string } ) {
	return (
		<CopyButton
			appLink={ buildSettingsLink( id ) }
			size="compact"
			variant="inline-text"
			className={ styles.linkButton }
			label={ sprintf(
				/* translators: %s: a setting's name. */
				__( 'Copy link to %s' ),
				title
			) }
		/>
	);
}

/** A link to a related section, under a setting's description. */
export function SettingsSectionLink( { children, ...props }: ButtonProps ) {
	return (
		<Button variant="inline-link" size="inline" { ...props }>
			{ children }
			<ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
		</Button>
	);
}

export function SettingsToggle( {
	label,
	checked,
	disabled,
	onChange,
}: {
	label: string;
	checked: boolean;
	disabled?: boolean;
	onChange: ( checked: boolean ) => void;
} ) {
	const control = useContext( SettingsRowContext );
	return (
		<Switch
			{ ...control }
			aria-label={ label }
			checked={ checked }
			disabled={ disabled }
			onCheckedChange={ ( next ) => onChange( next ) }
		/>
	);
}

export function SettingsSelect< TValue extends string >( {
	label,
	id,
	'aria-describedby': describedBy,
	value,
	options,
	variant,
	placeholder,
	disabled,
	wrapLabel = false,
	onChange,
}: {
	id?: string;
	'aria-describedby'?: string;
	value: TValue | null;
	options: Array< { value: TValue; label: string; icon?: ReactNode; description?: string } >;
	variant?: ComponentProps< typeof SelectTrigger >[ 'variant' ];
	placeholder?: string;
	disabled?: boolean;
	wrapLabel?: boolean;
	onChange: ( value: TValue ) => void;
} & ( { label: string } | { label?: never; id: string } ) ) {
	const control = useContext( SettingsRowContext );
	const selected = options.find( ( option ) => option.value === value );
	const hasDescriptions = options.some( ( option ) => option.description );
	return (
		<Select
			items={ options }
			value={ selected?.value ?? null }
			disabled={ disabled }
			onValueChange={ ( next ) => {
				if ( next !== null ) {
					onChange( next );
				}
			} }
		>
			<SelectTrigger
				id={ id }
				aria-label={ label }
				variant={ variant }
				className={ wrapLabel ? styles.wrapSelectLabel : undefined }
				{ ...control }
				aria-describedby={ describedBy ?? control[ 'aria-describedby' ] }
			>
				<SelectValue
					placeholder={ placeholder }
					data-icon={ selected?.icon ? 'inline-start' : undefined }
				>
					{ selected?.icon ? (
						<>
							{ selected.icon }
							{ selected.label }
						</>
					) : undefined }
				</SelectValue>
			</SelectTrigger>
			<SelectContent
				align={ hasDescriptions ? 'end' : 'center' }
				alignItemWithTrigger={ ! hasDescriptions }
			>
				{ options.map( ( option ) => (
					<SelectItem
						key={ option.value }
						value={ option.value }
						label={ option.label }
						icon={ option.icon }
						description={ option.description }
						aria-label={ option.label }
						aria-description={ option.description }
					>
						{ option.label }
					</SelectItem>
				) ) }
			</SelectContent>
		</Select>
	);
}

// Loading, or a failed load with Retry.
export function SettingsLoadState( {
	loadFailed,
	onRetry,
}: {
	loadFailed: boolean;
	onRetry: () => void;
} ) {
	return (
		<div className={ styles.state }>
			{ loadFailed ? (
				<>
					{ __( "Couldn't load your settings." ) }{ ' ' }
					<Button onClick={ onRetry }>{ __( 'Retry' ) }</Button>
				</>
			) : (
				__( 'Loading…' )
			) }
		</div>
	);
}

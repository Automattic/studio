import { Button, Menu } from '@studio/ds';
import { ChevronDownIcon } from '@studio/ds/icons';
import styles from './style.module.css';
import type { ComponentProps, ReactNode, Ref } from 'react';

export function PickerMenu( {
	label,
	menuLabel,
	valueLabel,
	details = valueLabel,
	disabled,
	anchor,
	open,
	onOpenChange,
	triggerRef,
	finalFocus,
	valueDetail,
	valueIcon,
	children,
}: {
	label: string;
	menuLabel: string;
	valueLabel: string;
	details?: string;
	disabled?: boolean;
	anchor: HTMLElement | null;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	triggerRef?: Ref< HTMLButtonElement >;
	finalFocus?: ComponentProps< typeof Menu.Popup >[ 'finalFocus' ];
	valueDetail?: ReactNode;
	valueIcon?: ReactNode;
	children: ReactNode;
} ) {
	// The gallery moves the mounted composer into its dialog without changing
	// its React ancestors. Use the dialog portal so menus stay above the backdrop.
	const container =
		anchor?.closest( '[data-slot="dialog-content"]' )?.parentElement ?? anchor?.ownerDocument.body;
	return (
		<Menu.Root modal={ false } open={ open } onOpenChange={ onOpenChange }>
			<Menu.Trigger
				render={
					<Button
						variant="ghost"
						ref={ triggerRef }
						aria-label={ label }
						aria-description={ details }
						title={ details }
						disabled={ disabled }
					/>
				}
			>
				{ valueIcon }
				<span>{ valueLabel }</span>
				{ valueDetail }
				<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
			</Menu.Trigger>
			<Menu.Popup
				side="top"
				align="start"
				container={ container }
				className={ styles.modelMenu }
				finalFocus={ finalFocus }
				aria-label={ menuLabel }
			>
				{ children }
			</Menu.Popup>
		</Menu.Root>
	);
}

export function PickerOptions( {
	options,
	value,
	onChange,
	...menu
}: Omit< ComponentProps< typeof PickerMenu >, 'children' | 'valueLabel' > & {
	options: { id: string; name: string; icon?: ReactNode }[];
	value: string;
	onChange?: ( id: string ) => void;
} ) {
	const selected = options.find( ( option ) => option.id === value );
	return (
		<PickerMenu { ...menu } valueLabel={ selected?.name ?? value } valueIcon={ selected?.icon }>
			<Menu.RadioGroup
				value={ value }
				onValueChange={ ( id ) => {
					if ( id !== value ) onChange?.( id );
				} }
			>
				{ options.map( ( option ) => (
					<Menu.RadioItem
						key={ option.id }
						value={ option.id }
						data-has-icon={ !! option.icon || undefined }
					>
						{ option.icon }
						<span className={ styles.modelLabel }>{ option.name }</span>
					</Menu.RadioItem>
				) ) }
			</Menu.RadioGroup>
		</PickerMenu>
	);
}

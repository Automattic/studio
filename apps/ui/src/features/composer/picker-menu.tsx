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
	children: ReactNode;
} ) {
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
				<span>{ valueLabel }</span>
				{ valueDetail }
				<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
			</Menu.Trigger>
			<Menu.Popup
				side="top"
				align="start"
				container={ anchor?.ownerDocument.body }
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
	options: { id: string; name: string }[];
	value: string;
	onChange?: ( id: string ) => void;
} ) {
	return (
		<PickerMenu
			{ ...menu }
			valueLabel={ options.find( ( option ) => option.id === value )?.name ?? value }
		>
			<Menu.RadioGroup
				value={ value }
				onValueChange={ ( id ) => {
					if ( id !== value ) onChange?.( id );
				} }
			>
				{ options.map( ( option ) => (
					<Menu.RadioItem key={ option.id } value={ option.id }>
						<span className={ styles.modelLabel }>{ option.name }</span>
					</Menu.RadioItem>
				) ) }
			</Menu.RadioGroup>
		</PickerMenu>
	);
}

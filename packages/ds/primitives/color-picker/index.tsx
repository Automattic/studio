import { __ } from '@wordpress/i18n';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { PencilIcon } from '../../icons';
import { IconButton } from '../button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '../input-group';
import * as Popover from '../popover';
import styles from './style.module.css';

// Loaded when the picker opens. react-aria watches every CSS transition on the page from the moment
// it loads, and keeps elements in memory that are removed during one, such as a closing dialog.
const ColorPanel = lazy( () => import( './color-panel' ) );

interface ColorPickerProps {
	value: string;
	onValueChange: ( value: string ) => void;
	onValueCommitted: ( value: string ) => void;
	'aria-label'?: string;
	className?: string;
	disabled?: boolean;
}

/** An opaque hex field with a saturation/brightness and hue picker. */
export function ColorPicker( {
	value,
	onValueChange,
	onValueCommitted,
	'aria-label': label = __( 'Hex color' ),
	className,
	disabled = false,
}: ColorPickerProps ) {
	const [ color, setColor ] = useState( () => value.toLowerCase() );
	const [ hex, setHex ] = useState( value );
	const [ open, setOpen ] = useState( false );
	const triggerId = useId();
	const inputRef = useRef< HTMLInputElement >( null );
	const anchorRef = useRef< HTMLDivElement >( null );
	const colorRef = useRef( color );
	const restoreFocus = useRef( false );

	useEffect( () => {
		if ( disabled ) setOpen( false );
		if ( value.toLowerCase() !== colorRef.current ) {
			colorRef.current = value.toLowerCase();
			setColor( colorRef.current );
			setHex( value );
		}
	}, [ value, disabled ] );

	const preview = ( next: string, updateInput = true ) => {
		colorRef.current = next;
		setColor( next );
		if ( updateInput ) setHex( next );
		onValueChange( next );
	};
	const changeHex = ( text: string ) => {
		setHex( text );
		const normalized = ( text.startsWith( '#' ) ? text : '#' + text ).toLowerCase();
		if ( /^#[0-9a-f]{6}$/.test( normalized ) ) {
			preview( normalized, false );
			onValueCommitted( normalized );
		}
	};

	return (
		<Popover.Root
			triggerId={ triggerId }
			open={ open && ! disabled }
			modal={ false }
			onOpenChange={ ( nextOpen, details ) => {
				if (
					details.reason === 'trigger-press' &&
					details.trigger === inputRef.current &&
					! nextOpen
				) {
					details.cancel();
					return;
				}
				restoreFocus.current = details.reason === 'escape-key';
				if ( ! nextOpen ) {
					setHex( colorRef.current );
				}
				setOpen( nextOpen );
			} }
		>
			<InputGroup ref={ anchorRef } className={ className }>
				<Popover.Trigger
					id={ triggerId }
					nativeButton={ false }
					role="textbox"
					disabled={ disabled }
					render={
						<InputGroupInput
							ref={ inputRef }
							aria-label={ label }
							placeholder="#hex"
							value={ hex }
							disabled={ disabled }
							autoComplete="off"
							spellCheck={ false }
							onPointerDown={ () => {
								restoreFocus.current = false;
								setOpen( true );
							} }
							onFocus={ () => {
								if ( restoreFocus.current ) {
									restoreFocus.current = false;
									return;
								}
								setOpen( true );
							} }
							onChange={ ( event ) => changeHex( event.target.value ) }
							onBlur={ () => {
								restoreFocus.current = false;
								setHex( colorRef.current );
							} }
						/>
					}
				/>
				<InputGroupAddon align="inline-end">
					<Popover.Trigger
						disabled={ disabled }
						render={
							<IconButton
								className={ styles.swatchButton }
								style={ {
									color: `contrast-color(${ color })`,
								} }
								label={ __( 'Choose color' ) }
								size="compact"
								tooltip={ false }
								icon={
									<>
										<span
											aria-hidden="true"
											className={ styles.swatch }
											style={ { backgroundColor: color } }
										/>
										<PencilIcon aria-hidden="true" />
									</>
								}
							/>
						}
					/>
				</InputGroupAddon>
			</InputGroup>
			<Popover.Popup
				anchor={ anchorRef }
				align="end"
				instant
				initialFocus={ false }
				finalFocus={ () => ( restoreFocus.current ? inputRef.current : false ) }
				aria-label={ __( 'Color picker' ) }
				className={ styles.picker }
			>
				<Suspense fallback={ <div className={ styles.loading } /> }>
					<ColorPanel
						value={ color }
						onValueChange={ ( next ) => preview( next ) }
						onValueCommitted={ onValueCommitted }
					/>
				</Suspense>
			</Popover.Popup>
		</Popover.Root>
	);
}

import { __ } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { ColorArea, ColorThumb, parseColor } from 'react-aria-components/ColorArea';
import { ColorSlider, SliderTrack } from 'react-aria-components/ColorSlider';
import styles from './style.module.css';
import type { Color } from 'react-aria-components/ColorArea';

const toHsb = ( hex: string ) => parseColor( hex ).toFormat( 'hsb' );
const toHex = ( color: Color ) => color.toString( 'hex' ).toLowerCase();

/** The saturation/brightness area and hue slider. `value` is a six-digit hex color. */
export default function ColorPanel( {
	value,
	onValueChange,
	onValueCommitted,
}: {
	value: string;
	onValueChange: ( value: string ) => void;
	onValueCommitted: ( value: string ) => void;
} ) {
	const [ color, setColor ] = useState( () => toHsb( value ) );
	const colorRef = useRef( color );

	useEffect( () => {
		// Keep the chosen hue when a gray or black preview is echoed back as hex.
		if ( value !== toHex( colorRef.current ) ) {
			colorRef.current = toHsb( value );
			setColor( colorRef.current );
		}
	}, [ value ] );

	const preview = ( next: Color ) => {
		colorRef.current = next;
		setColor( next );
		onValueChange( toHex( next ) );
	};
	const commit = ( next: Color ) => onValueCommitted( toHex( next ) );

	return (
		<>
			<ColorArea
				aria-label={ __( 'Saturation and brightness' ) }
				colorSpace="hsb"
				xChannel="saturation"
				yChannel="brightness"
				value={ color }
				onChange={ preview }
				onChangeEnd={ commit }
				className={ styles.area }
			>
				<ColorThumb className={ styles.thumb } />
			</ColorArea>
			<ColorSlider
				aria-label={ __( 'Hue' ) }
				colorSpace="hsb"
				channel="hue"
				value={ color }
				onChange={ preview }
				onChangeEnd={ commit }
			>
				<SliderTrack className={ styles.hueTrack }>
					<ColorThumb className={ styles.thumb } />
				</SliderTrack>
			</ColorSlider>
		</>
	);
}

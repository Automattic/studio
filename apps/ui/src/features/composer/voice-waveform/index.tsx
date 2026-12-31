import { useReducedMotion } from '@studio/ds/hooks';
import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';
import styles from './style.module.css';

// Enough bars for the widest composer; a narrower one cuts off the oldest.
const BARS = 300;
const PITCH = 4;
const WIDTH = BARS * PITCH;
const HEIGHT = 20;
const MAX_BAR = 16;
const BAR_MS = 60;
const REDUCED_MOTION_BAR_MS = 240;

/**
 * The sound of a recording as it comes in: the newest bar at the end, older ones moving back.
 * `className` positions it.
 */
export function VoiceWaveform( {
	getLevel,
	className,
}: {
	getLevel: () => number;
	className?: string;
} ) {
	const reducedMotion = useReducedMotion();
	const path = useRef< SVGPathElement >( null );
	useEffect( () => {
		const barMs = reducedMotion ? REDUCED_MOTION_BAR_MS : BAR_MS;
		const levels = new Array< number >( BARS + 1 ).fill( 0 );
		let peak = 0;
		let barStart = performance.now();
		const drawBars = () =>
			path.current?.setAttribute(
				'd',
				levels
					.map( ( level, index ) => {
						const length = level * MAX_BAR;
						return `M${ ( index + 0.5 ) * PITCH } ${ ( HEIGHT - length ) / 2 }v${ length }`;
					} )
					.join( '' )
			);
		const draw = ( now: number ) => {
			peak = Math.max( peak, getLevel() );
			const passed = Math.floor( ( now - barStart ) / barMs );
			if ( passed > 0 ) {
				// More than one when the window was hidden.
				const added = new Array< number >( Math.min( passed, levels.length ) ).fill( peak );
				levels.splice( 0, added.length );
				levels.push( ...added );
				barStart += passed * barMs;
				peak = 0;
				drawBars();
			}
			if ( path.current && ! reducedMotion ) {
				const offset = ( ( now - barStart ) / barMs ) * PITCH;
				path.current.style.transform = `translateX(${ -offset }px)`;
			}
			frame = requestAnimationFrame( draw );
		};
		drawBars();
		let frame = requestAnimationFrame( draw );
		return () => cancelAnimationFrame( frame );
	}, [ getLevel, reducedMotion ] );
	return (
		<div className={ clsx( styles.root, className ) } aria-hidden="true">
			<svg width={ WIDTH } height={ HEIGHT } className={ styles.bars }>
				<path ref={ path } />
			</svg>
		</div>
	);
}

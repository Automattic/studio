import { useReducedMotion } from '@studio/ds/hooks';
import { MicLevelIcon } from '@studio/ds/icons';
import { useEffect, useState } from 'react';

type Levels = readonly [ number, number, number ];

const STILL: Levels = [ 0.5, 0.8, 0.5 ];
// How much of the last level is left after a frame, so the bars fall slower than they rise.
const FALL = 0.88;
// The outer bars follow the middle one by this many frames.
const DELAY = 4;

/** The microphone while it records: its bars move with the sound. */
export function RecordingIcon( { getLevel }: { getLevel: () => number } ) {
	const reducedMotion = useReducedMotion();
	const [ levels, setLevels ] = useState< Levels >( [ 0, 0, 0 ] );
	useEffect( () => {
		if ( reducedMotion ) {
			return;
		}
		const recent = new Array< number >( DELAY * 2 + 1 ).fill( 0 );
		const draw = () => {
			recent.unshift( Math.max( getLevel(), recent[ 0 ] * FALL ) );
			recent.pop();
			setLevels( [ recent[ DELAY ], recent[ 0 ], recent[ DELAY * 2 ] ] );
			frame = requestAnimationFrame( draw );
		};
		let frame = requestAnimationFrame( draw );
		return () => cancelAnimationFrame( frame );
	}, [ getLevel, reducedMotion ] );
	return <MicLevelIcon levels={ reducedMotion ? STILL : levels } />;
}

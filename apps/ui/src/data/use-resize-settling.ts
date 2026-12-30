import { getMotionDuration } from '@studio/ds/theme';
import { useEffect, useState } from 'react';

// Enable the transition on the release render itself. A subsequent toggle
// or a new drag must immediately take over, even mid-settle.
export function useResizeSettling( resizing: boolean, layout: string ) {
	const [ previous, setPrevious ] = useState( { resizing, layout } );
	const [ settling, setSettling ] = useState( false );
	if ( previous.resizing !== resizing || previous.layout !== layout ) {
		setPrevious( { resizing, layout } );
		setSettling( previous.resizing && ! resizing );
	}
	useEffect( () => {
		if ( ! settling ) return;
		const timer = window.setTimeout( () => setSettling( false ), getMotionDuration( 'layout' ) );
		return () => window.clearTimeout( timer );
	}, [ settling ] );
	return settling;
}

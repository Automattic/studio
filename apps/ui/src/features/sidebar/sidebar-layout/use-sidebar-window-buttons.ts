import { useLayoutEffect } from 'react';
import { useConnector } from '@/data/core';

export function useSidebarWindowButtons( fullscreen: boolean ) {
	const connector = useConnector();
	const setButtons = connector.reservesTrafficLightSpace
		? connector.setTrafficLightState
		: undefined;

	useLayoutEffect( () => {
		if ( ! setButtons ) return;
		// Recenter the native controls on zoom and when macOS returns the title bar to us.
		const update = () => void setButtons( true );
		update();
		window.addEventListener( 'resize', update );
		return () => window.removeEventListener( 'resize', update );
	}, [ setButtons, fullscreen ] );

	useLayoutEffect(
		() => () => {
			void setButtons?.( false );
		},
		[ setButtons ]
	);
}

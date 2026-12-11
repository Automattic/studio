import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { revealSite, toggleRevealedSite } from './sidebar-collections';

// Sites whose chats show under their row. Opening a site unfolds it (and,
// unless the user turned it off, folds the others); clicking the open site
// again folds it.
export function useRevealedSites(
	activeSiteKey: string | undefined,
	autoCollapse: boolean,
	autoReveal: boolean
) {
	const [ revealed, setRevealed ] = useState< ReadonlySet< string > >(
		() => new Set( activeSiteKey && autoReveal ? [ activeSiteKey ] : [] )
	);
	const reveal = ( siteId: string ) => {
		setRevealed( ( current ) =>
			current.has( siteId ) ? current : revealSite( current, siteId, autoCollapse )
		);
	};
	const revealActive = useEffectEvent( ( siteId: string ) => {
		if ( autoReveal ) reveal( siteId );
	} );
	useEffect( () => {
		if ( activeSiteKey ) {
			revealActive( activeSiteKey );
		}
	}, [ activeSiteKey ] );
	const collapseAll = useCallback( () => setRevealed( new Set() ), [] );
	const fold = ( siteIds: string[] ) =>
		setRevealed(
			( current ) => new Set( [ ...current ].filter( ( id ) => ! siteIds.includes( id ) ) )
		);
	const active = useRef( activeSiteKey );
	useEffect( () => {
		active.current = activeSiteKey;
	} );
	const toggle = useCallback(
		( siteId: string ) =>
			setRevealed( ( current ) =>
				toggleRevealedSite( current, siteId, active.current, autoCollapse )
			),
		[ autoCollapse ]
	);
	return { revealed, reveal, collapseAll, fold, toggle };
}

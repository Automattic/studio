import { useCallback, useEffect, useRef, useState } from 'react';
import { revealSite, toggleRevealedSite } from './sidebar-collections';

// Restore the initial site once its chats load. After that, only explicit
// sidebar actions change which sites are unfolded.
export function useRevealedSites(
	activeSiteKey: string | undefined,
	autoCollapse: boolean,
	restoreInitialSite: boolean
) {
	const [ revealed, setRevealed ] = useState< ReadonlySet< string > >( () => new Set() );
	const [ initialized, setInitialized ] = useState( false );
	if ( ! initialized && ( activeSiteKey || ! restoreInitialSite ) ) {
		setInitialized( true );
		if ( activeSiteKey && restoreInitialSite ) setRevealed( new Set( [ activeSiteKey ] ) );
	}
	const reveal = ( siteId: string ) => {
		setRevealed( ( current ) =>
			current.has( siteId ) ? current : revealSite( current, siteId, autoCollapse )
		);
	};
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
		( siteId: string ) => {
			setInitialized( true );
			setRevealed( ( current ) =>
				toggleRevealedSite( current, siteId, active.current, autoCollapse )
			);
		},
		[ autoCollapse ]
	);
	return { revealed, reveal, collapseAll, fold, toggle };
}

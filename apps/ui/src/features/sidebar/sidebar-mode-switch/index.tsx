import { Tabs, TabsList, TabsScopeIndicator, TabsTrigger } from '@studio/ds';
import { __, _x } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useEffect, useEffectEvent, useRef } from 'react';
import { isLiveSiteId, useLiveMode } from '@/data/queries/use-live-sites';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import styles from './style.module.css';
import type { SidebarMode } from '@studio/common/lib/user-settings/preferences';

// Switches the sidebar between the local sites and the remote ones a chat works on directly: in
// the sidebar's header, or atop the list of a flyout sidebar, which has none.
export function SidebarModeSwitch( { placement = 'header' }: { placement?: 'header' | 'panel' } ) {
	const { available, live } = useLiveMode();
	const { save } = useSidebarPreferences();
	if ( ! available ) return null;
	return (
		<Tabs
			className={ clsx( styles.root, placement === 'panel' && styles.panel ) }
			value={ live ? 'live' : 'local' }
			onValueChange={ ( sidebarMode: SidebarMode ) => save( { sidebarMode } ) }
		>
			<TabsList variant="scope" aria-label={ __( 'Sites to show' ) } className={ styles.list }>
				<TabsTrigger value="local" className={ styles.trigger }>
					{ _x( 'Local', 'sidebar switch to the sites on this computer; keep it one short word' ) }
				</TabsTrigger>
				<TabsTrigger value="live" className={ styles.trigger }>
					{ _x(
						'Live',
						'sidebar switch to the sites on the hosting account; keep it one short word'
					) }
				</TabsTrigger>
				<TabsScopeIndicator />
			</TabsList>
		</Tabs>
	);
}

// Opening a site of the other side, as going back or forward does, switches the sidebar to it.
// Only a change of site does: the switch still changes the list while a chat stays open, and the
// site the app opens on leaves the sidebar as the user left it.
export function useSidebarModeFollowsSite( siteId: string | undefined ) {
	const { live } = useLiveMode();
	const { save } = useSidebarPreferences();
	const previous = useRef( siteId );
	const follow = useEffectEvent( ( id: string ) => {
		if ( isLiveSiteId( id ) !== live ) {
			save( { sidebarMode: isLiveSiteId( id ) ? 'live' : 'local' } );
		}
	} );
	useEffect( () => {
		if ( ! siteId || siteId === previous.current ) return;
		const changed = previous.current !== undefined;
		previous.current = siteId;
		if ( changed ) follow( siteId );
	}, [ siteId ] );
}

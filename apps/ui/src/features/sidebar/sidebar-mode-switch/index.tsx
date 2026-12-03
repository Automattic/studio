import {
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsTrigger,
	Tooltip,
	TooltipTrigger,
	TooltipContent,
} from '@studio/ds';
import { StrokeIcon } from '@studio/ds/icons';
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
	const localLabel = _x(
		'Local',
		'sidebar switch to the sites on this computer; keep it one short word'
	);
	const liveLabel = _x(
		'Live',
		'sidebar switch to the sites on the hosting account; keep it one short word'
	);
	return (
		<Tabs
			className={ clsx( styles.root, placement === 'panel' && styles.panel ) }
			value={ live ? 'live' : 'local' }
			onValueChange={ ( sidebarMode: SidebarMode ) => save( { sidebarMode } ) }
		>
			<TabsList variant="scope" aria-label={ __( 'Sites to show' ) } className={ styles.list }>
				<Tooltip>
					<TooltipTrigger
						render={
							<TabsTrigger value="local" className={ styles.trigger } aria-label={ localLabel } />
						}
					>
						<StrokeIcon>
							<path
								vectorEffect="non-scaling-stroke"
								d="M20.054 15.9871H3.94604M18 5C18.5305 5 19.0392 5.21071 19.4142 5.58579C19.7893 5.96086 20 6.46957 20 7V15.526C19.9999 15.8374 20.0725 16.1446 20.212 16.423L21.28 18.55C21.3571 18.703 21.3936 18.8732 21.386 19.0444C21.3784 19.2155 21.327 19.3818 21.2366 19.5274C21.1463 19.6729 21.0201 19.7928 20.8701 19.8756C20.7201 19.9584 20.5513 20.0012 20.38 20H3.62002C3.44871 20.0012 3.27997 19.9584 3.12997 19.8756C2.97997 19.7928 2.85374 19.6729 2.7634 19.5274C2.67305 19.3818 2.62162 19.2155 2.61402 19.0444C2.60643 18.8732 2.64293 18.703 2.72002 18.55L3.78802 16.423C3.92756 16.1446 4.00016 15.8374 4.00002 15.526V7C4.00002 6.46957 4.21073 5.96086 4.58581 5.58579C4.96088 5.21071 5.46959 5 6.00002 5H18Z"
							/>
						</StrokeIcon>
					</TooltipTrigger>
					<TooltipContent side="bottom">{ __( 'Local sites on this computer' ) }</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger
						render={
							<TabsTrigger value="live" className={ styles.trigger } aria-label={ liveLabel } />
						}
					>
						<StrokeIcon>
							<path
								vectorEffect="non-scaling-stroke"
								d="M17.4999 19H8.99992C7.70178 18.9997 6.42931 18.6384 5.32469 17.9565C4.22008 17.2746 3.32684 16.2989 2.74479 15.1386C2.16274 13.9783 1.91481 12.679 2.02871 11.3858C2.14261 10.0927 2.61384 8.85671 3.38976 7.81598C4.16568 6.77526 5.21571 5.97079 6.42252 5.49249C7.62932 5.01418 8.94536 4.88087 10.2236 5.10747C11.5018 5.33406 12.6918 5.91162 13.6606 6.77561C14.6295 7.6396 15.339 8.75598 15.7099 10H17.4999C18.6934 10 19.838 10.4741 20.6819 11.318C21.5258 12.1619 21.9999 13.3065 21.9999 14.5C21.9999 15.6935 21.5258 16.8381 20.6819 17.682C19.838 18.5259 18.6934 19 17.4999 19Z"
							/>
						</StrokeIcon>
					</TooltipTrigger>
					<TooltipContent side="bottom">
						{ __( 'Live sites in your hosting account' ) }
					</TooltipContent>
				</Tooltip>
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

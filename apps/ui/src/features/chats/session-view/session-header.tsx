import { GlobeIcon } from '@studio/ds/icons';
import { clsx } from 'clsx';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useWindowControlsInset } from '@/data/host/use-window-controls-inset';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import { getSiteDisplayName } from '@/data/site-display-name';
import { LiveSiteMenu, SiteMenu, SiteHeaderSpace, useSiteHeader } from '@/features/sites';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { ReactNode } from 'react';

export function SessionHeader( {
	start,
	siteName,
	site,
	reserveSiteActions = true,
}: {
	start?: ReactNode;
	siteName?: string;
	site?: SiteDetails;
	reserveSiteActions?: boolean;
} ) {
	const sidebarCollapsed = useSidebarCollapsed();
	const reserveTrafficLightSpace = useTrafficLightSpace().start;
	const windowControlsInset = useWindowControlsInset( 'toolbar' );
	const { host } = useSiteHeader();
	const withSiteActions = !! site && host !== null;

	return (
		<header
			data-site-header
			className={ clsx(
				styles.header,
				withSiteActions && styles.headerWithSiteActions,
				sidebarCollapsed && reserveTrafficLightSpace && styles.headerSidebarCollapsed
			) }
			style={
				windowControlsInset > 0
					? { paddingRight: `calc(var(--band-inset) + ${ windowControlsInset }px)` }
					: undefined
			}
		>
			<div data-site-header-reserved className={ styles.headerLead }>
				{ start }
				{ site && isLiveSiteId( site.id ) ? <LiveSiteMenu site={ site } /> : null }
				{ site && ! isLiveSiteId( site.id ) ? <SiteMenu site={ site } /> : null }
				{ ! site && siteName ? (
					<>
						<GlobeIcon className={ styles.headerSiteIcon } />
						<span className={ styles.headerSite }>{ getSiteDisplayName( siteName ) }</span>
					</>
				) : null }
			</div>

			<span className={ styles.headerSpacer } aria-hidden="true" />
			{ withSiteActions && reserveSiteActions ? <SiteHeaderSpace /> : null }
		</header>
	);
}

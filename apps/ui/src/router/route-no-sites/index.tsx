import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
	Button,
	StudioIcon,
} from '@studio/ds';
import { createRoute, useNavigate, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useContext, useEffect, useRef } from 'react';
import { useConnector } from '@/data/core';
import appIcon from '../../../../studio/assets/studio-app-icon.ico';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useWelcomeOpen } from '@/data/queries/use-onboarding-completed';
import { useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import { StartPageContext, StartSiteContext } from '@/features/cloud';
import { StartComposer } from '@/features/composer';
import { HeaderSidebarToggle } from '@/features/sidebar';
import { PreviewParticles, useOpenAddSite } from '@/features/sites';
import { dashboardLayoutRoute } from '../layout-dashboard';
import styles from './style.module.css';

// The band above the empty workspace, keeping the sidebar toggle in reach
// when the sidebar is hidden or opens over the content on a small window.
function NoSitesHeader() {
	const { capabilities } = useConnector();
	const sidebarCollapsed = useSidebarCollapsed();
	const reserveTrafficLightSpace = useTrafficLightSpace().start;
	return (
		<header
			data-sidebar-flyout-header
			className={ clsx(
				styles.header,
				sidebarCollapsed && reserveTrafficLightSpace && styles.headerSidebarCollapsed
			) }
		>
			{ capabilities.guest ? (
				<span className={ styles.brand }>
					<img src={ appIcon } alt="" draggable={ false } />
					WordPress Studio
				</span>
			) : (
				<HeaderSidebarToggle />
			) }
		</header>
	);
}

// The workspace before the first site, or when the sites couldn't load. It
// offers Add site once, unless the welcome is showing (it opens Add site
// itself), and leaves for the sites when one appears, such as a site created
// in a terminal.
export function NoSites() {
	const page = useContext( StartPageContext );
	return (
		<>
			<NoSitesHeader />
			{ page ?? <NoSitesContent /> }
		</>
	);
}

function NoSitesContent() {
	const { local: sites, live } = useWorkspaceSiteLists();
	const navigate = useNavigate();
	const startSite = useContext( StartSiteContext );
	const openAddSite = useOpenAddSite();
	const welcome = useWelcomeOpen();
	const { addSite, settings } = useSearch( { strict: false } ) as {
		addSite?: string;
		settings?: string;
	};
	const hasSites = !! ( sites.data?.length || live.data?.length );
	const empty = sites.isSuccess && ! live.isPending && ! hasSites;
	const offered = useRef( false );
	useEffect( () => {
		if ( welcome ) offered.current = true;
		if ( ! startSite && empty && welcome === false && ! offered.current ) {
			offered.current = true;
			if ( ! addSite && ! settings ) {
				openAddSite();
			}
		}
	}, [ empty, welcome, addSite, settings, openAddSite, startSite ] );
	useEffect( () => {
		if ( hasSites && ! addSite ) {
			void navigate( { to: '/', search: true, replace: true } );
		}
	}, [ hasSites, addSite, navigate ] );
	if ( ( sites.isError || ( startSite && live.isError ) ) && ! hasSites ) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyDescription>{ __( 'Try loading your sites again.' ) }</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button
						loading={ sites.isFetching }
						onClick={ () =>
							live.isError && startSite ? window.location.reload() : sites.refetch()
						}
					>
						{ __( 'Try again' ) }
					</Button>
				</EmptyContent>
			</Empty>
		);
	}
	if ( startSite ) {
		return empty ? <StartComposer onSend={ startSite } /> : null;
	}
	return (
		<Empty className={ styles.workspace }>
			<div className={ styles.dots } aria-hidden="true">
				<PreviewParticles active />
			</div>
			<StudioIcon />
			<EmptyHeader>
				<EmptyTitle className={ styles.title }>{ __( 'Welcome to WordPress Studio' ) }</EmptyTitle>
			</EmptyHeader>
			<EmptyContent>
				<Button variant="accent" size="xl" data-add-first-site onClick={ () => openAddSite() }>
					{ __( 'Start here' ) }
				</Button>
			</EmptyContent>
		</Empty>
	);
}

export const noSitesRoute = createRoute( {
	getParentRoute: () => dashboardLayoutRoute,
	path: '/sites',
	component: NoSites,
} );

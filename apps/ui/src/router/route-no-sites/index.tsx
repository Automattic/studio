import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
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
import { useContext, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useWelcomeOpen } from '@/data/queries/use-onboarding-completed';
import { useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import { StartPageContext, StartSiteContext } from '@/features/cloud';
import { StartComposer } from '@/features/chats';
import { WorkspaceHeader } from '@/features/sidebar';
import {
	PreviewParticles,
	trackAddSiteEvent,
	useOpenAddSite,
	useTrackWhenVisible,
} from '@/features/sites';
import { dashboardLayoutRoute } from '../layout-dashboard';
import styles from './style.module.css';

// The workspace before the first site, or when the sites couldn't load. It
// offers Add site once, unless the welcome is showing (it opens Add site
// itself), and leaves for the sites when one appears, such as a site created
// in a terminal.
export function NoSites() {
	const page = useContext( StartPageContext );
	return (
		<>
			<WorkspaceHeader />
			{ page ?? <NoSitesContent /> }
		</>
	);
}

function NoSitesContent() {
	const connector = useConnector();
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
	const [ addSiteSeen, setAddSiteSeen ] = useState( !! addSite );
	useEffect( () => {
		if ( addSite ) setAddSiteSeen( true );
	}, [ addSite ] );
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
	const loadFailed = ( sites.isError || ( !! startSite && live.isError ) ) && ! hasSites;
	const startHereVisible = empty && ! startSite && welcome === false && ! addSite && addSiteSeen;
	useTrackWhenVisible(
		startHereVisible || ( loadFailed && welcome === false && ! addSite ),
		'no-sites',
		() => {
			trackAddSiteEvent( connector, TRACKS_EVENTS.NO_SITES_VIEWED );
		}
	);
	if ( loadFailed ) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyDescription>{ __( 'Try loading your sites again.' ) }</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button
						loading={ sites.isFetching }
						onClick={ () => {
							trackAddSiteEvent( connector, TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, {
								action: 'try_again',
							} );
							if ( live.isError && startSite ) window.location.reload();
							else void sites.refetch();
						} }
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
				<Button
					variant="accent"
					size="xl"
					data-add-first-site
					onClick={ () => {
						trackAddSiteEvent( connector, TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, {
							action: 'start_here',
						} );
						openAddSite();
					} }
				>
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

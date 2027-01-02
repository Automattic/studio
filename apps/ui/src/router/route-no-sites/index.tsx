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
import { useContext, useEffect, useState } from 'react';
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
	const [ offerSettled, setOfferSettled ] = useState( false );
	useEffect( () => {
		if ( offerSettled || startSite ) return;
		if ( addSite || settings || welcome ) {
			setOfferSettled( true );
		} else if ( empty && welcome === false ) {
			openAddSite( 'create', { entryPoint: 'auto_open' } );
		}
	}, [ empty, welcome, addSite, settings, openAddSite, startSite, offerSettled ] );
	useEffect( () => {
		if ( hasSites && ! addSite ) {
			void navigate( { to: '/', search: true, replace: true } );
		}
	}, [ hasSites, addSite, navigate ] );
	const [ retrying, setRetrying ] = useState( false );
	const loadFailed =
		( retrying || sites.isError || ( !! startSite && live.isError ) ) && ! hasSites;
	const screen = loadFailed ? 'error' : 'start_here';
	const visible =
		! settings &&
		! addSite &&
		! welcome &&
		( loadFailed || ( empty && ! startSite && offerSettled && welcome === false ) );
	useTrackWhenVisible( visible, screen, () => {
		trackAddSiteEvent( connector, TRACKS_EVENTS.NO_SITES_VIEWED, { screen } );
	} );
	if ( loadFailed ) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyDescription>{ __( 'Try loading your sites again.' ) }</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button
						loading={ retrying || sites.isFetching }
						onClick={ () => {
							trackAddSiteEvent( connector, TRACKS_EVENTS.NO_SITES_ACTION_CLICKED, {
								action: 'try_again',
							} );
							setRetrying( true );
							const retry = live.isError && startSite ? live.retryFailed() : sites.refetch();
							void retry.finally( () => setRetrying( false ) );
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
				{ /* The Add site dialog covers and blurs the dots, so moving them only costs CPU. */ }
				<PreviewParticles active={ ! addSite } />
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
						openAddSite( 'create', { entryPoint: 'start_here' } );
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

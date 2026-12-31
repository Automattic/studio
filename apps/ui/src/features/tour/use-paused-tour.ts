import { replaceOpenDialogs } from '@studio/ds';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useEffect, useEffectEvent } from 'react';
import { clearToast, toast } from '@/data/app-messages';
import { useUpdateTourProgress } from '@/data/queries/use-tour-progress';
import { abandonTour, useTourTracking } from '@/data/tour-analytics';
import { createPendingSlot } from '@/lib/pending-slot';
import { useConnector, type TourProgress, type SiteDetails } from '@/data/core';

export const pendingTourGallery = createPendingSlot< { blueprint?: string } >();
const NOTICE_ID = 'tour-paused';

export function usePausedTourNotice(
	progress: TourProgress | undefined,
	sites: SiteDetails[] | undefined
) {
	const connector = useConnector();
	const paused = progress?.pause;
	const step = progress?.step;
	const navigate = useNavigate();
	const params = useParams( { strict: false } );
	const search = useSearch( { strict: false } );
	const { mutateAsync: updateProgress } = useUpdateTourProgress();
	const track = useTourTracking(
		step === 'create' && paused?.blueprint
			? 'create-blueprint'
			: step === 'create' && progress?.gallery
			? 'create-design'
			: step,
		false
	);

	const continueFromNotice = useEffectEvent( () => {
		if ( ! paused || ! sites ) return;
		const siteId = sites.find( ( site ) => site.id === paused.siteId )?.id ?? sites[ 0 ]?.id;
		const create = step === 'create' || ! siteId;
		const sameGallery =
			create &&
			search.addSite === 'create' &&
			! search.settings &&
			! search.welcome &&
			! search.feedback &&
			params.siteId === paused.siteId &&
			params.sessionId === paused.sessionId;
		const resume = async () => {
			if ( ! sameGallery ) {
				const resumeSearch = create ? { addSite: 'create' as const } : {};
				if ( paused.sessionId && siteId && siteId === paused.siteId ) {
					await navigate( {
						to: '/sessions/$sessionId',
						params: { sessionId: paused.sessionId },
						search: resumeSearch,
					} );
				} else if ( siteId && ( paused.siteId || params.siteId || create ) ) {
					await navigate( { to: '/sites/$siteId/new', params: { siteId }, search: resumeSearch } );
				} else if ( create ) {
					await navigate( { to: '/sites', search: resumeSearch } );
				}
			}
			if ( create ) pendingTourGallery.set( { blueprint: paused.blueprint } );
			await updateProgress( {
				pause: null,
				...( ! siteId ? { step: 'create' as const } : {} ),
			} );
			track( 'resume', 'resumed' );
		};
		const run = () =>
			void resume().catch( () =>
				toast.error( __( 'Could not continue the tour. Please try again.' ) )
			);
		if ( sameGallery ) run();
		else replaceOpenDialogs( run );
	} );
	const sitesLoaded = sites !== undefined;
	useEffect( () => {
		if ( ! paused || ! sitesLoaded ) return;
		toast.info( __( 'Tour paused' ), {
			id: NOTICE_ID,
			icon: 'map',
			durationMs: 0,
			onDismiss: () => abandonTour( connector ),
			action: {
				label: __( 'Continue' ),
				onClick: () => continueFromNotice(),
				dismissOnSuccess: false,
			},
		} );
		return () => clearToast( NOTICE_ID );
	}, [ connector, paused, sitesLoaded ] );
}

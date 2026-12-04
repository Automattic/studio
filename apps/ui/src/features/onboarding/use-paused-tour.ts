import { replaceOpenDialogs } from '@studio/ds';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useEffect, useEffectEvent } from 'react';
import { dismissToast, toast } from '@/data/app-messages';
import { useSetOnboardingHints } from '@/data/queries/use-onboarding-hints';
import { useTourTracking } from '@/data/tour-analytics';
import { createPendingSlot } from '@/lib/pending-slot';
import type { OnboardingHintsState, SiteDetails } from '@/data/core';

export const pendingTourGallery = createPendingSlot< { blueprint?: string } >();
const NOTICE_ID = 'walkthrough-paused';

export function usePausedTourNotice(
	hints: OnboardingHintsState | undefined,
	sites: SiteDetails[] | undefined
) {
	const paused = hints?.walkthroughPause;
	const step = hints?.walkthroughStep;
	const navigate = useNavigate();
	const params = useParams( { strict: false } );
	const search = useSearch( { strict: false } );
	const { mutateAsync: setHints } = useSetOnboardingHints();
	const track = useTourTracking(
		step === 'create' && paused?.blueprint
			? 'create-blueprint'
			: step === 'create' && hints?.walkthroughGallery
			? 'create-design'
			: step ?? 'unknown',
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
			await setHints( {
				walkthroughPause: null,
				...( ! siteId ? { walkthroughStep: 'create' as const } : {} ),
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
			action: {
				label: __( 'Continue' ),
				onClick: () => continueFromNotice(),
				dismissOnSuccess: false,
			},
		} );
		return () => dismissToast( NOTICE_ID );
	}, [ paused, sitesLoaded ] );
}

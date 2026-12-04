import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useConnector } from '@/data/core';
import { useUpdateTourProgress } from '@/data/queries/use-tour-progress';
import { useSites } from '@/data/queries/use-sites';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { restartTourTracking } from '@/data/tour-analytics';

export const TOUR_REPLAY_EVENT = 'studio:tour-replay';

export function useReplayTour() {
	const navigate = useNavigate();
	const connector = useConnector();
	const { data: sites } = useSites();
	const { mutateAsync: updateProgress, isPending } = useUpdateTourProgress();
	const preview = useOptionalSessionPreviewUI();
	const siteId = sites?.find( ( site ) => site.id === preview?.siteId )?.id ?? sites?.[ 0 ]?.id;

	return useCallback( async () => {
		if ( ! sites || isPending ) return;
		await updateProgress( {
			step: siteId ? 'intro' : 'create',
			pause: null,
			gallery: null,
		} );
		restartTourTracking( connector );
		window.dispatchEvent( new Event( TOUR_REPLAY_EVENT ) );
		if ( siteId ) {
			await navigate( { to: '/sites/$siteId/new', params: { siteId }, search: {} } );
		} else {
			await navigate( { to: '/sites', search: { addSite: 'create' } } );
		}
	}, [ connector, sites, siteId, isPending, updateProgress, navigate ] );
}

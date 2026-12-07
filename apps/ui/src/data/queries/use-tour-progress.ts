import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import type { TourProgress } from '@/data/core';

const TOUR_PROGRESS_QUERY_KEY = [ 'tour-progress' ] as const;

export function useTourProgress() {
	const connector = useConnector();
	return useQuery( {
		queryKey: TOUR_PROGRESS_QUERY_KEY,
		queryFn: () => connector.getTourProgress(),
		enabled: connector.capabilities.interactiveTour === true,
		meta: { persist: false },
	} );
}

export function useUpdateTourProgress() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( partial: TourProgress ) => connector.updateTourProgress( partial ),
		onSettled: () => queryClient.invalidateQueries( { queryKey: TOUR_PROGRESS_QUERY_KEY } ),
		onMutate: async ( partial ) => {
			await queryClient.cancelQueries( { queryKey: TOUR_PROGRESS_QUERY_KEY } );
			queryClient.setQueryData(
				TOUR_PROGRESS_QUERY_KEY,
				( current: TourProgress | undefined ) => ( { ...( current ?? {} ), ...partial } )
			);
		},
	} );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { listMicrophones } from '@/data/host/microphones';

const MICROPHONES_QUERY_KEY = [ 'microphones' ];

/** The microphones connected to this computer, kept up to date as they come and go. */
export function useMicrophones() {
	const queryClient = useQueryClient();
	useEffect( () => {
		const { mediaDevices } = navigator;
		const refresh = () => void queryClient.invalidateQueries( { queryKey: MICROPHONES_QUERY_KEY } );
		mediaDevices.addEventListener( 'devicechange', refresh );
		return () => mediaDevices.removeEventListener( 'devicechange', refresh );
	}, [ queryClient ] );
	return useQuery( { queryKey: MICROPHONES_QUERY_KEY, queryFn: listMicrophones, staleTime: 0 } );
}

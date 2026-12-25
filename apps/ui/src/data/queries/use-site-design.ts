import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useConnector } from '@/data/core';
import type { SiteDesign, SiteDetails } from '@/data/core';
import type { DesignFix } from '@studio/design-md';

export const siteDesignQueryKey = ( siteId: string ) => [ 'site-design', siteId ] as const;

// `showing` is whether the design itself is on screen. It is re-read when it comes on screen, and
// only while there when the window regains focus: every read loads the whole site.
export function useSiteDesign( site: SiteDetails, { showing = false } = {} ) {
	const connector = useConnector();

	const query = useQuery< SiteDesign | null >( {
		queryKey: siteDesignQueryKey( site.id ),
		queryFn: () => connector.getSiteDesign( site.id ),
		enabled: site.running,
		retry: false,
		refetchOnWindowFocus: showing,
		meta: { persist: false },
	} );
	const { refetch } = query;
	const refresh = showing && site.running;
	useEffect( () => {
		if ( refresh ) void refetch( { cancelRefetch: false } );
	}, [ refresh, refetch ] );
	return query;
}

export function useFixSiteDesignDrift( siteId: string ) {
	const connector = useConnector();
	const queryClient = useQueryClient();

	return useMutation( {
		mutationFn: ( fixes: DesignFix[] ) => connector.fixSiteDesignDrift( siteId, fixes ),
		onSuccess: async ( design ) => {
			// A read started before the fix would bring the old values back.
			await queryClient.cancelQueries( { queryKey: siteDesignQueryKey( siteId ) } );
			queryClient.setQueryData( siteDesignQueryKey( siteId ), design );
		},
	} );
}

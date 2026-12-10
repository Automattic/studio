import { SITE_THUMBNAIL_VIEWPORT } from '@studio/common/constants';
import { isSitePreviewPath } from '@studio/common/lib/site-preview-path';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useConnector } from '@/data/core';
import { siteThumbnailQueryKey } from '@/data/queries/use-site-thumbnail';
import { getPathFromPreviewUrl } from './address-bar';

const CAPTURE_STALE_TIME_MS = 15_000;

// The connector captures the homepage regardless of which page finished
// loading. Share recent captures and pending work across the site's tabs.
export function usePreviewCapture(
	siteId: string,
	siteUrl: string,
	viewportRef: RefObject< HTMLDivElement | null >
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const [ loadedPage, setLoadedPage ] = useState< {
		url: string;
		guestId?: number;
		reloadVersion: string;
		refresh: boolean;
	} | null >( null );
	useEffect( () => {
		const pagePath = loadedPage && getPathFromPreviewUrl( loadedPage.url, siteUrl );
		if ( ! pagePath || ! isSitePreviewPath( pagePath ) ) {
			return;
		}
		const timer = setTimeout( () => {
			const viewport = viewportRef.current;
			if ( ! viewport?.clientWidth || ! viewport.clientHeight ) {
				return;
			}
			void queryClient
				.fetchQuery( {
					queryKey: [ 'site-preview-capture', siteId, siteUrl ],
					staleTime: ( query ) =>
						query.state.data && ! loadedPage.refresh ? CAPTURE_STALE_TIME_MS : 0,
					retry: false,
					meta: { persist: false },
					queryFn: async () => {
						const thumbnail = await connector.captureSitePreview( siteId, {
							path: pagePath,
							...SITE_THUMBNAIL_VIEWPORT,
							guestId: loadedPage.guestId,
						} );
						if ( thumbnail ) {
							queryClient.setQueryData( siteThumbnailQueryKey( siteId ), thumbnail );
						}
						return !! thumbnail;
					},
				} )
				.catch( () => undefined );
		}, 240 );
		return () => clearTimeout( timer );
	}, [ connector, loadedPage, queryClient, siteId, siteUrl, viewportRef ] );
	return useCallback( ( url: string, reloadVersion: string, guestId?: number ) => {
		setLoadedPage( ( previous ) => ( {
			url,
			reloadVersion,
			guestId,
			refresh: !! previous && ( previous.url === url || previous.reloadVersion !== reloadVersion ),
		} ) );
	}, [] );
}

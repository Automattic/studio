import { useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react';
import { useConnector, type SiteDetails } from '@/data/core';
import { useSaveSiteFile, useSiteAddress } from '@/data/queries/use-site-file';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useSiteToolActions } from '@/features/sites';

/**
 * An image in a chat. One this computer or the app can't load comes over the connection to the
 * chat's site, and one that can't be read either shows `fallback`.
 */
export function SiteImage( {
	src = '',
	fallback = null,
	...props
}: ComponentProps< 'img' > & { fallback?: ReactNode } ) {
	const { file, serverSite } = useSiteAddress( src );
	// The address that failed, so a new one is tried afresh.
	const [ failed, setFailed ] = useState< string >();
	const shown = file && ( serverSite || failed === src || failed === file ) ? file : src;
	if ( ! shown || failed === shown ) return fallback;
	// Keyed, so a late error from the address before can't count against this one.
	return <img key={ shown } { ...props } src={ shown } onError={ () => setFailed( shown ) } />;
}

// What the browser panel shows. It downloads anything else, and leaves an empty tab.
const SHOWN_IN_PANEL = /\.(avif|gif|jpe?g|mp3|mp4|pdf|png|svg|txt|webm|webp)$/i;

export function isModifiedClick( event: MouseEvent ) {
	return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * What a link to a site only its server can open does. As links to other sites, its pages and most
 * files open in the browser panel while that is open, and else in the system browser; files the
 * panel can't show are saved. Studio in a web browser can't reach the site, so it saves every file.
 */
export function useServerLink( site: SiteDetails, url: string, filename: string | undefined ) {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const { openPath } = useSiteToolActions( site, { liveUrl: site.url } );
	const { file } = useSiteAddress( url );
	const save = useSaveSiteFile();
	const { pathname, search, hash } = new URL( url );
	const shown = connector.openLivePreview && ( ! filename || SHOWN_IN_PANEL.test( pathname ) );
	return {
		'aria-busy': save.isPending || undefined,
		onClick: ( event: MouseEvent ) => {
			event.preventDefault();
			if ( ! shown && file && filename ) {
				if ( ! save.isPending ) save.mutate( { file, filename } );
			} else if ( shown && preview?.open && ! isModifiedClick( event ) ) {
				openPath( `${ pathname }${ search }${ hash }` );
			} else {
				void connector.openExternalUrl( url, site.id );
			}
		},
		// A middle click would open the address on this computer.
		onAuxClick: ( event: MouseEvent ) => event.preventDefault(),
	};
}

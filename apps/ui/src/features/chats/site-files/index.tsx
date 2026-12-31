import { useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react';
import { useConnector, type SiteDetails } from '@/data/core';
import { useSaveSiteFile, useSiteAddress } from '@/data/queries/use-site-file';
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

/**
 * What a link to a site only its server can open does, which the system browser can't: its pages
 * and most files open in the browser panel, and other files are saved. Studio in a web browser has
 * no way to show the site, so it saves every file.
 */
export function useServerLink( site: SiteDetails, url: string, filename: string | undefined ) {
	const connector = useConnector();
	const { openPath } = useSiteToolActions( site, { liveUrl: site.url?.replace( /\/+$/, '' ) } );
	const { file } = useSiteAddress( url );
	const save = useSaveSiteFile();
	const { pathname, search, hash } = new URL( url );
	const open = () => {
		if ( connector.openLivePreview && ( ! filename || SHOWN_IN_PANEL.test( pathname ) ) ) {
			openPath( `${ pathname }${ search }${ hash }` );
		} else if ( file && filename ) {
			if ( ! save.isPending ) save.mutate( { file, filename } );
		} else {
			void connector.openExternalUrl( url );
		}
	};
	return {
		'aria-busy': save.isPending || undefined,
		onClick: ( event: MouseEvent ) => {
			event.preventDefault();
			open();
		},
		// A middle click would open the address on this computer.
		onAuxClick: ( event: MouseEvent ) => event.preventDefault(),
	};
}

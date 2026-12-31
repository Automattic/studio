import { useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react';
import { useSaveSiteFile, useSiteAddress, useSiteImage } from '@/data/queries/use-site-file';

/**
 * An image in a chat. One this computer or the app can't load is read over the connection to the
 * chat's site, and one that can't be read either shows `fallback`.
 */
export function SiteImage( {
	src = '',
	fallback = null,
	...props
}: ComponentProps< 'img' > & { fallback?: ReactNode } ) {
	const { remote, serverOnly } = useSiteAddress( src );
	// The address that failed, so a new one is tried afresh.
	const [ failed, setFailed ] = useState< string >();
	const read = serverOnly || ( !! remote && failed === src );
	const image = useSiteImage( src, read ? remote : undefined );
	const shown = read ? image.data : src;
	if ( read && image.isPending ) return null;
	if ( ! shown || failed === shown ) return fallback;
	return <img { ...props } src={ shown } onError={ () => setFailed( shown ) } />;
}

/** Opens a click on a file only the site's server can reach, or undefined for any other address. */
export function useOpenSiteFile( url: string | undefined, filename: string ) {
	const { remote, serverOnly } = useSiteAddress( url );
	const save = useSaveSiteFile();
	if ( ! url || ! remote || ! serverOnly ) return undefined;
	return {
		'aria-busy': save.isPending || undefined,
		onClick: ( event: MouseEvent ) => {
			event.preventDefault();
			if ( ! save.isPending ) save.mutate( { remote, url, filename } );
		},
		// A middle click would open the address on this computer.
		onAuxClick: ( event: MouseEvent ) => event.preventDefault(),
	};
}

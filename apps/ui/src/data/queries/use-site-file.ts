import { isLoopbackHost } from '@studio/providers';
import { useMutation, useQuery } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector, type Connector, type SiteDetails } from '@/data/core';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import type { SiteFileData } from '@studio/providers';

type Remote = NonNullable< SiteDetails[ 'liveRemote' ] >;

function parseUrl( value: string | undefined ) {
	try {
		return new URL( value ?? '' );
	} catch {
		return undefined;
	}
}

/**
 * How to open an address from the chat's site: `remote` when it is on that live site, and
 * `serverOnly` when only the site's server can open it, as `localhost` there isn't this computer.
 */
export function useSiteAddress( url: string | undefined ) {
	const preview = useOptionalSessionPreviewUI();
	const site = useWorkspaceSites()?.find( ( { id } ) => id === preview?.siteId );
	const liveRemote = site?.liveRemote;
	const home = parseUrl( liveRemote?.site.url );
	const remote = home && home.origin === parseUrl( url )?.origin ? liveRemote : undefined;
	return {
		site,
		remote,
		serverOnly: remote?.provider === 'ssh' && isLoopbackHost( home!.hostname ),
	};
}

async function readFile( connector: Connector, { provider, site }: Remote, url: string ) {
	return ( await connector.runSitesAction( provider, 'readConversationFile', {
		site: String( site.id ),
		url,
	} ) ) as SiteFileData;
}

/** An image on the chat's site as a data URL, read over the connection to the site. */
export function useSiteImage( url: string, remote: Remote | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'site-image', remote?.provider, remote?.site.id, url ],
		queryFn: async () => {
			const { data, mediaType } = await readFile( connector, remote!, url );
			if ( ! mediaType.startsWith( 'image/' ) ) throw new Error( 'Not an image' );
			return `data:${ mediaType };base64,${ data }`;
		},
		enabled: !! remote,
		staleTime: Infinity,
		retry: false,
		meta: { persist: false },
	} );
}

/** Saves a file only the site's server can open: a dialog in the Desktop app, Downloads elsewhere. */
export function useSaveSiteFile() {
	const connector = useConnector();
	return useMutation( {
		mutationFn: async ( {
			remote,
			url,
			filename,
		}: {
			remote: Remote;
			url: string;
			filename: string;
		} ) => {
			const { data } = await readFile( connector, remote, url );
			const bytes = Uint8Array.from( atob( data ), ( char ) => char.charCodeAt( 0 ) );
			// Without its type, so a page from the site can't open as one of the app's own.
			const blob = URL.createObjectURL( new Blob( [ bytes ] ) );
			const anchor = document.createElement( 'a' );
			anchor.href = blob;
			anchor.download = filename;
			anchor.click();
			setTimeout( () => URL.revokeObjectURL( blob ), 60_000 );
		},
		onError: ( error ) =>
			toast.error( __( 'Couldn’t open the file' ), { description: errorMessage( error ) } ),
	} );
}

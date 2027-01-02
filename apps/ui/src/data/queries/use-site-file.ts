import { isLoopbackHost } from '@studio/providers';
import { useMutation } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { download } from '@/data/core/connectors/browser-tab';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';

function parseUrl( value: string | undefined ) {
	try {
		return new URL( value ?? '' );
	} catch {
		return undefined;
	}
}

/**
 * How to open an address from the chat's site: `file` is where the app itself answers with it, when
 * it is on that live site, and `serverSite` the site when only its server can open the address, as
 * `localhost` there isn't this computer.
 */
export function useSiteAddress( url: string | undefined ) {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const site = useWorkspaceSites()?.find( ( { id } ) => id === preview?.siteId );
	const remote = site?.liveRemote;
	const home = parseUrl( remote?.site.url );
	if ( ! url || ! remote || ! home || home.origin !== parseUrl( url )?.origin ) return {};
	return {
		file: connector.siteFileUrl?.( remote.provider, String( remote.site.id ), url ),
		serverSite: remote.provider === 'ssh' && isLoopbackHost( home.hostname ) ? site : undefined,
	};
}

export function useSaveSiteFile() {
	return useMutation( {
		mutationFn: async ( { file, filename }: { file: string; filename: string } ) => {
			const response = await fetch( file );
			if ( ! response.ok ) {
				throw new Error( ( await response.json() ).error );
			}
			// Without its type, so a page from the site can't open as one of the app's own.
			download( await response.arrayBuffer(), filename );
		},
		onError: ( error ) =>
			toast.error( __( 'Couldn’t open the file' ), { description: errorMessage( error ) } ),
	} );
}

import { protocol } from 'electron';
import { SITE_FILE_SCHEME } from '@studio/common/constants';
import { openSiteFile } from '@studio/common/sites/remote-sites';
import { normalizeProviderId, SITES_PROVIDER_IDS } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { getCurrentRendererUrl } from 'src/main-window';

/** Makes room for the addresses `handleSiteFiles` answers, which Electron takes before it is ready. */
export function registerSiteFileScheme() {
	protocol.registerSchemesAsPrivileged( [
		{
			scheme: SITE_FILE_SCHEME,
			privileges: { standard: true, supportFetchAPI: true, corsEnabled: true, stream: true },
		},
	] );
}

/**
 * Answers the app's window with the files its chats link to on live sites, streamed over the
 * connection to the site. The browser panel's sessions don't have these addresses.
 */
export function handleSiteFiles() {
	protocol.handle( SITE_FILE_SCHEME, async ( request ) => {
		// A packaged app's page is a file, whose origin is `null`, as a sandboxed frame's is. The app
		// frames no web page: those are in webviews, with sessions of their own.
		const { origin } = new URL( getCurrentRendererUrl() );
		const cors = { 'Access-Control-Allow-Origin': origin };
		try {
			const params = new URL( request.url ).searchParams;
			const provider = normalizeProviderId( params.get( 'provider' ) ?? '', SITES_PROVIDER_IDS );
			if ( ! provider ) throw new Error( 'Unknown provider with sites' );
			const file = await openSiteFile(
				getProviderServices( provider ),
				params.get( 'site' ) ?? '',
				params.get( 'url' ) ?? ''
			);
			return new Response( file.body, {
				headers: { ...Object.fromEntries( file.headers ), ...cors },
			} );
		} catch ( error ) {
			return Response.json(
				{ error: error instanceof Error ? error.message : String( error ) },
				{ status: 502, headers: cors }
			);
		}
	} );
}

import { wpcomClient } from '@studio/providers/wpcom/browser';
import { __, sprintf } from '@wordpress/i18n';

export async function activatePreviewTheme( token: string, siteId: number, slug: string ) {
	const api = wpcomClient( token ).req;
	const path = `/sites/${ siteId }/themes`;
	const active = { apiNamespace: 'rest/v1.1', path: path + '/mine' };
	try {
		// Like the theme sheet, still try activation if the theme is already installed.
		await api
			.post( {
				apiNamespace: 'rest/v1.1',
				path: path + '/' + encodeURIComponent( slug ) + '/install',
			} )
			.catch( () => undefined );
		await api.post( { ...active, body: { theme: slug } } );
		const theme = ( await api.get( active ) ) as { id?: string; stylesheet?: string };
		if ( theme.id === slug || theme.stylesheet === slug || theme.stylesheet === 'pub/' + slug )
			return;
	} catch {
		throw new Error(
			sprintf(
				__(
					'Your preview was created, but WordPress.com could not activate %s. Open the preview in WordPress Studio to continue.'
				),
				slug
			)
		);
	}
	throw new Error(
		sprintf(
			__( 'Your preview was created, but WordPress.com did not confirm that %s is active.' ),
			slug
		)
	);
}

import { wpcomClient } from '@studio/providers/wpcom/browser';
import { __, sprintf } from '@wordpress/i18n';

export async function activatePreviewTheme( token: string, siteId: number, slug: string ) {
	const api = wpcomClient( token ).req;
	const path = `/sites/${ siteId }/themes`;
	const active = { apiNamespace: 'rest/v1.1', path: path + '/mine' };
	const install = ( id: string ) =>
		api
			.post( {
				apiNamespace: 'rest/v1.1',
				path: path + '/' + encodeURIComponent( id ) + '/install',
			} )
			.catch( ( error ) => {
				if (
					error?.code !== 'theme_already_installed' &&
					error?.error !== 'theme_already_installed'
				)
					throw error;
			} );
	try {
		// WordPress.com-only themes install with the -wpcom suffix. Atomic activates the plain slug.
		await install( slug ).catch( () => install( slug + '-wpcom' ) );
	} catch {
		throw new Error(
			sprintf(
				__( 'Your preview was created, but WordPress.com could not install the %s theme.' ),
				slug
			)
		);
	}
	try {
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

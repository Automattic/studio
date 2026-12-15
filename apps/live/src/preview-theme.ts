import { __, sprintf } from '@wordpress/i18n';

export async function activatePreviewTheme(
	token: string,
	siteId: number,
	slug: string,
	originId: string
) {
	const response = await fetch( '/preview-theme', {
		method: 'POST',
		redirect: 'error',
		headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
		body: JSON.stringify( { siteId, slug, originId } ),
	} );
	const result = await response.json().catch( () => null );
	if ( ! response.ok || result?.active !== slug ) {
		throw new Error(
			sprintf(
				__( 'Your preview was created. %s' ),
				result?.error || __( 'WordPress.com MCP could not confirm theme activation.' )
			)
		);
	}
}

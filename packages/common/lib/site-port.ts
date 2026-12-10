import { __ } from '@wordpress/i18n';

export const MIN_SITE_PORT = 1024;
export const MAX_SITE_PORT = 65535;

export function getSitePortValidationError( port: number ): string | undefined {
	if ( ! Number.isInteger( port ) || port < MIN_SITE_PORT || port > MAX_SITE_PORT ) {
		return __( 'Enter a whole number from 1024 to 65535.' );
	}
}

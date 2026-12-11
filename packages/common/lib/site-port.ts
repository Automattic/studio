import { __ } from '@wordpress/i18n';

export const MIN_SITE_PORT = 1024;
export const MAX_SITE_PORT = 65535;

// HTTP ports in the Fetch standard's blocked-port list within the supported range.
const BLOCKED_BROWSER_PORTS = new Set( [
	1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
	6679, 6697, 10080,
] );

export function getSitePortValidationError(
	port: number,
	exposedInBrowser = false
): string | undefined {
	if ( ! Number.isInteger( port ) || port < MIN_SITE_PORT || port > MAX_SITE_PORT ) {
		return __( 'Enter a whole number from 1024 to 65535.' );
	}
	if ( exposedInBrowser && BLOCKED_BROWSER_PORTS.has( port ) ) {
		return __( 'Browsers block this port. Choose a different port.' );
	}
}

import { __, sprintf } from '@wordpress/i18n';
import semver from 'semver';

export function getUnsupportedNodeVersionMessage(
	currentVersion: string,
	minimumVersion: string
): string | undefined {
	if ( ! semver.lt( currentVersion, minimumVersion ) ) {
		return undefined;
	}
	return sprintf(
		__(
			'Studio CLI requires Node.js %s or newer. You are running %s.\nUpgrade Node.js and run this command again.\nDownload: https://nodejs.org/en/download'
		),
		minimumVersion,
		currentVersion
	);
}

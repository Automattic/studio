import { parseRemoteSite } from '@studio/providers';
import { readConfigSync } from '@studio/common/lib/config/store';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';

/**
 * Whether the Reprint pull can be used at all. It is an experimental feature
 * (`experimental-features-list.ts`) while known issues are fixed. Settings ▸ Pull with Reprint
 * shows only when it is on.
 */
export function isReprintPullAvailable(): boolean {
	return isExperimentalFeatureEnabled( 'reprintPull' );
}

/**
 * Whether `studio pull` uses Reprint instead of a Jetpack Backup: when it is available and the
 * `reprintPull` preference (Settings ▸ Pull with Reprint) isn't turned off. Read synchronously
 * because yargs builds `studio pull`'s options synchronously.
 */
export function isReprintPullEnabled(): boolean {
	return isReprintPullAvailable() && readConfigSync().preferences.reprintPull !== false;
}

// Whether pulling `remoteSite`, as `--remote-site` names it, uses Reprint: only WordPress.com sites do.
export function usesReprintPull( remoteSite: string | undefined ): boolean {
	return isReprintPullEnabled() && parseRemoteSite( remoteSite ).provider === 'wpcom';
}

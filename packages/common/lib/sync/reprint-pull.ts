import { parseRemoteSite } from '@studio/providers';
import { readConfigSync } from '@studio/common/lib/config/store';

/**
 * Whether the Reprint pull can be used at all. It is opt-in again while known issues are fixed: set
 * `STUDIO_ENABLE_PULL_REPRINT` in the environment of the CLI or of the Studio app, whose CLI
 * processes inherit it. Settings ▸ Pull with Reprint shows only when it is set.
 */
export function isReprintPullAvailable(): boolean {
	return Boolean( process.env.STUDIO_ENABLE_PULL_REPRINT );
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

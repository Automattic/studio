import { parseRemoteSite } from '@studio/providers';
import { readConfigSync } from '@studio/common/lib/config/store';

/**
 * Whether `studio pull` uses Reprint instead of a Jetpack Backup. Reprint is the default; the
 * `reprintPull` preference (Settings ▸ Pull with Reprint) switches WordPress.com pulls back to a
 * Jetpack Backup. Read synchronously because yargs builds `studio pull`'s options synchronously.
 */
export function isReprintPullEnabled(): boolean {
	return readConfigSync().preferences.reprintPull !== false;
}

// Whether pulling `remoteSite`, as `--remote-site` names it, uses Reprint: only WordPress.com sites do.
export function usesReprintPull( remoteSite: string | undefined ): boolean {
	return isReprintPullEnabled() && parseRemoteSite( remoteSite ).provider === 'wpcom';
}

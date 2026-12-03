import { parseRemoteSite } from '@studio/providers';
import { readConfigSync } from '@studio/common/lib/config/store';

/**
 * Whether `studio pull` uses Reprint instead of a Jetpack Backup. Reprint is the default; the
 * `reprintPull` preference (Settings ▸ Pull with Reprint) switches WordPress.com pulls back to a
 * Jetpack Backup. This preference also controls which options `studio pull --help` shows.
 */
export function isReprintPullEnabled(): boolean {
	return readConfigSync().preferences.reprintPull !== false;
}

// Whether pulling `remoteSite`, as `--remote-site` names it, uses Reprint: only WordPress.com sites do.
export function usesReprintPull( remoteSite: string | undefined ): boolean {
	return isReprintPullEnabled() && parseRemoteSite( remoteSite ).provider === 'wpcom';
}

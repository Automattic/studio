import { parseRemoteSite } from '@studio/providers';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';

/**
 * Whether `studio pull` uses Reprint instead of a Jetpack Backup. An experimental feature
 * (`experimental-features-list.ts`) while known issues are fixed.
 */
export function isReprintPullEnabled(): boolean {
	return isExperimentalFeatureEnabled( 'reprintPull' );
}

// Whether pulling `remoteSite`, as `--remote-site` names it, uses Reprint: only WordPress.com sites do.
export function usesReprintPull( remoteSite: string | undefined ): boolean {
	return isReprintPullEnabled() && parseRemoteSite( remoteSite ).provider === 'wpcom';
}

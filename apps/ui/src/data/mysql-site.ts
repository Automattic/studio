import type { SiteDetails } from '@/data/core';

/** Whether the site runs on the user's own MySQL server: the only one phpMyAdmin can't open. */
export function isMysqlSite( site: Pick< SiteDetails, 'phpMyAdminSupported' > ): boolean {
	return site.phpMyAdminSupported === false;
}

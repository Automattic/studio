import type { SyncSite } from '@/data/core';

export type ConnectSiteGroup = 'available' | 'needs-transfer' | 'needs-upgrade' | 'unavailable';

interface PresentedRemoteSite {
	site: SyncSite;
	group: ConnectSiteGroup;
}

export function presentRemoteSites( remoteSites: SyncSite[] ): PresentedRemoteSite[] {
	return remoteSites.map( ( site ) => {
		let group: ConnectSiteGroup = 'unavailable';
		if ( site.syncSupport === 'syncable' ) {
			group = 'available';
		} else if ( site.syncSupport === 'needs-transfer' ) {
			group = 'needs-transfer';
		} else if ( site.syncSupport === 'needs-upgrade' ) {
			group = 'needs-upgrade';
		}
		return { site, group };
	} );
}

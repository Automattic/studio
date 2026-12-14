import { useConnector } from '@/data/core';
import { AddSiteDialog as AddLocalSiteDialog } from './add-site-dialog';
import { NewLiveSiteDialog } from './new-live-site-dialog';

// Add site: on a computer, or on the user's account where the host has no local sites.
export function AddSiteDialog() {
	return useConnector().capabilities.localSites ? <AddLocalSiteDialog /> : <NewLiveSiteDialog />;
}

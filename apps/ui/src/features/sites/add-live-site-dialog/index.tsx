import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@studio/ds';
import {
	formatRemoteSite,
	getProviderSites,
	SITES_PROVIDER_IDS,
	type SitesProviderId,
} from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { invalidateAddedSites } from '@/data/queries/use-live-sites';
import { ConnectSiteForm } from '@/features/remote-site-picker';

// The providers whose sites the user adds to live mode with their own form, such as SSH.
export function useAddableLiveProviders(): SitesProviderId[] {
	const { localMachine, remoteChats } = useConnector().capabilities;
	if ( ! remoteChats ) return [];
	return SITES_PROVIDER_IDS.filter( ( id ) => {
		const { live, connect } = getProviderSites( id );
		return !! live && !! connect && ( localMachine || ! connect.hostOnly );
	} );
}

// Adds a site to live mode with no local copy, and opens a new chat on it.
export function AddLiveSiteDialog( {
	provider,
	onClose,
}: {
	provider: SitesProviderId;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ __( 'Add live site' ) }</DialogTitle>
				</DialogHeader>
				<ConnectSiteForm
					provider={ provider }
					description={ __(
						'Chats change the site on its server, which must run PHP. WordPress Studio makes no local copy.'
					) }
					onSite={ async ( site ) => {
						await connector.addRemoteSite( provider, site );
						await invalidateAddedSites( queryClient, provider );
						onClose();
						await navigate( {
							to: '/sites/$siteId/new',
							params: { siteId: formatRemoteSite( provider, site.id ) },
						} );
					} }
				/>
			</DialogContent>
		</Dialog>
	);
}

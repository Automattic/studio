import { getProviderUi } from '@studio/providers/ui';
import { useCallback } from 'react';
import { useConnector } from '@/data/core';
import { DestinationRow } from './destination-row';
import type { RemoteSite, SitesProviderId } from '@studio/providers';

export function HostedSiteRows( {
	provider,
	site,
	disabled,
}: {
	provider: SitesProviderId;
	site: RemoteSite;
	disabled: boolean;
} ) {
	const connector = useConnector();
	const { SiteRows } = getProviderUi( provider );
	const run = useCallback(
		( action: string, input?: Record< string, string > ) =>
			connector.runSitesAction( provider, action, input ),
		[ connector, provider ]
	);

	if ( ! SiteRows ) return null;
	return (
		<SiteRows
			key={ site.id }
			run={ run }
			site={ site }
			disabled={ disabled }
			openUrl={ ( url ) => void connector.openExternalUrl( url ) }
			Row={ DestinationRow }
		/>
	);
}

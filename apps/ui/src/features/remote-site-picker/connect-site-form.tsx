import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { classifySyncFailure } from '@studio/common/lib/sync/classify-sync-failure';
import { getSyncType } from '@studio/common/lib/sync/sync-type';
import { getProviderUi } from '@studio/providers/ui';
import { useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useConnector } from '@/data/core';
import type { ProviderSites, RemoteSite, SitesProviderId } from '@studio/providers';

// A site the user describes in the provider's own form, once the provider reached it.
export function ConnectSiteForm( {
	provider,
	siteId,
	disabled = false,
	description,
	findOnly,
	initialValues,
	site: editing,
	onSite,
	onCancel,
}: {
	provider: SitesProviderId;
	// The local site, when there is one yet.
	siteId?: string;
	disabled?: boolean;
	// What the site is for, in place of the provider form's own description.
	description?: string;
	findOnly?: boolean;
	initialValues?: Record< string, string >;
	// The connected site whose connection the form edits.
	site?: RemoteSite;
	onSite: (
		site: ProviderSites[ SitesProviderId ],
		input: Record< string, string >
	) => Promise< void > | void;
	onCancel?: () => void;
} ) {
	const connector = useConnector();
	const run = useCallback(
		( action: string, input?: Record< string, string > ) =>
			connector.runSitesAction( provider, action, input ),
		[ connector, provider ]
	);
	const connect = useMutation( {
		mutationFn: async ( input: Record< string, string > ) => {
			const site = await connector.resolveRemoteSite( provider, input ).catch( ( error ) => {
				if ( ! editing ) {
					void connector.trackEvent(
						TRACKS_EVENTS.SYNC_CONNECT,
						{
							success: false,
							sync_type: getSyncType( undefined, provider ),
							failure_reason: classifySyncFailure( error ),
						},
						siteId
					);
				}
				throw error;
			} );
			await onSite( site, input );
		},
	} );

	const { ConnectForm } = getProviderUi( provider );
	return (
		ConnectForm && (
			<ConnectForm
				disabled={ disabled }
				pending={ connect.isPending }
				error={ connect.error?.message }
				onSubmit={ ( input ) => connect.mutate( input ) }
				onCancel={ onCancel }
				site={ editing }
				run={ run }
				description={ description }
				findOnly={ findOnly }
				initialValues={ initialValues }
			/>
		)
	);
}

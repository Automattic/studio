import { toast } from '@/data/app-messages';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { getSyncSiteTracksProps } from '@studio/common/lib/sync/sync-type';
import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, type RefObject } from 'react';
import { useConnector } from '@/data/core';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useDisconnectSiteFromRemote } from '@/data/queries/use-sync-site';
import type { RemoteSiteConnection } from '@/data/core';
import type { SitesProviderId } from '@studio/providers';

export function DisconnectSiteDialog( {
	siteId,
	provider,
	remote,
	hostname,
	returnFocus,
	onClose,
	onDisconnected,
}: {
	siteId: string;
	provider: SitesProviderId;
	remote: RemoteSiteConnection< SitesProviderId >;
	hostname?: string;
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
	onDisconnected: () => void;
} ) {
	const connector = useConnector();
	const disconnect = useDisconnectSiteFromRemote();
	const cancel = useRef< HTMLButtonElement >( null );
	return (
		<AlertDialog open onOpenChange={ ( next ) => ! next && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: remote site address. */ __( 'Disconnect %s?' ),
							hostname || getRemoteSiteName( remote )
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'This removes the connection to your local site. To publish to this destination again, reconnect it.'
						) }
					</DialogDescription>
				</DialogHeader>
				{ disconnect.error && <p role="alert">{ disconnect.error.message }</p> }
				<DialogFooter>
					<Button ref={ cancel } disabled={ disconnect.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loadingMode="replace"
						loading={ disconnect.isPending }
						onClick={ () => {
							void connector.trackEvent( TRACKS_EVENTS.SYNC_DISCONNECT, {
								...getSyncSiteTracksProps( remote, provider ),
							} );
							void disconnect.mutateAsync( { provider, siteId, remoteSiteId: remote.id } ).then(
								() => {
									if ( cancel.current?.isConnected ) onDisconnected();
								},
								() => {
									if ( ! cancel.current?.isConnected )
										toast.error( __( 'Couldn’t disconnect the site' ) );
								}
							);
						} }
					>
						{ __( 'Disconnect' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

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
import { useEffect, useRef } from 'react';
import { usePullSite } from '@/data/queries/use-sync-site';
import { useSiteSyncActivity } from '@/data/sync-activity';
import type { SiteDetails, Snapshot } from '@/data/core';
import type { SitesProviderId } from '@studio/providers';
import { getSiteDisplayName } from '@/data/site-display-name';

export function PullPreviewDialog( {
	site,
	snapshot,
	previewName,
	provider,
	disabled,
	onClose,
}: {
	site: SiteDetails;
	snapshot: Snapshot;
	previewName: string;
	provider: SitesProviderId;
	disabled: boolean;
	onClose: () => void;
} ) {
	const pull = usePullSite();
	const activity = useSiteSyncActivity( site.id );
	useEffect( () => {
		if (
			activity?.kind === 'error' &&
			activity.direction === 'pull' &&
			activity.localChangesApplied &&
			( ! activity.provider || activity.provider === provider ) &&
			activity.remoteSiteId === snapshot.atomicSiteId
		)
			onClose();
	}, [ activity, provider, snapshot.atomicSiteId, onClose ] );
	const cancel = useRef< HTMLButtonElement >( null );
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ false }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: the local site's name. */
							__( 'Replace %s?' ),
							getSiteDisplayName( site.name )
						) }
					</DialogTitle>
					<DialogDescription>
						{ sprintf(
							/* translators: %s: preview name. */ __(
								'The files and database from %s will overwrite your local site. Any local changes will be lost.'
							),
							previewName
						) }
					</DialogDescription>
				</DialogHeader>
				{ pull.error ? (
					<p role="alert">
						{ __( 'Could not update your local site from this preview. Please try again.' ) }
					</p>
				) : null }
				<DialogFooter>
					<Button ref={ cancel } disabled={ pull.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						disabled={ disabled }
						loadingMode="replace"
						loading={ pull.isPending }
						onClick={ () =>
							pull.mutate(
								{
									provider,
									siteId: site.id,
									remoteSiteId: snapshot.atomicSiteId,
								},
								{ onSuccess: onClose }
							)
						}
					>
						{ __( 'Replace local site' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

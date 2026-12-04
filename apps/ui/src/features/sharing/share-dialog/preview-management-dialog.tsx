import { isSnapshotExpired } from '@studio/common/lib/snapshots';
import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { useRef } from 'react';
import { useIsSiteBusy } from '@/data/queries/use-sites';
import { useDeleteSnapshot, useSnapshots } from '@/data/queries/use-snapshots';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getSnapshotName } from '@/data/snapshot-name';
import { getSnapshotHostname, getSnapshotUrl } from '@/data/snapshot-url';
import { useSiteSyncActivity } from '@/data/sync-activity';
import { SiteCard, getWebsiteThumbnailUrl } from '@/features/site-card';
import { previewExpiry } from './preview-details';
import { RenamePreviewDialog } from './rename-preview-dialog';
import styles from './style.module.css';
import type { SiteDetails, Snapshot } from '@/data/core';

export type PreviewManagementAction = {
	kind: 'rename' | 'delete';
	snapshot: Snapshot;
	trigger: HTMLButtonElement | null;
};

export function PreviewManagementDialog( {
	action,
	site,
	onClose,
}: {
	action: PreviewManagementAction;
	site: SiteDetails;
	onClose: () => void;
} ) {
	return action.kind === 'rename' ? (
		<RenamePreviewDialog snapshot={ action.snapshot } onClose={ onClose } />
	) : (
		<DeletePreviewDialog snapshot={ action.snapshot } site={ site } onClose={ onClose } />
	);
}

export function DeletePreviewDialog( {
	snapshot,
	site,
	onClose,
}: {
	snapshot: Snapshot;
	site?: SiteDetails;
	onClose: () => void;
} ) {
	const hostname = getSnapshotHostname( snapshot );
	const remove = useDeleteSnapshot( hostname );
	const expired = isSnapshotExpired( snapshot );
	const snapshots = useSnapshots( snapshot.userId );
	const locale = useUserLocale();
	const cancel = useRef< HTMLButtonElement >( null );
	const offline = useOffline();
	const siteBusy = useIsSiteBusy( site );
	const activity = useSiteSyncActivity( site?.id ?? snapshot.localSiteId );
	const creating =
		activity?.kind === 'pending' && activity.direction === 'preview' && ! activity.hostname;
	return (
		<AlertDialog
			open
			onOpenChange={ ( next ) => {
				if ( ! next ) onClose();
			} }
		>
			<DialogContent
				layout="confirmation"
				initialFocus={ cancel }
				finalFocus={ site ? false : undefined }
			>
				<DialogHeader>
					<DialogTitle>
						{ expired ? __( 'Remove expired preview?' ) : __( 'Delete preview?' ) }
					</DialogTitle>
					<DialogDescription>
						{ expired
							? __( 'This removes the expired preview from your list.' )
							: __(
									'Anyone with the link will lose access, and this can’t be undone. Your local WordPress won’t change.'
							  ) }
					</DialogDescription>
				</DialogHeader>
				<SiteCard
					title={ getSnapshotName( snapshot, snapshots.data ) }
					thumbnailUrl={ getWebsiteThumbnailUrl( getSnapshotUrl( snapshot ) ) }
					description={
						site && ! expired
							? previewExpiry( snapshot, locale, { month: 'short', day: 'numeric' } )
							: hostname
					}
				/>
				{ remove.error ? (
					<p className={ styles.error } role="alert">
						{ remove.error.message }
					</p>
				) : null }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						disabled={
							! expired &&
							( offline || ( ! creating && ( siteBusy || activity?.kind === 'pending' ) ) )
						}
						loadingMode="replace"
						loading={ remove.isPending }
						onClick={ () => remove.mutate( undefined, { onSuccess: onClose } ) }
					>
						{ expired ? __( 'Remove' ) : __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

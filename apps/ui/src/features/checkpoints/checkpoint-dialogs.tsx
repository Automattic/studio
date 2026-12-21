import { __, sprintf } from '@wordpress/i18n';
import {
	useDeleteAllCheckpoints,
	useDeleteCheckpoint,
	useRestoreCheckpoint,
} from '@/data/queries/use-checkpoints';
import { getSiteDisplayName } from '@/data/site-display-name';
import { CheckpointConfirmDialog } from './confirm-dialog';
import type { Checkpoint, SiteDetails } from '@/data/core';

type DialogProps = { open: boolean; onClose: () => void };

/** Confirms a restore, which first saves the site's current state as a checkpoint. */
export function RestoreCheckpointDialog( {
	site,
	checkpointId,
	fromChat = false,
	...props
}: DialogProps & {
	site: Pick< SiteDetails, 'id' | 'name' >;
	checkpointId: string;
	fromChat?: boolean;
} ) {
	const restore = useRestoreCheckpoint( site );
	return (
		<CheckpointConfirmDialog
			{ ...props }
			closeFirst
			title={ sprintf(
				/* translators: %s: site name */
				__( 'Restore %s to this checkpoint?' ),
				getSiteDisplayName( site.name )
			) }
			description={
				fromChat
					? __(
							'This undoes site changes made during and after this response, including edits outside the chat. WordPress Studio saves your current site as a checkpoint first.'
					  )
					: __(
							'This undoes all site changes since the checkpoint. WordPress Studio saves your current site as a checkpoint first.'
					  )
			}
			confirmLabel={ __( 'Restore' ) }
			onConfirm={ () => restore.mutateAsync( checkpointId ) }
		/>
	);
}

export function DeleteCheckpointDialog( {
	siteId,
	checkpoint,
	...props
}: DialogProps & { siteId: string; checkpoint: Checkpoint } ) {
	const remove = useDeleteCheckpoint( siteId );
	return (
		<CheckpointConfirmDialog
			{ ...props }
			title={ __( 'Delete checkpoint?' ) }
			description={ __( 'You won’t be able to restore the site to it.' ) }
			confirmLabel={ __( 'Delete' ) }
			onConfirm={ () => remove.mutateAsync( checkpoint.id ) }
		/>
	);
}

export function DeleteAllCheckpointsDialog( {
	site,
	...props
}: DialogProps & { site: Pick< SiteDetails, 'id' | 'name' > } ) {
	const removeAll = useDeleteAllCheckpoints( site.id );
	return (
		<CheckpointConfirmDialog
			{ ...props }
			title={ sprintf(
				/* translators: %s: site name */
				__( 'Delete all checkpoints of %s?' ),
				getSiteDisplayName( site.name )
			) }
			description={ __(
				'Checkpoints you saved yourself are deleted too. You won’t be able to restore the site to any of them.'
			) }
			confirmLabel={ __( 'Delete all' ) }
			onConfirm={ () => removeAll.mutateAsync() }
		/>
	);
}

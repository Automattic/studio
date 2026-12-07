import { __, sprintf } from '@wordpress/i18n';
import {
	useClearAllCheckpoints,
	useDeleteAllCheckpoints,
	useDeleteCheckpoint,
	useRestoreCheckpoint,
} from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { CheckpointConfirmDialog } from './confirm-dialog';
import { formatCheckpointSize } from './describe-checkpoint';
import type { Checkpoint, SiteDetails } from '@/data/core';

type DialogProps = { open: boolean; onClose: () => void };

/** Confirms a restore, which first saves the site's current state as a checkpoint. */
export function RestoreCheckpointDialog( {
	site,
	checkpointId,
	title,
	...props
}: DialogProps & {
	site: Pick< SiteDetails, 'id' | 'name' >;
	checkpointId: string;
	title?: string;
} ) {
	const restore = useRestoreCheckpoint( site );
	return (
		<CheckpointConfirmDialog
			{ ...props }
			closeFirst
			title={
				title ??
				sprintf(
					/* translators: %s: site name */
					__( 'Restore %s to this checkpoint?' ),
					site.name
				)
			}
			description={ __(
				'Everything changed in the site since then is undone, including changes made outside the chat, such as in the Site Editor or wp-admin. The site’s current state is saved as a checkpoint first.'
			) }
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
	const locale = useUserLocale();
	const remove = useDeleteCheckpoint( siteId );
	return (
		<CheckpointConfirmDialog
			{ ...props }
			title={ __( 'Delete checkpoint?' ) }
			description={ sprintf(
				/* translators: %s: disk space, e.g. 12 kB */
				__( 'This frees %s. You won’t be able to restore the site to it.' ),
				formatCheckpointSize( checkpoint.frees, locale )
			) }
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
				site.name
			) }
			description={ __(
				'Checkpoints you saved yourself are deleted too. You won’t be able to restore the site to any of them.'
			) }
			confirmLabel={ __( 'Delete all' ) }
			onConfirm={ () => removeAll.mutateAsync() }
		/>
	);
}

export function ClearAllCheckpointsDialog( { size, ...props }: DialogProps & { size: string } ) {
	const clearAll = useClearAllCheckpoints();
	return (
		<CheckpointConfirmDialog
			{ ...props }
			title={ __( 'Delete every site’s checkpoints?' ) }
			description={ sprintf(
				/* translators: %s: disk space, e.g. 1.2 GB */
				__(
					'This frees %s. Checkpoints you saved yourself are deleted too, and no site can be restored to them.'
				),
				size
			) }
			confirmLabel={ __( 'Clear all' ) }
			onConfirm={ () => clearAll.mutateAsync() }
		/>
	);
}

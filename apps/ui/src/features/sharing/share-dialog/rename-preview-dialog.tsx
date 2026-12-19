import { __ } from '@wordpress/i18n';
import { useRenameSnapshot, useSnapshots } from '@/data/queries/use-snapshots';
import { getSnapshotName } from '@/data/snapshot-name';
import { getSnapshotHostname } from '@/data/snapshot-url';
import { RenameDialog } from '@/features/dialogs';
import type { Snapshot } from '@/data/core';

export function RenamePreviewDialog( {
	snapshot,
	onClose,
}: {
	snapshot: Snapshot;
	onClose: () => void;
} ) {
	const rename = useRenameSnapshot();
	const snapshots = useSnapshots( snapshot.userId );
	const currentName = getSnapshotName( snapshot, snapshots.data );
	return (
		<RenameDialog
			open
			onClose={ onClose }
			title={ __( 'Rename preview' ) }
			inputLabel={ __( 'Preview name' ) }
			name={ currentName }
			failure={ __( 'Couldn’t rename the preview' ) }
			fieldError={ __( 'Couldn’t rename the preview. Try again.' ) }
			onSave={ async ( name ) => {
				if ( name !== currentName )
					await rename.mutateAsync( { hostname: getSnapshotHostname( snapshot ), name } );
			} }
		/>
	);
}

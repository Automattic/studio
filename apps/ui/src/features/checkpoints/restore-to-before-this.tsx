import { IconButton } from '@studio/ds';
import { RotateCcwIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints } from '@/data/queries/use-checkpoints';
import { useSites } from '@/data/queries/use-sites';
import { getSiteDisplayName } from '@/data/site-display-name';
import { RestoreCheckpointDialog } from './checkpoint-dialogs';

/**
 * A chat message's action that restores the site to the checkpoint its prompt recorded as it
 * started: one saved for it, or the latest one when the site was unchanged since. Shows only while
 * the site still has that checkpoint.
 */
export function RestoreToBeforeThis( {
	checkpoint,
}: {
	checkpoint: { siteId: string; id: string };
} ) {
	const { data: checkpoints } = useCheckpoints( checkpoint.siteId );
	const { data: sites } = useSites();
	const site = sites?.find( ( candidate ) => candidate.id === checkpoint.siteId );
	const [ open, setOpen ] = useState( false );
	if ( ! site || ! checkpoints?.some( ( { id } ) => id === checkpoint.id ) ) {
		return null;
	}
	return (
		<>
			<IconButton
				size="sm"
				variant="muted-ghost"
				icon={ <RotateCcwIcon /> }
				label={ __( 'Restore to before this' ) }
				onClick={ () => setOpen( true ) }
			/>
			<RestoreCheckpointDialog
				open={ open }
				site={ site }
				checkpointId={ checkpoint.id }
				title={ sprintf(
					/* translators: %s: site name */
					__( 'Restore %s to before this message?' ),
					getSiteDisplayName( site.name )
				) }
				onClose={ () => setOpen( false ) }
			/>
		</>
	);
}

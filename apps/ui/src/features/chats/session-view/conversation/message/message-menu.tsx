import { IconButton, Menu } from '@studio/ds';
import { BranchIcon, EllipsisVerticalIcon, RotateCcwIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints } from '@/data/queries/use-checkpoints';
import { useSites } from '@/data/queries/use-sites';
import { getSiteDisplayName } from '@/data/site-display-name';
import { RestoreCheckpointDialog } from '@/features/checkpoints';

export type MessageMenuProps = {
	onBranch?: () => void;
	checkpoint?: { siteId: string; id: string };
};

export function MessageMenu( { onBranch, checkpoint }: MessageMenuProps ) {
	const { data: checkpoints } = useCheckpoints( checkpoint?.siteId );
	const { data: sites } = useSites();
	const [ open, setOpen ] = useState( false );
	const site =
		checkpoint && checkpoints?.some( ( { id } ) => id === checkpoint.id )
			? sites?.find( ( candidate ) => candidate.id === checkpoint.siteId )
			: undefined;
	if ( ! site && ! onBranch ) return null;
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<IconButton
							size="sm"
							variant="muted-ghost"
							icon={ <EllipsisVerticalIcon /> }
							label={ __( 'Message actions' ) }
						/>
					}
				/>
				<Menu.Popup>
					{ onBranch && (
						<Menu.Item onClick={ onBranch }>
							<BranchIcon />
							{ __( 'Branch in new chat' ) }
						</Menu.Item>
					) }
					{ site && onBranch && <Menu.Separator /> }
					{ site && (
						<Menu.Item destructive onClick={ () => setOpen( true ) }>
							<RotateCcwIcon />
							{ __( 'Restore site…' ) }
						</Menu.Item>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ site && checkpoint && (
				<RestoreCheckpointDialog
					open={ open }
					site={ site }
					checkpointId={ checkpoint.id }
					title={ sprintf(
						/* translators: %s: site name */
						__( 'Restore %s to before this response?' ),
						getSiteDisplayName( site.name )
					) }
					onClose={ () => setOpen( false ) }
				/>
			) }
		</>
	);
}

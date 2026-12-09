import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useAppUpdateStatus, useRetryAppUpdate } from '@/data/queries/use-app-update';

/**
 * Asks before downloading an update the app found on a network that saves data. Declining
 * leaves the sidebar's download button, and the same version doesn't ask again.
 */
export function AppUpdateDialog() {
	const { data: status } = useAppUpdateStatus();
	const { mutate: download } = useRetryAppUpdate();
	const [ answeredVersion, setAnsweredVersion ] = useState< string | null >( null );
	// Kept while the dialog animates closed.
	const [ shownVersion, setShownVersion ] = useState< string | null >( null );

	const offeredVersion = status?.state === 'available' ? status.newVersion ?? '' : null;
	const open = offeredVersion !== null && offeredVersion !== answeredVersion;
	if ( open && offeredVersion !== shownVersion ) {
		setShownVersion( offeredVersion );
	}

	return (
		<Dialog
			open={ open }
			onOpenChange={ ( next ) => ! next && setAnsweredVersion( offeredVersion ) }
		>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ shownVersion
							? sprintf(
									/* translators: %s: version to download, e.g. "2.5.1". */
									__( 'Download WordPress Studio %s?' ),
									shownVersion
							  )
							: __( 'Download the WordPress Studio update?' ) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'Your network is set to save data, so the update is waiting for you.' ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose render={ <Button /> }>{ __( 'Not now' ) }</DialogClose>
					<Button
						variant="neutral"
						onClick={ () => {
							setAnsweredVersion( offeredVersion );
							download();
						} }
					>
						{ __( 'Download' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

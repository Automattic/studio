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

/** Confirms the download of an update the app held back because the network saves data. */
export function AppUpdateDialog( {
	open,
	version,
	onClose,
	onConfirm,
}: {
	open: boolean;
	version: string | null;
	onClose: () => void;
	onConfirm: () => void;
} ) {
	return (
		<Dialog open={ open } onOpenChange={ ( next ) => ! next && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ version
							? sprintf(
									/* translators: %s: version to download, e.g. "2.5.1". */
									__( 'Download WordPress Studio %s?' ),
									version
							  )
							: __( 'Download the WordPress Studio update?' ) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'Automatic downloads are paused on this connection to save data.' ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose render={ <Button /> }>{ __( 'Not now' ) }</DialogClose>
					<Button variant="neutral" onClick={ onConfirm }>
						{ __( 'Download update' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

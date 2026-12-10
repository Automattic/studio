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
import { useRef } from 'react';
import { getSnapshotHostname } from '@/data/snapshot-url';
import type { usePublishPreview } from './use-publish-preview';

export function PreviewOverwriteConfirmation( {
	preview,
	onCancel,
	returnFocus,
}: {
	preview: ReturnType< typeof usePublishPreview >;
	onCancel: () => void;
	returnFocus: () => HTMLButtonElement | null;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const { overwrite, confirmOverwrite, canUpdate, pending } = preview;
	if ( ! overwrite ) return null;
	return (
		<AlertDialog open onOpenChange={ ( next ) => ! next && onCancel() }>
			<DialogContent layout="confirmation" initialFocus={ cancel } finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: preview hostname. */ __( 'Replace %s?' ),
							getSnapshotHostname( overwrite.snapshot )
						) }
					</DialogTitle>
					<DialogDescription>
						{ overwrite.unknown
							? __(
									'WordPress Studio couldn’t check for changes on this preview. Replacing it will overwrite its files and database with your local copy.'
							  )
							: __(
									'Your local files and database will replace the changes made on this preview.'
							  ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button ref={ cancel } disabled={ pending } onClick={ onCancel }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						disabled={ ! canUpdate }
						loadingMode="replace"
						loading={ pending }
						onClick={ () => void confirmOverwrite() }
					>
						{ __( 'Replace preview' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

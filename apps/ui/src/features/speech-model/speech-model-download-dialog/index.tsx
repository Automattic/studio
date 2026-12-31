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
import { useRef, type RefObject } from 'react';
import { useConfirmOnEnter } from '@/lib/keyboard';
import styles from './style.module.css';

/** Asks before the host downloads a speech model, which is large. */
export function SpeechModelDownloadDialog( {
	open,
	totalBytes,
	returnFocus,
	onCancel,
	onConfirm,
}: {
	open: boolean;
	// Unknown when macOS downloads its own.
	totalBytes?: number;
	// Takes the focus back in place of what had it before.
	returnFocus?: RefObject< HTMLElement | null >;
	onCancel: () => void;
	onConfirm: () => void;
} ) {
	const confirmLabel = __( 'Download' );
	const handleKeyDown = useConfirmOnEnter( confirmLabel );
	const cancel = useRef< HTMLButtonElement >( null );
	return (
		<Dialog open={ open } onOpenChange={ ( next ) => ! next && onCancel() }>
			<DialogContent
				layout="compact"
				initialFocus={ cancel }
				finalFocus={ returnFocus }
				onKeyDown={ handleKeyDown }
			>
				<DialogHeader>
					<DialogTitle>{ __( 'Download the speech model?' ) }</DialogTitle>
					<DialogDescription className={ styles.description }>
						{ totalBytes === undefined
							? __(
									'macOS downloads its speech model for your language one time. It runs on this computer, so your audio stays here.'
							  )
							: sprintf(
									/* translators: %d is the size of the download in megabytes. */
									__(
										'Voice input needs a speech model, a one-time download of %d MB. It runs on this computer, so your audio stays here.'
									),
									Math.round( totalBytes / 1_000_000 )
							  ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose ref={ cancel } render={ <Button /> }>
						{ __( 'Cancel' ) }
					</DialogClose>
					<Button variant="neutral" onClick={ onConfirm }>
						{ confirmLabel }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

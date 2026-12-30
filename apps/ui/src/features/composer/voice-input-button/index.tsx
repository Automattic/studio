import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	IconButton,
	Spinner,
} from '@studio/ds';
import { SquareIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { MicIcon } from 'lucide-react';
import { useRef, type RefObject } from 'react';
import { useVoiceInput } from '@/data/use-voice-input';
import { useConfirmOnEnter } from '@/lib/keyboard';
import styles from './style.module.css';

/** Dictation: a press starts the microphone, the next one writes what was said. */
export function VoiceInputButton( { onText }: { onText: ( text: string ) => void } ) {
	const { available, phase, toggle, download, confirmDownload, cancelDownload } =
		useVoiceInput( onText );
	const button = useRef< HTMLButtonElement >( null );
	if ( ! available ) {
		return null;
	}
	const recording = phase === 'recording';
	const transcribing = phase === 'transcribing';
	return (
		<>
			<IconButton
				ref={ button }
				variant="accent-ghost"
				className={ styles.button }
				label={ __( 'Dictate' ) }
				tooltipLabel={
					recording
						? __( 'Stop dictation' )
						: transcribing
						? __( 'Transcribing…' )
						: __( 'Dictate' )
				}
				icon={
					transcribing ? (
						<Spinner aria-hidden />
					) : recording ? (
						<SquareIcon fill="currentColor" />
					) : (
						<MicIcon />
					)
				}
				aria-pressed={ recording }
				aria-busy={ transcribing }
				disabled={ phase === 'starting' || transcribing }
				onClick={ toggle }
			/>
			<SpeechModelDownloadDialog
				open={ download.open }
				totalBytes={ download.totalBytes }
				returnFocus={ button }
				onCancel={ cancelDownload }
				onConfirm={ confirmDownload }
			/>
		</>
	);
}

function SpeechModelDownloadDialog( {
	open,
	totalBytes,
	returnFocus,
	onCancel,
	onConfirm,
}: {
	open: boolean;
	totalBytes: number;
	returnFocus: RefObject< HTMLButtonElement | null >;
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
						{ sprintf(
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

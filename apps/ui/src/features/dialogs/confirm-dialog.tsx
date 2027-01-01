import {
	Alert,
	AlertDialog,
	AlertTitle,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useRef, useState, type RefObject } from 'react';
import { errorMessage } from '@/data/app-messages';

export function ConfirmDialog( {
	open,
	title,
	description,
	confirmLabel,
	closeFirst = false,
	disabled = false,
	returnFocus,
	onBackgroundError,
	onConfirm,
	onClose,
}: {
	open: boolean;
	title: string;
	description: string;
	confirmLabel: string;
	closeFirst?: boolean;
	disabled?: boolean;
	returnFocus?: RefObject< HTMLButtonElement | null >;
	onBackgroundError?: ( error: unknown ) => void;
	onConfirm: () => Promise< unknown >;
	onClose: () => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const submitting = useRef( false );
	const dismissed = useRef( false );
	const [ pending, setPending ] = useState( false );
	const [ error, setError ] = useState( '' );
	const close = () => {
		dismissed.current = true;
		setError( '' );
		onClose();
	};
	const confirm = async () => {
		if ( disabled || submitting.current ) return;
		submitting.current = true;
		dismissed.current = false;
		if ( closeFirst ) {
			close();
			try {
				await onConfirm();
			} catch {
				// Long actions report their own outcome.
			} finally {
				submitting.current = false;
			}
			return;
		}
		setError( '' );
		setPending( true );
		try {
			await onConfirm();
			if ( ! dismissed.current ) close();
		} catch ( cause ) {
			if ( dismissed.current ) onBackgroundError?.( cause );
			else setError( errorMessage( cause ) );
		} finally {
			submitting.current = false;
			setPending( false );
		}
	};
	return (
		<AlertDialog open={ open } onOpenChange={ ( next ) => ! next && close() }>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>{ title }</DialogTitle>
					<DialogDescription>{ description }</DialogDescription>
				</DialogHeader>
				{ error && (
					<Alert variant="destructive">
						<AlertTitle>{ error }</AlertTitle>
					</Alert>
				) }
				<DialogFooter>
					<Button ref={ cancel } disabled={ pending } onClick={ close }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loadingMode="replace"
						disabled={ disabled }
						loading={ pending }
						onClick={ () => void confirm() }
					>
						{ confirmLabel }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

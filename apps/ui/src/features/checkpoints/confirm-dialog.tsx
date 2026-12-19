import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { errorMessage } from '@/data/app-messages';
import styles from './style.module.css';

/**
 * Asks before an action on checkpoints. A quick action keeps the dialog open until it finishes,
 * showing its error there; a long one (`closeFirst`) closes it and reports its progress elsewhere.
 */
export function CheckpointConfirmDialog( {
	open,
	title,
	description,
	confirmLabel,
	closeFirst = false,
	onConfirm,
	onClose,
}: {
	open: boolean;
	title: string;
	description: string;
	confirmLabel: string;
	closeFirst?: boolean;
	onConfirm: () => Promise< unknown >;
	onClose: () => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const [ pending, setPending ] = useState( false );
	const [ error, setError ] = useState( '' );
	const confirm = async () => {
		if ( closeFirst ) {
			onClose();
			void onConfirm().catch( () => undefined );
			return;
		}
		setError( '' );
		setPending( true );
		try {
			await onConfirm();
			onClose();
		} catch ( cause ) {
			setError( errorMessage( cause ) );
		} finally {
			setPending( false );
		}
	};
	return (
		<AlertDialog
			open={ open }
			onOpenChange={ ( next ) => {
				if ( ! next ) {
					setError( '' );
					onClose();
				}
			} }
		>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle className={ styles.title }>{ title }</DialogTitle>
					<DialogDescription>{ description }</DialogDescription>
				</DialogHeader>
				{ error ? (
					<p className={ styles.error } role="alert">
						{ error }
					</p>
				) : null }
				<DialogFooter>
					<Button ref={ cancel } disabled={ pending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loadingMode="replace"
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

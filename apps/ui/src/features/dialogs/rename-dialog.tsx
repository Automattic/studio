import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldError,
	Input,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { friendlyErrorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import styles from './style.module.css';

interface RenameDialogProps {
	open: boolean;
	title: string;
	inputLabel: string;
	name: string;
	failure: string;
	fieldError: string;
	allowEmpty?: boolean;
	onClose: () => void;
	onSave: ( name: string ) => Promise< unknown >;
}

export function RenameDialog( { open, onClose, ...props }: RenameDialogProps ) {
	const revision = useRef( 0 );
	const input = useRef< HTMLInputElement >( null );
	const dismiss = () => {
		revision.current++;
		onClose();
	};
	return (
		<Dialog
			open={ open }
			onOpenChange={ ( next ) => {
				if ( ! next ) dismiss();
			} }
		>
			<DialogContent layout="compact" initialFocus={ input }>
				<RenameForm { ...props } revision={ revision } input={ input } onClose={ dismiss } />
			</DialogContent>
		</Dialog>
	);
}

function RenameForm( {
	title,
	inputLabel,
	name,
	failure,
	fieldError,
	allowEmpty,
	onSave,
	onClose,
	revision,
	input,
}: Omit< RenameDialogProps, 'open' > & {
	revision: RefObject< number >;
	input: RefObject< HTMLInputElement | null >;
} ) {
	const [ value, setValue ] = useState( name );
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( '' );
	const errorId = useId();
	const submit = async ( event: FormEvent< HTMLFormElement > ) => {
		event.preventDefault();
		if ( saving || ( ! allowEmpty && ! value.trim() ) ) return;
		const form = event.currentTarget;
		const started = revision.current;
		const stillOpen = () => form.isConnected && revision.current === started;
		setError( '' );
		setSaving( true );
		try {
			await onSave( value.trim() );
			if ( stillOpen() ) onClose();
		} catch ( cause ) {
			if ( stillOpen() ) {
				setError( friendlyErrorMessage( cause, fieldError ) );
			} else {
				const description = knownErrorDescription( cause );
				toast.error( failure, description ? { description } : undefined );
			}
		} finally {
			setSaving( false );
		}
	};
	return (
		<form className={ styles.form } onSubmit={ submit }>
			<DialogHeader>
				<DialogTitle>{ title }</DialogTitle>
				<DialogDescription>{ __( 'Choose a name that’s easy to find later.' ) }</DialogDescription>
			</DialogHeader>
			<Field>
				<Input
					ref={ input }
					aria-label={ inputLabel }
					aria-invalid={ !! error || undefined }
					aria-describedby={ error ? errorId : undefined }
					value={ value }
					disabled={ saving }
					onChange={ ( e ) => {
						setValue( e.target.value );
						setError( '' );
					} }
					onFocus={ ( e ) => e.target.select() }
				/>
				{ error && <FieldError id={ errorId }>{ error }</FieldError> }
			</Field>
			<DialogFooter>
				<DialogClose render={ <Button /> } disabled={ saving }>
					{ __( 'Cancel' ) }
				</DialogClose>
				<Button
					variant="accent"
					type="submit"
					loadingMode="replace"
					loading={ saving }
					disabled={ ! allowEmpty && ! value.trim() }
				>
					{ __( 'Save' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}

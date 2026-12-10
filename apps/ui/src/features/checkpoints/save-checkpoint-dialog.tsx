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
	FieldLabel,
	Input,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '@/data/app-messages';
import { useCreateCheckpoint } from '@/data/queries/use-checkpoints';
import { getSiteDisplayName } from '@/data/site-display-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

/** Saves a checkpoint of the site now, with an optional name. */
export function SaveCheckpointDialog( {
	site,
	open,
	onOpenChange,
}: {
	site: Pick< SiteDetails, 'id' | 'name' >;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	const input = useRef< HTMLInputElement >( null );
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="compact" initialFocus={ input }>
				<SaveCheckpointForm site={ site } input={ input } onClose={ () => onOpenChange( false ) } />
			</DialogContent>
		</Dialog>
	);
}

function SaveCheckpointForm( {
	site,
	input,
	onClose,
}: {
	site: Pick< SiteDetails, 'id' | 'name' >;
	input: React.RefObject< HTMLInputElement | null >;
	onClose: () => void;
} ) {
	const save = useCreateCheckpoint( site.id );
	const [ name, setName ] = useState( '' );
	const nameId = useId();
	const errorId = useId();
	const submit = ( event: FormEvent< HTMLFormElement > ) => {
		event.preventDefault();
		if ( ! save.isPending ) {
			save.mutate( name.trim() || undefined, { onSuccess: onClose } );
		}
	};
	const error = save.error ? errorMessage( save.error ) : '';
	return (
		<form className={ styles.form } onSubmit={ submit }>
			<DialogHeader>
				<DialogTitle>
					{ sprintf(
						/* translators: %s: site name */
						__( 'Save a checkpoint of %s' ),
						getSiteDisplayName( site.name )
					) }
				</DialogTitle>
				<DialogDescription>
					{ __(
						'Saves the site’s files and database now, so you can restore it later. It’s kept until you delete it.'
					) }
				</DialogDescription>
			</DialogHeader>
			<Field>
				<FieldLabel htmlFor={ nameId }>{ __( 'Name (optional)' ) }</FieldLabel>
				<Input
					id={ nameId }
					ref={ input }
					placeholder={ __( 'Before switching themes' ) }
					aria-invalid={ !! error || undefined }
					aria-describedby={ error ? errorId : undefined }
					value={ name }
					disabled={ save.isPending }
					onChange={ ( event ) => {
						setName( event.target.value );
						save.reset();
					} }
				/>
				{ error && <FieldError id={ errorId }>{ error }</FieldError> }
			</Field>
			<DialogFooter>
				<DialogClose render={ <Button /> } disabled={ save.isPending }>
					{ __( 'Cancel' ) }
				</DialogClose>
				<Button variant="neutral" type="submit" loadingMode="replace" loading={ save.isPending }>
					{ __( 'Save checkpoint' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}

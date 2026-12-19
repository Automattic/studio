import { getSnapshotExpiry } from '@studio/common/lib/snapshots';
import { Button, Field, FieldError, FieldLabel, Input } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { friendlyErrorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import { useRenameSnapshot } from '@/data/queries/use-snapshots';
import { getSnapshotHostname } from '@/data/snapshot-url';
import styles from './style.module.css';
import type { Snapshot } from '@/data/core';

export function previewExpiry(
	snapshot: Snapshot,
	locale?: string,
	format: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }
) {
	return sprintf(
		/* translators: %s: the date a preview site expires */
		__( 'Expires %s' ),
		new Date( getSnapshotExpiry( snapshot ) ).toLocaleDateString( locale, format )
	);
}

export function RenamePreview( { snapshot, onDone }: { snapshot: Snapshot; onDone: () => void } ) {
	const id = useId();
	const errorId = useId();
	const form = useRef< HTMLFormElement >( null );
	const rename = useRenameSnapshot();
	const [ name, setName ] = useState( snapshot.name ?? '' );
	const [ error, setError ] = useState( '' );
	const save = () => {
		if ( ! name.trim() || name.trim() === snapshot.name ) {
			onDone();
			return;
		}
		setError( '' );
		void rename
			.mutateAsync( { hostname: getSnapshotHostname( snapshot ), name: name.trim() } )
			.then(
				() => {
					if ( form.current ) onDone();
				},
				( cause ) => {
					if ( form.current ) {
						setError(
							friendlyErrorMessage( cause, __( 'Couldn’t rename the preview. Try again.' ) )
						);
					} else {
						const description = knownErrorDescription( cause );
						toast.error(
							__( 'Couldn’t rename the preview' ),
							description ? { description } : undefined
						);
					}
				}
			);
	};
	return (
		<form
			ref={ form }
			className={ styles.inlineForm }
			onSubmit={ ( event ) => {
				event.preventDefault();
				save();
			} }
		>
			<Field>
				<FieldLabel htmlFor={ id }>{ __( 'Preview name' ) }</FieldLabel>
				<Input
					id={ id }
					value={ name }
					autoFocus
					disabled={ rename.isPending }
					aria-invalid={ !! error || undefined }
					aria-describedby={ error ? errorId : undefined }
					onChange={ ( event ) => {
						setName( event.target.value );
						setError( '' );
					} }
					onKeyDown={ ( event ) => {
						if ( event.key === 'Escape' ) {
							event.stopPropagation();
							onDone();
						}
					} }
				/>
				{ error && <FieldError id={ errorId }>{ error }</FieldError> }
			</Field>
			<div className={ styles.confirmActions }>
				<Button variant="ghost" onClick={ onDone }>
					{ __( 'Cancel' ) }
				</Button>
				<Button variant="accent" type="submit" loading={ rename.isPending }>
					{ __( 'Save' ) }
				</Button>
			</div>
		</form>
	);
}

import {
	Alert,
	AlertDescription,
	AlertTitle,
	Field,
	FieldError,
	FieldLabel,
	Input,
	Textarea,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { knownErrorDescription, toast } from '@/data/app-messages';

export function useBotFormFields( {
	bot,
	bots,
	disabled,
}: {
	bot?: { id: string; name: string; job?: string };
	bots: { id: string; name: string }[];
	disabled: boolean;
} ) {
	const id = useId();
	const [ name, setName ] = useState( bot?.name ?? '' );
	const [ job, setJob ] = useState( bot?.job ?? '' );
	const [ submitted, setSubmitted ] = useState( false );
	const nameInput = useRef< HTMLInputElement >( null );
	const jobInput = useRef< HTMLTextAreaElement >( null );
	const wanted = name.trim();
	// Two bots with one name can't be told apart when mentioned.
	const taken = bots.some(
		( other ) =>
			other.id !== bot?.id && other.name.toLocaleLowerCase() === wanted.toLocaleLowerCase()
	);
	const noName = ! wanted;
	// A bot that came from elsewhere may have its job in other words.
	const noJob = ! job.trim() && ! ( bot && ! bot.job );
	const nameError = taken
		? __( 'Another bot has this name' )
		: submitted && noName && __( 'Enter a name' );
	const jobError = submitted && noJob && __( 'Say what it should do' );
	return {
		name: wanted,
		job: job.trim(),
		submitted,
		nameInput,
		validate: ( otherError = false ) => {
			const incomplete = noName || taken || noJob || otherError;
			setSubmitted( incomplete );
			if ( noName || taken ) nameInput.current?.focus();
			else if ( noJob ) jobInput.current?.focus();
			return ! incomplete;
		},
		nameField: (
			<Field>
				<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Name' ) }</FieldLabel>
				<Input
					id={ `${ id }-name` }
					autoFocus
					autoComplete="off"
					maxLength={ 60 }
					placeholder={ __( 'Bookkeeper' ) }
					value={ name }
					disabled={ disabled }
					ref={ nameInput }
					aria-invalid={ !! nameError || undefined }
					aria-describedby={ nameError ? `${ id }-name-error` : undefined }
					onChange={ ( event ) => setName( event.target.value ) }
				/>
				<FieldError id={ `${ id }-name-error` }>{ nameError }</FieldError>
			</Field>
		),
		jobField: (
			<Field>
				<FieldLabel htmlFor={ `${ id }-job` }>{ __( 'What should it do?' ) }</FieldLabel>
				<Textarea
					id={ `${ id }-job` }
					rows={ 4 }
					maxLength={ 4000 }
					placeholder={ __(
						'Keep track of which clients have paid, and draft reminders for the ones who haven’t.'
					) }
					value={ job }
					disabled={ disabled }
					ref={ jobInput }
					aria-invalid={ !! jobError || undefined }
					aria-describedby={ jobError ? `${ id }-job-error` : undefined }
					onChange={ ( event ) => setJob( event.target.value ) }
				/>
				<FieldError id={ `${ id }-job-error` }>{ jobError }</FieldError>
			</Field>
		),
	};
}

// Closing a dialog doesn't stop its save, so a notice says when that fails.
export function useFailureNotice( failure: string, describe = knownErrorDescription ) {
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	return ( error: Error ) => {
		if ( closed.current ) toast.error( failure, { description: describe( error ) } );
	};
}

export function SaveError( {
	title,
	error,
	description = knownErrorDescription( error ),
}: {
	title: string;
	error: Error | null;
	description?: string;
} ) {
	return error ? (
		<Alert variant="destructive">
			<AlertTitle>{ title }</AlertTitle>
			{ description && <AlertDescription>{ description }</AlertDescription> }
		</Alert>
	) : null;
}

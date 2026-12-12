import { Button, Field, FieldError, FieldLabel, Input } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { parseStaticSiteUrl } from './static-site-source';
import styles from './style.module.css';

export function StaticSiteUrlForm( {
	disabled = false,
	onSubmit,
}: {
	disabled?: boolean;
	onSubmit: ( url: string ) => void;
} ) {
	const inputId = useId();
	const errorId = useId();
	const inputRef = useRef< HTMLInputElement >( null );
	const [ value, setValue ] = useState( '' );
	const [ error, setError ] = useState< string | null >( null );
	return (
		<form
			className={ styles.staticUrlForm }
			noValidate
			onSubmit={ ( event ) => {
				event.preventDefault();
				const url = parseStaticSiteUrl( value );
				if ( ! url ) {
					setError( __( 'Enter a website URL that starts with http:// or https://.' ) );
					inputRef.current?.focus();
					return;
				}
				setError( null );
				onSubmit( url );
			} }
		>
			<Field>
				<FieldLabel htmlFor={ inputId }>{ __( 'Import from a website URL' ) }</FieldLabel>
				<div className={ styles.staticUrlRow }>
					<Input
						ref={ inputRef }
						id={ inputId }
						type="url"
						inputMode="url"
						autoComplete="url"
						spellCheck={ false }
						placeholder="https://example.com"
						value={ value }
						disabled={ disabled }
						aria-invalid={ error ? true : undefined }
						aria-describedby={ error ? errorId : undefined }
						onChange={ ( event ) => {
							setValue( event.target.value );
							if ( error ) setError( null );
						} }
					/>
					<Button type="submit" disabled={ disabled }>
						{ __( 'Import' ) }
					</Button>
				</div>
				{ error ? <FieldError id={ errorId }>{ error }</FieldError> : null }
			</Field>
		</form>
	);
}

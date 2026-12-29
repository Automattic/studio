import {
	Field,
	FieldContent,
	FieldDescription,
	FieldError,
	FieldLabel,
	Textarea,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useId } from 'react';
import { useAboutYou, useSaveAboutYou } from '@/data/queries/use-agent-instructions';
import { SettingsGroup } from './rows';
import { useAutosavedText } from './use-autosaved-text';

export function AboutYou() {
	const { data: saved } = useAboutYou();
	const { mutate: save, isError } = useSaveAboutYou();
	const { content, setContent } = useAutosavedText( saved ?? undefined, save );
	const id = useId();

	if ( saved === undefined ) {
		return null;
	}
	return (
		<SettingsGroup title={ __( 'About you' ) }>
			<Field>
				<FieldContent>
					<FieldLabel htmlFor={ id }>{ __( 'What your bots know about you' ) }</FieldLabel>
					<FieldDescription width="full">
						{ saved === null
							? __( 'Available once you add your first bot.' )
							: __( 'All your bots read this, and add to it as they learn about you.' ) }
					</FieldDescription>
				</FieldContent>
				<Textarea
					id={ id }
					sizing="fixed"
					rows={ 10 }
					disabled={ saved === null }
					value={ content }
					onChange={ ( event ) => setContent( event.target.value ) }
				/>
				<FieldError>{ isError ? __( 'Saving failed. Please try again.' ) : null }</FieldError>
			</Field>
		</SettingsGroup>
	);
}

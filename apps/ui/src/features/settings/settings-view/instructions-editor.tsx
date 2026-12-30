import { GLOBAL_INSTRUCTIONS_MAX_LENGTH } from '@studio/agent/protocol/global-instructions-length';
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
import {
	useAgentInstructions,
	useSaveAgentInstructions,
} from '@/data/queries/use-agent-instructions';
import { SettingsHelpLink } from '../settings-help-link';
import styles from './style.module.css';
import { useAutosavedText } from './use-autosaved-text';

export function InstructionsEditor( { forBots }: { forBots?: boolean } ) {
	const { data: saved } = useAgentInstructions();
	const { mutate: save, isError } = useSaveAgentInstructions();
	const { content, setContent } = useAutosavedText( saved, save );
	const id = useId();

	if ( saved === undefined ) {
		return <div className={ styles.state }>{ __( 'Loading…' ) }</div>;
	}

	return (
		<Field>
			<FieldContent>
				<div className={ styles.instructionsHeader }>
					<FieldLabel htmlFor={ id }>{ __( 'Instructions for new chats' ) }</FieldLabel>
					<FieldDescription>
						{ `${ content.length.toLocaleString() } / ${ GLOBAL_INSTRUCTIONS_MAX_LENGTH.toLocaleString() }` }
					</FieldDescription>
				</div>
				<FieldDescription width="full">
					{ forBots
						? __( 'Say how you want all your bots to work.' )
						: __( 'Add your own guidance for WordPress Studio.' ) }{ ' ' }
					<SettingsHelpLink docsLinksKey="docsStudioCode" />
				</FieldDescription>
			</FieldContent>
			<Textarea
				id={ id }
				sizing="fixed"
				rows={ 10 }
				maxLength={ GLOBAL_INSTRUCTIONS_MAX_LENGTH }
				value={ content }
				onChange={ ( event ) => setContent( event.target.value ) }
			/>
			<FieldError>
				{ isError ? __( 'Saving the instructions failed. Please try again.' ) : null }
			</FieldError>
		</Field>
	);
}

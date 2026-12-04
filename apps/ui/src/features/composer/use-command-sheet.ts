import {
	getAiSkillCommands,
	getSlashCommandMatches,
	type SkillSlashCommand,
} from '@studio/agent/protocol/slash-commands';
import { getActiveCommand } from '@studio/ds';
import { useState } from 'react';
import { getCommandGroups } from '@/features/composer/composer-commands';

// The sheet of commands and skills: the add button opens suggestions, a slash or dollar
// fragment in the draft its matches, until Escape dismisses that text.
export function useCommandSheet( {
	value,
	commands,
	userSkills: ownSkills = [],
	isDisabled,
}: {
	value: string;
	commands: SkillSlashCommand[];
	// The user's own skills, for the site and for all sites. They show ahead of Studio's.
	userSkills?: SkillSlashCommand[];
	isDisabled: ( name: string ) => boolean;
} ) {
	const [ addOpen, setAddOpen ] = useState( false );
	const [ dismissedText, setDismissedText ] = useState< string | null >( null );
	const [ highlight, setHighlight ] = useState< string >();
	// Studio's names are reserved: a skill of the user's with one of them never loads.
	const userSkills = ownSkills.filter(
		( skill ) =>
			! [ ...commands, ...getAiSkillCommands() ].some( ( command ) => command.name === skill.name )
	);
	const skills = [
		...userSkills,
		...getAiSkillCommands().filter(
			( skill ) => ! commands.some( ( command ) => command.name === skill.name )
		),
	];
	const suggestions = getSlashCommandMatches( value, null, commands, skills );
	const open = addOpen || ( suggestions.open && dismissedText !== value );
	const groups = getCommandGroups( {
		addOpen,
		commands,
		skills,
		matches: suggestions.matches,
		searching: ! addOpen && suggestions.open && ! value.endsWith( '/' ),
		isDisabled,
	} );
	// Until the user moves it, the highlight is on the first match: the entry the
	// fragment names exactly when there is one, whichever group it shows in.
	const current = highlight ?? ( addOpen ? undefined : suggestions.matches[ 0 ]?.name );

	return {
		open,
		addOpen,
		skills,
		groups,
		highlight: current,
		setHighlight,
		activeCommand: open ? getActiveCommand( groups, current ) : undefined,
		close() {
			setAddOpen( false );
			setDismissedText( value );
		},
		onOpenChange( next: boolean, details: { reason: string } ) {
			if ( details.reason === 'trigger-press' && ! addOpen ) {
				setAddOpen( true );
				return;
			}
			setAddOpen( next );
			if ( ! next ) {
				setDismissedText( value );
			}
		},
		onDraftChange( dismissed: string | null = null ) {
			setDismissedText( dismissed );
			setHighlight( undefined );
		},
	};
}

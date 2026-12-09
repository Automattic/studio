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
	const [ addSearch, setAddSearch ] = useState< {
		start: number;
		end: number;
		fragment: string;
	} >();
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
	const searchText = addSearch ? `/${ addSearch.fragment }` : value;
	const availableCommands = commands.filter( ( command ) => ! isDisabled( command.name ) );
	const suggestions = getSlashCommandMatches( searchText, null, availableCommands, skills );
	const open = suggestions.open && ( !! addSearch || dismissedText !== value );
	const groups = getCommandGroups( {
		addOpen: !! addSearch,
		skills,
		matches: suggestions.matches,
		searching: suggestions.open && ! searchText.endsWith( '/' ),
	} );

	return {
		open,
		addSearch,
		openAdd( start: number, end: number ) {
			setAddSearch( { start, end, fragment: '' } );
			setHighlight( undefined );
		},
		updateAdd( fragment: string ) {
			setAddSearch( ( current ) => current && { ...current, fragment } );
			setHighlight( undefined );
		},
		skills,
		groups,
		highlight,
		setHighlight,
		activeCommand: open ? getActiveCommand( groups, highlight ) : undefined,
		close() {
			setAddSearch( undefined );
			setDismissedText( value );
		},
		onDraftChange( dismissed: string | null = null ) {
			setDismissedText( dismissed );
			setHighlight( undefined );
		},
	};
}

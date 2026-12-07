import {
	AnnotateIcon,
	GaugeIcon,
	MessageSquareTextIcon,
	PanelRightIcon,
	PaperclipIcon,
	PlayIcon,
	ProvidersIcon,
	SkillsIcon,
	SlidersHorizontalIcon,
	SparklesIcon,
	SquareIcon,
	SquarePenIcon,
	TagIcon,
	TrendingUpIcon,
	UnlockIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';
import type { Command, CommandGroup } from '@studio/ds';
import type { ComponentType } from 'react';

type IconMap = Partial< Record< string, ComponentType< { className?: string } > > >;

const SKILL_ICONS = new Map(
	Object.entries( {
		annotate: AnnotateIcon,
		taxonomist: TagIcon,
		'need-for-speed': GaugeIcon,
		'rank-me-up': TrendingUpIcon,
		liberate: UnlockIcon,
		'create-skill': SkillsIcon,
		feedback: MessageSquareTextIcon,
	} )
);

const COMMAND_ICONS: IconMap = {
	'add-files': PaperclipIcon,
	start: PlayIcon,
	stop: SquareIcon,
	annotate: AnnotateIcon,
	'auto-start': PlayIcon,
	auto: UnlockIcon,
	panel: PanelRightIcon,
	'connect-provider': ProvidersIcon,
	model: SlidersHorizontalIcon,
	local: PlayIcon,
	new: SquarePenIcon,
};

export function getSkillIcon( name: string ) {
	return SKILL_ICONS.get( name ) ?? SkillsIcon;
}

// The composer's own actions, offered next to the skills.
export function getComposerCommands( {
	canAutoStart,
	autoStartOn,
	canAutoMode = false,
	autoModeOn = false,
	canChooseModel,
	environment,
	canChangeEnvironment,
	panelCommand,
	siteCommand,
	canAnnotate,
	canStartNewChat,
}: {
	canAutoStart: boolean;
	autoStartOn: boolean;
	canAutoMode?: boolean;
	autoModeOn?: boolean;
	canChooseModel: boolean;
	environment: 'local' | 'live';
	canChangeEnvironment: boolean;
	panelCommand?: SkillSlashCommand;
	siteCommand?: 'start' | 'stop';
	canAnnotate?: boolean;
	canStartNewChat?: boolean;
} ): SkillSlashCommand[] {
	return [
		{
			name: 'add-files',
			displayName: __( 'Add files' ),
			description: '',
		},
		...( canStartNewChat
			? [
					{
						name: 'new',
						displayName: __( 'New chat' ),
						description: '',
					},
			  ]
			: [] ),
		...( canAnnotate
			? [
					{
						name: 'annotate',
						displayName: __( 'Annotate' ),
						description: __( 'Point or draw to suggest a change.' ),
					},
			  ]
			: [] ),
		...( siteCommand
			? [
					{
						name: siteCommand,
						displayName: siteCommand === 'start' ? __( 'Start site' ) : __( 'Stop site' ),
						description: siteCommand === 'start' ? __( 'Start this site.' ) : '',
					},
			  ]
			: [] ),
		// Before Auto-start, so `/auto` picks it.
		...( canAutoMode
			? [
					autoModeOn
						? {
								name: 'auto',
								displayName: __( 'Turn off Auto (ask for confirmations)' ),
								description: __( 'Ask before deleting or replacing work you didn’t ask for.' ),
						  }
						: {
								name: 'auto',
								displayName: __( 'Turn on Auto (skip confirmations)' ),
								description: __(
									'Act without asking, unless it could expose secrets or harm your computer.'
								),
						  },
			  ]
			: [] ),
		...( canAutoStart && ! autoStartOn
			? [
					{
						name: 'auto-start',
						displayName: __( 'Auto-start' ),
						description: __( 'Start stopped sites when you send a chat message.' ),
					},
			  ]
			: [] ),
		...( panelCommand ? [ panelCommand ] : [] ),
		...( canChooseModel
			? [
					{
						name: 'model',
						displayName: __( 'Choose model' ),
						description: __( 'Select a model for this chat.' ),
					},
			  ]
			: [] ),
		{
			name: 'connect-provider',
			displayName: __( 'Connect AI providers' ),
			description: __( 'Choose what powers chat in WordPress Studio.' ),
		},
		...( canChangeEnvironment && environment === 'live'
			? [
					{
						name: 'local',
						displayName: __( 'Work on local site' ),
						description: __( 'Work on the local site on your computer.' ),
					},
			  ]
			: [] ),
	];
}

// The add menu offers common actions; a `/fragment` also finds utility commands.
export function getCommandGroups( {
	addOpen,
	commands,
	skills,
	matches,
	searching = false,
	isDisabled,
}: {
	addOpen: boolean;
	commands: SkillSlashCommand[];
	skills: SkillSlashCommand[];
	matches: SkillSlashCommand[];
	searching?: boolean;
	isDisabled: ( name: string ) => boolean;
} ): CommandGroup[] {
	const isSkill = ( command: SkillSlashCommand ) =>
		skills.some( ( skill ) => skill.name === command.name );
	const toCommand = ( command: SkillSlashCommand ): Command => {
		return {
			value: command.name,
			label: command.displayName ?? command.name,
			description: command.description,
			icon: isSkill( command )
				? getSkillIcon( command.name )
				: COMMAND_ICONS[ command.name ] ?? SparklesIcon,
			disabled: isDisabled( command.name ),
		};
	};
	return [
		{
			label: __( 'Commands' ),
			items: ( addOpen ? commands : matches.filter( ( command ) => ! isSkill( command ) ) )
				.filter(
					( command ) => searching || ! [ 'stop', 'panel', 'model', 'new' ].includes( command.name )
				)
				.map( toCommand ),
		},
		{
			label: __( 'Skills' ),
			heading: addOpen ? __( 'Skills' ) : undefined,
			items: ( addOpen ? skills : matches.filter( isSkill ) ).map( toCommand ),
		},
	];
}

// The draft once a command replaces the `/fragment` before the cursor, and
// where the cursor goes; null when an action leaves the draft as it is.
export function applyCommandToDraft(
	value: string,
	selectionStart: number,
	selectionEnd: number,
	name: string,
	isSkill: boolean
): { text: string; cursor: number } | null {
	const before = value.slice( 0, selectionStart );
	const after = value.slice( selectionEnd );
	const fragment = /(?:^|\s)([/$][\w-]*)$/.exec( before );
	const prefix = fragment ? before.slice( 0, -fragment[ 1 ].length ) : before;
	if ( isSkill ) {
		const command = `${ prefix && ! /\s$/.test( prefix ) ? ' ' : '' }/${ name }${
			/^\s/.test( after ) ? '' : ' '
		}`;
		return {
			text: prefix + command + after,
			cursor: prefix.length + command.length + ( /^\s/.test( after ) ? 1 : 0 ),
		};
	}
	return fragment ? { text: prefix + after, cursor: prefix.length } : null;
}

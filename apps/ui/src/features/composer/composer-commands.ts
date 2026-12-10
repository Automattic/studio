import {
	UsageGaugeIcon,
	MessageSquareTextIcon,
	ModelsIcon,
	PanelRightIcon,
	PaperclipIcon,
	PlayIcon,
	SelectIcon,
	SkillsIcon,
	SparklesIcon,
	SquareIcon,
	SquarePenIcon,
	TagIcon,
	TrendingUpIcon,
	UnlockIcon,
	WordPressIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';
import type { Command, CommandGroup } from '@studio/ds';
import type { ComponentType } from 'react';

type IconMap = Partial< Record< string, ComponentType< { className?: string } > > >;

const SKILL_ICONS = new Map(
	Object.entries( {
		annotate: SelectIcon,
		taxonomist: TagIcon,
		'need-for-speed': UsageGaugeIcon,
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
	annotate: SelectIcon,
	auto: UnlockIcon,
	'site-agent': WordPressIcon,
	panel: PanelRightIcon,
	'connect-provider': ModelsIcon,
	model: ModelsIcon,
	local: PlayIcon,
	new: SquarePenIcon,
};

export function getSkillIcon( name: string ) {
	return SKILL_ICONS.get( name ) ?? SkillsIcon;
}

// The composer's own actions, offered next to the skills.
export function getComposerCommands( {
	canAutoMode = false,
	autoModeOn = false,
	canChooseModel,
	panelCommand,
	siteCommand,
	canAnnotate,
	canStartNewChat,
	siteAgentOn,
}: {
	canAutoMode?: boolean;
	autoModeOn?: boolean;
	canChooseModel: boolean;
	panelCommand?: SkillSlashCommand;
	siteCommand?: 'start' | 'stop';
	canAnnotate?: boolean;
	canStartNewChat?: boolean;
	// Experimental: whether a new chat on a live site with its own agent talks to it; without it,
	// there is no choice.
	siteAgentOn?: boolean;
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
						description: __( 'Point out a change on the preview.' ),
					},
			  ]
			: [] ),
		...( siteCommand
			? [
					{
						name: siteCommand,
						displayName: siteCommand === 'start' ? __( 'Start site' ) : __( 'Stop site' ),
						description: '',
					},
			  ]
			: [] ),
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
		...( siteAgentOn === undefined
			? []
			: [
					siteAgentOn
						? {
								name: 'site-agent',
								displayName: __( 'Talk to Studio’s agent' ),
								description: __( 'Build and edit with Studio’s tools and your chosen model.' ),
						  }
						: {
								name: 'site-agent',
								displayName: __( 'Talk to the site’s agent' ),
								description: __(
									'The site’s own agent on WordPress.com, with its memory and tools.'
								),
						  },
			  ] ),
		...( panelCommand ? [ panelCommand ] : [] ),
		...( canChooseModel
			? [
					{
						name: 'model',
						displayName: __( 'Choose model' ),
						description: __( 'For this chat.' ),
					},
			  ]
			: [] ),
		{
			name: 'connect-provider',
			displayName: __( 'Add models…' ),
			description: __( 'Use a subscription or API key.' ),
		},
	];
}

// The add menu offers common actions; a `/fragment` also finds utility commands.
export function getCommandGroups( {
	skills,
	matches,
	searching = false,
}: {
	skills: SkillSlashCommand[];
	matches: SkillSlashCommand[];
	searching?: boolean;
} ): CommandGroup[] {
	const isSkill = ( command: SkillSlashCommand ) =>
		skills.some( ( skill ) => skill.name === command.name );
	const toCommand = ( command: SkillSlashCommand ): Command => {
		const skill = isSkill( command );
		return {
			value: command.name,
			label: command.displayName ?? command.name,
			description: skill ? command.description : undefined,
			icon: skill ? getSkillIcon( command.name ) : COMMAND_ICONS[ command.name ] ?? SparklesIcon,
		};
	};
	const actions = matches
		.filter( ( command ) => ! isSkill( command ) )
		.filter(
			( command ) => searching || ! [ 'stop', 'panel', 'model', 'new' ].includes( command.name )
		)
		.map( toCommand );
	const skillItems = matches.filter( isSkill ).map( toCommand );
	return [
		{ label: __( 'Commands' ), items: actions },
		{ label: __( 'Skills' ), heading: __( 'Skills' ), items: skillItems },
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

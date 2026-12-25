import {
	UsageGaugeIcon,
	MessageSquareTextIcon,
	ModelsIcon,
	PaletteIcon,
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
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { LayoutDashboardIcon } from 'lucide-react';
import { createElement } from 'react';

import styles from './style.module.css';
import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';
import type { ChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import type { Command, CommandGroup } from '@studio/ds';
import type { ComponentType } from 'react';

type IconMap = Partial< Record< string, ComponentType< { className?: string } > > >;
export type ComposerCommand = SkillSlashCommand & { icon?: Command[ 'icon' ] };

const SKILL_ICONS = new Map(
	Object.entries( {
		annotate: SelectIcon,
		taxonomist: TagIcon,
		'need-for-speed': UsageGaugeIcon,
		'rank-me-up': TrendingUpIcon,
		liberate: UnlockIcon,
		'curate-admin': LayoutDashboardIcon,
		'work-of-art': PaletteIcon,
		'create-skill': SkillsIcon,
		feedback: MessageSquareTextIcon,
	} )
);

const COMMAND_ICONS: IconMap = {
	'add-files': PaperclipIcon,
	start: PlayIcon,
	stop: SquareIcon,
	annotate: SelectIcon,
	panel: PanelRightIcon,
	'connect-provider': ModelsIcon,
	model: ModelsIcon,
	local: PlayIcon,
	new: SquarePenIcon,
};

export function getSkillIcon( name: string ) {
	if ( name.startsWith( 'chat:' ) ) return MessageSquareTextIcon;
	return SKILL_ICONS.get( name ) ?? SkillsIcon;
}

// The composer's own actions, offered next to the skills.
export function getComposerCommands( {
	confirmationCommand,
	canChooseModel,
	canConnectProvider,
	panelCommand,
	siteCommand,
	canAnnotate,
	canStartNewChat,
}: {
	confirmationCommand?: ChatConfirmationCommand;
	canChooseModel: boolean;
	canConnectProvider: boolean;
	panelCommand?: SkillSlashCommand;
	siteCommand?: 'start' | 'stop';
	canAnnotate?: boolean;
	canStartNewChat?: boolean;
} ): ComposerCommand[] {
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
		...( confirmationCommand
			? [
					{
						name: 'auto',
						displayName: confirmationCommand.label,
						description: __( 'Site confirmations' ),
						icon: confirmationCommand.icon,
					},
			  ]
			: [] ),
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
		...( canConnectProvider
			? [
					{
						name: 'connect-provider',
						displayName: __( 'Add models…' ),
						description: __( 'Use a subscription or API key.' ),
					},
			  ]
			: [] ),
	];
}

// The add menu offers common actions; a `/fragment` also finds utility commands.
export function getCommandGroups( {
	skills,
	matches,
	searching = false,
	showCommandNames = false,
}: {
	skills: SkillSlashCommand[];
	matches: SkillSlashCommand[];
	searching?: boolean;
	showCommandNames?: boolean;
} ): CommandGroup[] {
	const isSkill = ( command: SkillSlashCommand ) =>
		skills.some( ( skill ) => skill.name === command.name );
	const toCommand = ( command: ComposerCommand ): Command => {
		const skill = isSkill( command );
		return {
			value: command.name,
			label: command.displayName ?? command.name,
			description: skill ? command.description : undefined,
			icon: skill
				? getSkillIcon( command.name )
				: command.icon ?? COMMAND_ICONS[ command.name ] ?? SparklesIcon,
			trailing:
				skill && showCommandNames && command.displayName
					? createElement( 'span', { className: styles.commandName }, `/${ command.name }` )
					: undefined,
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
		{
			label: __( 'Skills' ),
			heading: actions.length ? __( 'Skills' ) : undefined,
			items: skillItems,
		},
	];
}

export function getChatFragment( value: string, skills: SkillSlashCommand[] = [] ) {
	const fragment = /(?:^|\s)([@/][^@/$\n]*)$/.exec( value )?.[ 1 ];
	const skillName = fragment?.match( /^\/([\w-]+)\s/ )?.[ 1 ];
	if ( skillName && skills.some( ( skill ) => skill.name === skillName ) ) return undefined;
	return fragment;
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
	const mention = name.startsWith( '@[' );
	const fragment = mention
		? getChatFragment( before )
		: /(?:^|\s)([/$][\w-]*)$/.exec( before )?.[ 1 ];
	const prefix = fragment ? before.slice( 0, -fragment.length ) : before;
	if ( isSkill || mention ) {
		const command = `${ prefix && ! /\s$/.test( prefix ) ? ' ' : '' }${
			mention ? name : '/' + name
		}${ /^\s/.test( after ) ? '' : ' ' }`;
		return {
			text: prefix + command + after,
			cursor: prefix.length + command.length + ( /^\s/.test( after ) ? 1 : 0 ),
		};
	}
	return fragment ? { text: prefix + after, cursor: prefix.length } : null;
}

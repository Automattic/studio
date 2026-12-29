import { MessageSquareTextIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useSessions } from '@/data/queries/use-sessions';
import { AgentAvatar } from '@/lib/agent-avatar';
import { getSessionTitle } from '@/lib/chat-mention';
import {
	getAiSkillCommands,
	getSlashCommandMatches,
	type SkillSlashCommand,
} from '@studio/agent/protocol/slash-commands';
import { getActiveCommand } from '@studio/ds';
import { createElement, useState } from 'react';
import type { SiteAgent, SitePerson } from '@studio/providers';
import {
	getChatFragment,
	getCommandGroups,
	type ComposerCommand,
} from '@/features/composer/composer-commands';

// The sheet of commands and skills: the add button opens suggestions, a slash, dollar or @
// fragment in the draft its matches, until Escape dismisses that text.
export function useCommandSheet( {
	siteId,
	sessionId,
	value,
	bots,
	people,
	onlyMembers,
	commands,
	userSkills: ownSkills = [],
	isDisabled,
}: {
	siteId?: string;
	sessionId?: string;
	value: string;
	// The site's bots, which a message can mention.
	bots?: ( SiteAgent & { siteName?: string } )[];
	// The people a message can mention.
	people?: SitePerson[];
	// Offers nothing but those bots and people.
	onlyMembers?: boolean;
	commands: ComposerCommand[];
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
	const skills = onlyMembers
		? []
		: [
				...userSkills,
				...getAiSkillCommands().filter(
					( skill ) => ! commands.some( ( command ) => command.name === skill.name )
				),
		  ];
	const searchText = addSearch ? `/${ addSearch.fragment }` : value;
	const availableCommands = commands.filter( ( command ) => ! isDisabled( command.name ) );
	const suggestions = getSlashCommandMatches( searchText, null, availableCommands, skills );
	const { data: sessions } = useSessions();
	const { capabilities } = useConnector();
	const mention =
		( onlyMembers || ( capabilities.chatMentions && ( siteId || bots?.length ) ) ) && ! addSearch
			? getChatFragment( value, skills )
			: undefined;
	const query = mention?.slice( 1 ).toLocaleLowerCase() ?? '';
	const date = mention
		? new Intl.DateTimeFormat( undefined, {
				month: 'short',
				day: 'numeric',
				hour: 'numeric',
				minute: '2-digit',
		  } )
		: undefined;
	const chats =
		mention && siteId && ! onlyMembers
			? ( sessions ?? [] ).flatMap( ( chat ) => {
					if (
						chat.ownerSiteId !== siteId ||
						chat.id === sessionId ||
						chat.archived ||
						! ( chat.title || chat.firstPrompt )
					)
						return [];
					const label = getSessionTitle( chat ).replace( /\s+/g, ' ' ).trim();
					if ( ! label.toLocaleLowerCase().includes( query ) ) return [];
					const title = label.replace( /\]/g, '］' ).slice( 0, 100 );
					return [
						{
							value: 'chat:' + chat.id,
							label,
							description: date?.format( new Date( chat.updatedAt ) ),
							icon: MessageSquareTextIcon,
							token: '@[' + title + '](chat:' + chat.id + ')',
						},
					];
			  } )
			: [];
	const matchMembers = (
		type: 'bot' | 'user',
		members: { id: string; name: string; icon?: string; siteName?: string }[]
	) =>
		members.flatMap( ( { id, name, icon, siteName } ) => {
			const label = name.replace( /\s+/g, ' ' ).trim() || id;
			if ( ! mention?.startsWith( '@' ) ) return [];
			if ( ! [ id, label ].some( ( text ) => text.toLocaleLowerCase().includes( query ) ) )
				return [];
			const title = label.replace( /\]/g, '］' ).slice( 0, 100 );
			return [
				{
					value: type + ':' + id,
					label,
					// Tells members of the same name apart.
					description: members.some( ( member ) => member.id !== id && member.name === name )
						? siteName ?? id
						: undefined,
					icon: createElement( AgentAvatar, { name: label, icon } ),
					token: '@[' + title + '](' + type + ':' + id + ')',
				},
			];
		} );
	const mentionedPeople = matchMembers( 'user', people ?? [] );
	const mentionedBots = matchMembers( 'bot', bots ?? [] );
	const open =
		( mentionedPeople.length > 0 ||
			mentionedBots.length > 0 ||
			chats.length > 0 ||
			suggestions.open ) &&
		( !! addSearch || dismissedText !== value );
	const groups = getCommandGroups( {
		skills,
		matches: suggestions.matches,
		searching: suggestions.open && ! searchText.endsWith( '/' ),
		showCommandNames: ! addSearch,
	} );
	if ( mentionedPeople.length ) {
		groups.push( { label: __( 'People' ), heading: __( 'People' ), items: mentionedPeople } );
	}
	if ( mentionedBots.length ) {
		groups.push( { label: __( 'Bots' ), heading: __( 'Bots' ), items: mentionedBots } );
	}
	if ( chats.length ) {
		groups.push( {
			label: __( 'Chats' ),
			heading: groups.some( ( group ) => group.items.length ) ? __( 'Chats' ) : undefined,
			items: chats,
		} );
	}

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
		mentions: [ ...mentionedPeople, ...mentionedBots, ...chats ],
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

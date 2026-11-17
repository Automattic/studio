import { getMessageSearchQuery } from '@studio/agent/protocol/sessions/message-search';
import { useQuery } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { SearchIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useConnector, type AiSessionSummary } from '@/data/core';
import { getSessionTitle } from '@/features/chats';
import { groupCommands, matchCommands } from '@/features/commands/command-search';
import { ChatIcon } from '@/lib/icons';
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Dialog,
	DialogContent,
	CommandList,
	getActiveCommand,
	handleCommandKey,
} from '@/lib/ui';
import styles from './style.module.css';
import type { PaletteChat, PaletteCommand } from '@/features/commands/studio-commands';

export type PaletteProps = {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	commands: PaletteCommand[];
	chats: PaletteChat[];
	openChat: ( session: AiSessionSummary, messageId?: string ) => void;
};

export function PaletteDialog( { open, onOpenChange, commands, chats, openChat }: PaletteProps ) {
	const [ query, setQuery ] = useState( '' );
	const [ highlight, setHighlight ] = useState< string >();
	const listId = useId();
	const connector = useConnector();
	const term = getMessageSearchQuery( query );
	const [ debounced, setDebounced ] = useState( '' );
	useEffect( () => {
		const timer = setTimeout( () => setDebounced( term ), 200 );
		return () => clearTimeout( timer );
	}, [ term ] );
	const sessionIds = chats.map( ( { session } ) => session.id );
	const searching = open && term === debounced && term.length >= 2 && !! sessionIds.length;
	const {
		data: results = [],
		isFetching,
		isError,
	} = useQuery( {
		queryKey: [ 'message-search', debounced, sessionIds ],
		queryFn: () => connector.searchMessages( debounced, sessionIds ),
		enabled: searching,
		retry: false,
	} );
	const byId = new Map( chats.map( ( { session } ) => [ session.id, session ] ) );
	const messages = searching
		? results.flatMap< PaletteCommand >( ( { sessionId, entryId, snippet } ) => {
				const session = byId.get( sessionId );
				return session
					? [
							{
								id: `message:${ sessionId }:${ entryId }`,
								group: 'messages',
								label: snippet,
								description: getSessionTitle( session ),
								icon: ChatIcon,
								run: () => openChat( session, entryId ),
							},
					  ]
					: [];
		  } )
		: [];
	const matches = [ ...matchCommands( commands, query ), ...messages ];
	const groups = groupCommands( matches );
	const active = getActiveCommand( groups, highlight );

	const run = ( id: string ) => {
		onOpenChange( false );
		matches.find( ( command ) => command.id === id )?.run();
	};

	return (
		<Dialog
			open={ open }
			onOpenChange={ onOpenChange }
			onOpenChangeComplete={ ( isOpen ) => {
				if ( ! isOpen ) {
					setQuery( '' );
					setDebounced( '' );
				}
			} }
		>
			<DialogContent
				className={ styles.popup }
				motion="none"
				aria-label={ __( 'Command palette' ) }
			>
				<InputGroup variant="commands" className={ styles.input }>
					<InputGroupInput
						role="combobox"
						aria-autocomplete="list"
						aria-expanded
						aria-controls={ listId }
						aria-activedescendant={ active ? `${ listId }-${ active.value }` : undefined }
						placeholder={ __( 'Search commands' ) }
						aria-label={ __( 'Search commands' ) }
						value={ query }
						onChange={ ( event ) => {
							setQuery( event.target.value );
							setHighlight( undefined );
						} }
						onKeyDown={ ( event ) =>
							handleCommandKey( event, groups, active?.value, setHighlight, run )
						}
					/>
					<InputGroupAddon>
						<SearchIcon className={ styles.icon } />
					</InputGroupAddon>
				</InputGroup>
				<CommandList
					className={ styles.list }
					id={ listId }
					label={ __( 'Commands' ) }
					size="default"
					groups={ groups }
					highlighted={ active?.value }
					onHighlight={ setHighlight }
					onSelect={ run }
					empty={
						<div className={ styles.empty }>
							<p role="status" className={ styles.emptyLabel }>
								{ searching && isError
									? __( 'Could not search messages.' )
									: term.length >= 2 && sessionIds.length && ( term !== debounced || isFetching )
									? __( 'Searching messages…' )
									: __( 'No commands found.' ) }
							</p>
							<hr className={ styles.divider } aria-hidden="true" />
							<p className={ styles.haiku }>
								{ __( 'From many, one tool.\nFind strength in community\nfor a better web.' ) }
							</p>
						</div>
					}
				/>
			</DialogContent>
		</Dialog>
	);
}

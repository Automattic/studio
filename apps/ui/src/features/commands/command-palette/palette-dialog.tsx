import {
	getMessageSearchQuery,
	MESSAGE_SEARCH_RESULT_LIMIT,
} from '@studio/agent/protocol/sessions/message-search';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { SearchIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useConnector, type AiSessionSummary, type SiteDetails } from '@/data/core';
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
	sites: SiteDetails[];
	searchableSessions: AiSessionSummary[];
	openChat: ( session: AiSessionSummary, messageId?: string ) => void;
};

function highlightMatches( text: string, query: string ) {
	const words = query.split( /\s+/ ).filter( Boolean );
	const normalized = text.toLowerCase();
	const parts = [];
	let position = 0;
	while ( position < text.length ) {
		const matches = words
			.map( ( word ) => ( { word, index: normalized.indexOf( word, position ) } ) )
			.filter( ( match ) => match.index >= 0 )
			.sort( ( a, b ) => a.index - b.index || b.word.length - a.word.length );
		const match = matches[ 0 ];
		if ( ! match ) {
			parts.push( text.slice( position ) );
			break;
		}
		parts.push( text.slice( position, match.index ) );
		parts.push(
			<mark className={ styles.match } key={ match.index }>
				{ text.slice( match.index, match.index + match.word.length ) }
			</mark>
		);
		position = match.index + match.word.length;
	}
	return parts;
}

export function PaletteDialog( {
	open,
	onOpenChange,
	commands,
	sites,
	searchableSessions,
	openChat,
}: PaletteProps ) {
	const [ query, setQuery ] = useState( '' );
	const [ highlight, setHighlight ] = useState< string >();
	const listId = useId();
	const connector = useConnector();
	const queryClient = useQueryClient();
	const term = getMessageSearchQuery( query );
	const [ debounced, setDebounced ] = useState( '' );
	useEffect( () => {
		const timer = setTimeout( () => setDebounced( term ), 200 );
		return () => clearTimeout( timer );
	}, [ term ] );
	useEffect( () => {
		if ( ! open || term !== debounced ) {
			void queryClient.cancelQueries( { queryKey: [ 'message-search' ] } );
		}
	}, [ open, term, debounced, queryClient ] );
	const sessionIds = searchableSessions.map( ( session ) => session.id );
	const sessionVersions = searchableSessions.map( ( session ) => [
		session.id,
		session.updatedAt,
		session.eventCount,
	] );
	const searching = open && term === debounced && term.length >= 2 && !! sessionIds.length;
	const {
		data: results = [],
		isFetching,
		isError,
	} = useQuery( {
		queryKey: [ 'message-search', debounced, sessionVersions ],
		queryFn: ( { signal } ) => connector.searchMessages( debounced, sessionIds, signal ),
		enabled: searching,
		retry: false,
		gcTime: 0,
		meta: { persist: false },
	} );
	const byId = new Map( searchableSessions.map( ( session ) => [ session.id, session ] ) );
	const messages = searching
		? results
				.slice( 0, MESSAGE_SEARCH_RESULT_LIMIT )
				.flatMap< PaletteCommand >( ( { sessionId, entryId, snippet } ) => {
					const session = byId.get( sessionId );
					return session
						? [
								{
									id: `message:${ sessionId }:${ entryId }`,
									group: 'chats',
									label: snippet,
									labelContent: highlightMatches( snippet, term ),
									description: [
										findAiSessionOwnerSite( sites, session )?.name,
										getSessionTitle( session ),
										session.archived ? __( 'Archived' ) : undefined,
									]
										.filter( Boolean )
										.join( ' · ' ),
									layout: 'stacked',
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
				{ searching && results.length > MESSAGE_SEARCH_RESULT_LIMIT ? (
					<p className={ styles.moreResults } role="status">
						{ __( 'More matches found. Refine your search to see them.' ) }
					</p>
				) : null }
			</DialogContent>
		</Dialog>
	);
}

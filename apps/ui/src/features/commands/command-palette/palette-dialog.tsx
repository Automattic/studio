import {
	getMessageSearchQuery,
	MESSAGE_SEARCH_RESULT_LIMIT,
} from '@studio/agent/protocol/sessions/message-search';
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Spinner,
	Dialog,
	DialogContent,
	CommandList,
	getActiveCommand,
	handleCommandKey,
} from '@studio/ds';
import { SearchIcon } from '@studio/ds/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useConnector } from '@/data/core';
import { groupCommands, matchCommands } from '@/features/commands/command-search';
import styles from './style.module.css';
import type { PaletteChat, PaletteCommand } from '@/features/commands/studio-commands';

export type PaletteProps = {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	commands: PaletteCommand[];
	chats: PaletteChat[];
};

export function PaletteDialog( { open, onOpenChange, commands, chats }: PaletteProps ) {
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
	const sessionIds = useMemo( () => chats.map( ( { session } ) => session.id ), [ chats ] );
	const sessionVersions = useMemo(
		() => chats.map( ( { session } ) => [ session.id, session.updatedAt, session.eventCount ] ),
		[ chats ]
	);
	const canSearch =
		connector.capabilities.localMachine && term.length >= 2 && sessionIds.length > 0;
	const searching = open && canSearch && term === debounced;
	const { data: results, isFetching } = useQuery( {
		queryKey: [ 'message-search', debounced, searching ? sessionVersions : null ],
		queryFn: ( { signal } ) => connector.searchMessages( debounced, sessionIds, signal ),
		enabled: searching,
		retry: false,
		gcTime: 0,
		meta: { persist: false },
	} );
	const matches = useMemo( () => {
		const local = matchCommands( commands, query );
		if ( ! searching || ! results?.length ) return local;
		const excerpts = new Map(
			results
				.slice( 0, MESSAGE_SEARCH_RESULT_LIMIT )
				.map( ( { sessionId, snippet } ) => [ `chat-${ sessionId }`, snippet ] )
		);
		const matches = local.map( ( command ) => {
			const excerpt = excerpts.get( command.id );
			if ( ! excerpt ) return command;
			excerpts.delete( command.id );
			return { ...command, excerpt };
		} );
		for ( const command of commands ) {
			const excerpt = excerpts.get( command.id );
			if ( excerpt ) matches.push( { ...command, excerpt } );
		}
		return matches;
	}, [ commands, query, results, searching ] );
	const groups = useMemo( () => groupCommands( matches ), [ matches ] );
	const active = getActiveCommand( groups, highlight );

	const run = ( id: string ) => {
		// Restore the dialog’s accessibility attributes before a command hides another pane.
		flushSync( () => onOpenChange( false ) );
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
					layout="palette"
					groups={ groups }
					highlighted={ active?.value }
					onHighlight={ setHighlight }
					onSelect={ run }
					empty={
						canSearch && ( term !== debounced || isFetching ) ? (
							<div className={ styles.emptyLabel }>
								<Spinner aria-label={ __( 'Searching chats…' ) } />
							</div>
						) : (
							<div className={ styles.empty }>
								<p role="status" className={ styles.emptyLabel }>
									{ __( 'Nothing found.' ) }
								</p>
								<hr className={ styles.divider } aria-hidden="true" />
								<p className={ styles.haiku }>
									{ __( 'From many, one tool.\nFind strength in community\nfor a better web.' ) }
								</p>
							</div>
						)
					}
				/>
			</DialogContent>
		</Dialog>
	);
}

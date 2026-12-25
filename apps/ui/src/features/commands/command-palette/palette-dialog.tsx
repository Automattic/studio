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
import { ChevronDownIcon, SearchIcon } from '@studio/ds/icons';
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useConnector } from '@/data/core';
import { groupCommands, matchCommands } from '@/features/commands/command-search';
import { isImeComposing } from '@/lib/keyboard';
import styles from './style.module.css';
import type { PaletteChat, PaletteCommand } from '@/features/commands/studio-commands';

const PAGE_SIZE = 20;
const SHOW_MORE = 'show-more';

export type PaletteProps = {
	scope?: { searchLabel: string; listLabel: string; emptyLabel: string };
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	commands: PaletteCommand[];
	chats: PaletteChat[];
};

export function PaletteDialog( { open, onOpenChange, commands, chats, scope }: PaletteProps ) {
	const searchLabel = scope?.searchLabel ?? __( 'Search commands' );
	const scoped = !! scope;
	const [ limit, setLimit ] = useState( PAGE_SIZE );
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
	const searchKey = useMemo( () => {
		const queryKey = [ 'message-search', debounced, searching ? sessionVersions : null ];
		return { queryKey, queryHash: hashKey( queryKey ) };
	}, [ debounced, searching, sessionVersions ] );
	const { data: results, isFetching } = useQuery( {
		...searchKey,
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
	const groups = useMemo( () => {
		const groups = groupCommands( scoped ? matches.slice( 0, limit ) : matches );
		if ( scoped && matches.length > limit ) {
			groups[ 0 ].items.push( {
				value: SHOW_MORE,
				label: __( 'Show more' ),
				icon: ChevronDownIcon,
			} );
		}
		return groups;
	}, [ matches, scoped, limit ] );
	const active = getActiveCommand( groups, highlight );

	const run = useCallback(
		( id: string ) => {
			if ( id === SHOW_MORE ) {
				setHighlight( matches[ limit ]?.id );
				setLimit( limit + PAGE_SIZE );
				return;
			}
			// Restore the dialog’s accessibility attributes before a command hides another pane.
			flushSync( () => onOpenChange( false ) );
			matches.find( ( command ) => command.id === id )?.run();
		},
		[ matches, limit, onOpenChange ]
	);

	return (
		<Dialog
			open={ open }
			onOpenChange={ onOpenChange }
			onOpenChangeComplete={ ( isOpen ) => {
				if ( ! isOpen ) {
					setQuery( '' );
					setDebounced( '' );
					setHighlight( undefined );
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
						placeholder={ searchLabel }
						aria-label={ searchLabel }
						value={ query }
						onChange={ ( event ) => {
							setQuery( event.target.value );
							setLimit( PAGE_SIZE );
							setHighlight( undefined );
						} }
						onKeyDown={ ( event ) => {
							if ( ! isImeComposing( event ) ) {
								handleCommandKey( event, groups, active?.value, setHighlight, run );
							}
						} }
					/>
					<InputGroupAddon>
						<SearchIcon className={ styles.icon } />
					</InputGroupAddon>
				</InputGroup>
				<CommandList
					className={ styles.list }
					id={ listId }
					label={ scope?.listLabel ?? __( 'Commands' ) }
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
									{ scope?.emptyLabel ?? __( 'Nothing found.' ) }
								</p>
								{ ! scoped && (
									<>
										<hr className={ styles.divider } aria-hidden="true" />
										<p className={ styles.haiku }>
											{ __(
												'From many, one tool.\nFind strength in community\nfor a better web.'
											) }
										</p>
									</>
								) }
							</div>
						)
					}
				/>
			</DialogContent>
		</Dialog>
	);
}

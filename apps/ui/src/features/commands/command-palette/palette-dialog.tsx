import { SearchIcon } from '@studio/ds/icons';
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Dialog,
	DialogContent,
	CommandList,
	getActiveCommand,
	handleCommandKey,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';

import { flushSync } from 'react-dom';
import { useId, useState } from 'react';
import { groupCommands, matchCommands } from '@/features/commands/command-search';
import styles from './style.module.css';
import type { PaletteCommand } from '@/features/commands/studio-commands';

export type PaletteProps = {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	commands: PaletteCommand[];
};

export function PaletteDialog( { open, onOpenChange, commands }: PaletteProps ) {
	const [ query, setQuery ] = useState( '' );
	const [ highlight, setHighlight ] = useState< string >();
	const listId = useId();
	const matches = matchCommands( commands, query );
	const groups = groupCommands( matches );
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
						<div className={ styles.empty }>
							<p className={ styles.emptyLabel }>{ __( 'No commands found.' ) }</p>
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

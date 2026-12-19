import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReorderableList } from './index';

type Item = { id: string; label: string };

const ITEMS: Item[] = [
	{ id: 'a', label: 'Alpha' },
	{ id: 'b', label: 'Bravo' },
	{ id: 'c', label: 'Charlie' },
];

function WholeRowList( {
	disabled = false,
	onReorder,
	withHandle = false,
}: {
	disabled?: boolean;
	onReorder?: ( nextIds: string[], movedId: string ) => void;
	withHandle?: boolean;
} ) {
	const [ items, setItems ] = useState( ITEMS );
	return (
		<ReorderableList
			items={ items }
			getItemId={ ( item ) => item.id }
			getItemLabel={ ( item ) => item.label }
			disabled={ disabled }
			excludeSelector="[data-reorder-exclude]"
			handleSelector={ withHandle ? '[data-handle]' : undefined }
			onReorder={ ( nextIds, movedId ) => {
				onReorder?.( nextIds, movedId );
				setItems( nextIds.map( ( id ) => items.find( ( item ) => item.id === id )! ) );
			} }
			renderItem={ ( item, props ) => (
				<li { ...props }>
					{ withHandle ? (
						<button type="button" data-handle="">
							Reorder { item.label }
						</button>
					) : null }
					<button type="button">{ item.label }</button>
					<span tabIndex={ -1 }>{ item.label } details</span>
					<span data-reorder-exclude="">
						<button type="button">Actions for { item.label }</button>
					</span>
					<input aria-label={ `Rename ${ item.label }` } />
					<div role="menu">
						<button type="button" role="menuitem">
							Menu for { item.label }
						</button>
					</div>
				</li>
			) }
		/>
	);
}

const order = () =>
	screen.getAllByRole( 'listitem' ).map( ( row ) => row.getAttribute( 'data-reorder-id' ) );

describe( 'ReorderableList keyboard reordering', () => {
	beforeEach( () => {
		Element.prototype.scrollIntoView ??= () => {};
	} );

	it( 'moves a whole-row item up and down, keeps focus, and announces the new position', async () => {
		const user = userEvent.setup();
		const onReorder = vi.fn();
		render( <WholeRowList onReorder={ onReorder } /> );
		const bravo = screen.getByRole( 'button', { name: 'Bravo' } );
		bravo.focus();

		await user.keyboard( '{ArrowUp}' );
		expect( onReorder ).toHaveBeenLastCalledWith( [ 'b', 'a', 'c' ], 'b' );
		expect( order() ).toEqual( [ 'b', 'a', 'c' ] );
		await waitFor( () => expect( bravo ).toHaveFocus() );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent( 'Bravo moved to position 1 of 3' );

		await user.keyboard( '{ArrowDown}' );
		expect( onReorder ).toHaveBeenLastCalledWith( [ 'a', 'b', 'c' ], 'b' );
		expect( order() ).toEqual( [ 'a', 'b', 'c' ] );
		await waitFor( () => expect( bravo ).toHaveFocus() );
		expect( screen.getByRole( 'status' ) ).toHaveTextContent( 'Bravo moved to position 2 of 3' );
	} );

	it( 'does not move past either end of the list', async () => {
		const user = userEvent.setup();
		const onReorder = vi.fn();
		render( <WholeRowList onReorder={ onReorder } /> );
		screen.getByRole( 'button', { name: 'Alpha' } ).focus();
		await user.keyboard( '{ArrowUp}' );
		screen.getByRole( 'button', { name: 'Charlie' } ).focus();
		await user.keyboard( '{ArrowDown}' );
		expect( onReorder ).not.toHaveBeenCalled();
		expect( order() ).toEqual( [ 'a', 'b', 'c' ] );
	} );

	it( 'blocks keyboard reordering while the list is disabled', async () => {
		const user = userEvent.setup();
		const onReorder = vi.fn();
		render( <WholeRowList disabled onReorder={ onReorder } /> );
		screen.getByRole( 'button', { name: 'Bravo' } ).focus();
		await user.keyboard( '{ArrowUp}' );
		expect( onReorder ).not.toHaveBeenCalled();
		expect( order() ).toEqual( [ 'a', 'b', 'c' ] );
	} );

	it( 'ignores Shift+Arrow so range selection can use it', () => {
		const onReorder = vi.fn();
		render( <WholeRowList onReorder={ onReorder } /> );
		const bravo = screen.getByRole( 'button', { name: 'Bravo' } );
		bravo.focus();
		fireEvent.keyDown( bravo, { key: 'ArrowDown', shiftKey: true } );
		expect( onReorder ).not.toHaveBeenCalled();
		expect( order() ).toEqual( [ 'a', 'b', 'c' ] );
	} );

	it( 'ignores arrows on nested excluded controls, inputs, and menu items', async () => {
		const user = userEvent.setup();
		const onReorder = vi.fn();
		render( <WholeRowList onReorder={ onReorder } /> );

		screen.getByRole( 'button', { name: 'Actions for Bravo' } ).focus();
		await user.keyboard( '{ArrowUp}' );
		screen.getByRole( 'textbox', { name: 'Rename Bravo' } ).focus();
		await user.keyboard( '{ArrowDown}' );
		screen.getByRole( 'menuitem', { name: 'Menu for Bravo' } ).focus();
		await user.keyboard( '{ArrowUp}' );

		expect( onReorder ).not.toHaveBeenCalled();
		expect( order() ).toEqual( [ 'a', 'b', 'c' ] );
	} );

	it( 'leaves arrows on a programmatically focused child alone', () => {
		const onReorder = vi.fn();
		render( <WholeRowList onReorder={ onReorder } /> );
		const details = screen.getByText( 'Bravo details' );
		details.focus();
		expect( fireEvent.keyDown( details, { key: 'ArrowUp' } ) ).toBe( true );
		expect( onReorder ).not.toHaveBeenCalled();
	} );

	it( 'does not pull focus back after the user moves on', async () => {
		render( <WholeRowList /> );
		const bravo = screen.getByRole( 'button', { name: 'Bravo' } );
		bravo.focus();
		fireEvent.keyDown( bravo, { key: 'ArrowDown' } );
		const alpha = screen.getByRole( 'button', { name: 'Alpha' } );
		alpha.focus();
		await new Promise( requestAnimationFrame );
		expect( alpha ).toHaveFocus();
	} );

	it.each( [ true, false ] )(
		'leaves modified and composing arrows alone (handle %s)',
		( withHandle ) => {
			const onReorder = vi.fn();
			render( <WholeRowList withHandle={ withHandle } onReorder={ onReorder } /> );
			const button = screen.getByRole( 'button', { name: withHandle ? 'Reorder Bravo' : 'Bravo' } );
			button.focus();
			for ( const modifier of [ 'shiftKey', 'altKey', 'ctrlKey', 'metaKey', 'isComposing' ] ) {
				expect( fireEvent.keyDown( button, { key: 'ArrowDown', [ modifier ]: true } ) ).toBe(
					true
				);
			}
			expect( onReorder ).not.toHaveBeenCalled();
		}
	);

	it( 'still requires the handle when a handle selector is set', async () => {
		const user = userEvent.setup();
		const onReorder = vi.fn();
		render( <WholeRowList withHandle onReorder={ onReorder } /> );

		screen.getByRole( 'button', { name: 'Bravo' } ).focus();
		await user.keyboard( '{ArrowUp}' );
		expect( onReorder ).not.toHaveBeenCalled();

		screen.getByRole( 'button', { name: 'Reorder Bravo' } ).focus();
		await user.keyboard( '{ArrowUp}' );
		expect( onReorder ).toHaveBeenCalledWith( [ 'b', 'a', 'c' ], 'b' );
	} );
} );

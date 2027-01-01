import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CommandList } from './index';

it( 'moves the selection past disabled commands and uses the current handlers', () => {
	const commands = [
		{ value: 'a', label: 'Alpha', icon: <span /> },
		{ value: 'b', label: 'Bravo', icon: <span />, disabled: true },
		{ value: 'c', label: 'Charlie', icon: <span /> },
	];
	const props = {
		label: 'Commands',
		groups: [ { label: 'Sites', items: commands } ],
		onHighlight: vi.fn(),
		onSelect: vi.fn(),
	};
	const { rerender } = render( <CommandList { ...props } /> );
	const list = screen.getByRole( 'listbox' );
	const option = ( name: string ) => screen.getByRole( 'option', { name } );
	const selected = () => screen.getByRole( 'option', { selected: true } );
	expect( selected() ).toBe( option( 'Alpha' ) );
	fireEvent.click( option( 'Bravo' ) );
	expect( props.onSelect ).not.toHaveBeenCalled();
	fireEvent.keyDown( list, { key: 'ArrowDown' } );
	expect( props.onHighlight ).toHaveBeenCalledWith( 'c' );
	rerender( <CommandList { ...props } highlighted="c" /> );
	expect( selected() ).toBe( option( 'Charlie' ) );
	expect( list ).toHaveAttribute( 'aria-activedescendant', selected().id );

	const onSelect = vi.fn();
	rerender( <CommandList { ...props } highlighted="c" onSelect={ onSelect } /> );
	fireEvent.click( option( 'Alpha' ) );
	expect( onSelect ).toHaveBeenCalledWith( 'a' );
	expect( props.onSelect ).not.toHaveBeenCalled();

	const groups = [ { label: 'Sites', items: [ { ...commands[ 0 ], label: 'Updated' } ] } ];
	rerender( <CommandList { ...props } highlighted="c" groups={ groups } /> );
	expect( selected() ).toBe( option( 'Updated' ) );
	expect( list ).toHaveAttribute( 'aria-activedescendant', selected().id );
} );

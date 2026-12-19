import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CloudIcon, GlobeIcon } from '../../icons';
import { Root, Item } from './index';

it( 'gives each action a single keyboard target and a separate description', async () => {
	const user = userEvent.setup();
	const select = vi.fn();
	render(
		<Root aria-label="Destinations">
			<Item icon={ <GlobeIcon /> } label="First" description="Unavailable" disabled />
			<Item icon={ <CloudIcon /> } label="Second" description="Ready" onClick={ select } />
		</Root>
	);
	const group = within( screen.getByRole( 'group', { name: 'Destinations' } ) );
	const next = group.getByRole( 'button', { name: 'Second' } );
	expect( next ).toHaveAccessibleDescription( 'Ready' );
	await user.tab();
	expect( next ).toHaveFocus();
	await user.keyboard( '{Enter}' );
	expect( select ).toHaveBeenCalledOnce();
} );

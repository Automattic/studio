import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { PublishedTime } from './published-time';

beforeEach( () => {
	vi.spyOn( Date, 'now' ).mockReturnValue( new Date( 2026, 10, 19, 12 ).getTime() );
} );

afterEach( () => vi.restoreAllMocks() );

it.each( [
	{ date: new Date( 2026, 10, 19, 12 ), label: 'Last updated just now' },
	{ date: new Date( 2026, 10, 19, 11, 55 ), label: 'Last updated 5 minutes ago' },
	{ date: new Date( 2026, 10, 19, 10 ), label: 'Last updated 2 hours ago' },
	{ date: new Date( 2026, 10, 18, 23, 59 ), label: 'Last updated on Nov 18' },
	{ date: new Date( 2025, 10, 18, 12 ), label: 'Last updated on Nov 18, 2025' },
] )( 'shows "$label"', async ( { date, label } ) => {
	renderWithProviders( <PublishedTime timestamp={ date.toISOString() } /> );
	const note = await screen.findByText( label );
	expect( note ).toHaveAttribute( 'datetime', date.toISOString() );
} );

it( 'shows the exact publish time on keyboard focus', async () => {
	const user = userEvent.setup();
	renderWithProviders(
		<PublishedTime timestamp={ new Date( 2026, 10, 19, 10, 5 ).toISOString() } />
	);
	const note = await screen.findByText( 'Last updated 1 hour ago' );
	expect( note ).toHaveAccessibleDescription( 'Thursday, November 19, 2026 at 10:05 AM' );
	await user.tab();
	expect( note ).toHaveFocus();
	expect( await screen.findByText( 'Thursday, November 19, 2026 at 10:05 AM' ) ).toBeVisible();
} );

it( 'does not display an invalid publish time', async () => {
	renderWithProviders(
		<div aria-label="Published time">
			<PublishedTime timestamp="invalid" />
		</div>
	);
	await screen.findByLabelText( 'Published time' );
	expect( screen.queryByRole( 'time' ) ).not.toBeInTheDocument();
} );

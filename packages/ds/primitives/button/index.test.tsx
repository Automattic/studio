import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { TooltipProvider } from '../tooltip';
import { Button, IconButton } from './index';

it( 'defaults Button to type="button"', () => {
	render( <Button>Save</Button> );
	expect( screen.getByRole( 'button', { name: 'Save' } ) ).toHaveAttribute( 'type', 'button' );
} );

it( 'keeps the action name when a caller spreads conflicting ARIA attributes', async () => {
	const user = userEvent.setup();
	render(
		<TooltipProvider delay={ 0 }>
			<span id="other">Other</span>
			<IconButton
				icon={ <span aria-hidden="true">★</span> }
				label="Copy"
				{ ...{ 'aria-label': 'Override', 'aria-labelledby': 'other' } }
			/>
		</TooltipProvider>
	);

	const button = screen.getByRole( 'button', { name: 'Copy' } );
	expect( button ).toHaveAccessibleName( 'Copy' );
	expect( screen.queryByRole( 'button', { name: 'Override' } ) ).not.toBeInTheDocument();

	await user.hover( button );
	expect(
		await screen.findByText( 'Copy', { selector: '[data-slot=tooltip-content]' } )
	).toBeVisible();
} );

it( 'keeps the copy action named while the tooltip confirms success', async () => {
	const user = userEvent.setup();
	render(
		<TooltipProvider delay={ 0 }>
			<IconButton
				icon={ <span aria-hidden="true">★</span> }
				label="Copy invite link"
				tooltipLabel="Copied"
			/>
		</TooltipProvider>
	);
	const button = screen.getByRole( 'button', { name: 'Copy invite link' } );
	await user.hover( button );
	expect(
		await screen.findByText( 'Copied', { selector: '[data-slot=tooltip-content]' } )
	).toBeVisible();
	expect( button ).toHaveAccessibleName( 'Copy invite link' );
} );

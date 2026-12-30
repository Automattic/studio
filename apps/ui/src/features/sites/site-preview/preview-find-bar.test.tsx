import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PreviewFindBar } from './preview-find-bar';

it( 'searches, steps through matches, and closes from the keyboard', async () => {
	const user = userEvent.setup();
	const onQueryChange = vi.fn();
	const onNext = vi.fn();
	const onPrevious = vi.fn();
	const onClose = vi.fn();
	const view = render(
		<PreviewFindBar
			query=""
			matches={ 0 }
			activeMatch={ 0 }
			focusNonce={ 1 }
			onQueryChange={ onQueryChange }
			onNext={ onNext }
			onPrevious={ onPrevious }
			onClose={ onClose }
		/>
	);
	const input = screen.getByRole( 'textbox', { name: 'Find in page' } );
	expect( input ).toHaveFocus();
	await user.type( input, 'Hello' );
	expect( onQueryChange ).toHaveBeenCalled();

	view.rerender(
		<PreviewFindBar
			query="Hello"
			matches={ 3 }
			activeMatch={ 1 }
			focusNonce={ 1 }
			onQueryChange={ onQueryChange }
			onNext={ onNext }
			onPrevious={ onPrevious }
			onClose={ onClose }
		/>
	);
	expect( screen.getByText( '1 of 3' ) ).toBeVisible();
	await user.click( screen.getByRole( 'button', { name: 'Next match' } ) );
	await user.click( screen.getByRole( 'button', { name: 'Previous match' } ) );
	expect( onNext ).toHaveBeenCalledOnce();
	expect( onPrevious ).toHaveBeenCalledOnce();

	input.focus();
	await user.keyboard( '{Enter}' );
	await user.keyboard( '{Shift>}{Enter}{/Shift}' );
	expect( onNext ).toHaveBeenCalledTimes( 2 );
	expect( onPrevious ).toHaveBeenCalledTimes( 2 );

	await user.keyboard( '{Escape}' );
	expect( onClose ).toHaveBeenCalledOnce();
} );

it( 'reports when the page has no matches', () => {
	render(
		<PreviewFindBar
			query="missing"
			matches={ 0 }
			activeMatch={ 0 }
			focusNonce={ 1 }
			onQueryChange={ vi.fn() }
			onNext={ vi.fn() }
			onPrevious={ vi.fn() }
			onClose={ vi.fn() }
		/>
	);
	expect( screen.getByText( 'No results' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Next match' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
} );

import { fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast, getVisibleToasts, showToast, resetAppMessagesForTests } from '@/data/app-messages';
import { renderWithProviders } from '@/test/render';
import { AppToasts } from './index';
import type { ReactNode } from 'react';

async function render( ui: ReactNode ) {
	renderWithProviders( ui );
	await screen.findByRole( 'region', { name: 'Notifications' } );
}

describe( 'AppToasts', () => {
	afterEach( () => {
		resetAppMessagesForTests();
		vi.useRealTimers();
		vi.restoreAllMocks();
	} );

	it( 'allows native touch scrolling when persistent notices overflow', async () => {
		await render( <AppToasts /> );
		act( () => {
			for ( let index = 1; index <= 4; index++ ) toast.error( `Failure ${ index }` );
		} );
		const notice = await screen.findByRole( 'dialog', { name: 'Failure 4' } );
		fireEvent.pointerDown( notice, { button: 0, pointerId: 1, pointerType: 'touch' } );
		const scroll = new Event( 'touchmove', { bubbles: true, cancelable: true } );
		fireEvent( notice, scroll );
		expect( scroll.defaultPrevented ).toBe( false );
	} );

	it( 'keeps progress until dismissed and announces its result afterwards', async () => {
		await render( <AppToasts /> );
		vi.useFakeTimers();
		act( () => {
			toast.processing( 'Creating preview…', { id: 'progress', durationMs: 1 } );
			vi.advanceTimersByTime( 10_000 );
		} );
		expect( screen.getByText( 'Creating preview…' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Dismiss “Creating preview…”' } ) );
		act( () => {
			vi.advanceTimersByTime( 300 );
		} );
		expect( getVisibleToasts() ).toHaveLength( 0 );
		act( () => {
			toast.success( 'Preview ready', { id: 'progress' } );
		} );
		expect( screen.getByRole( 'button', { name: 'Dismiss “Preview ready”' } ) ).toBeVisible();
	} );

	it( 'replaces a toast in place, even when the replacement drops the description', async () => {
		await render( <AppToasts /> );

		// A running sync carries phase detail; its result usually doesn't. The
		// shared Notice cannot be reused across that change.
		act( () => {
			showToast( {
				id: 'sync-1',
				intent: 'info',
				title: 'Pushing to live',
				description: 'Uploading… 62%',
				durationMs: 0,
			} );
		} );
		expect( screen.getByText( 'Uploading… 62%.' ) ).toBeVisible();

		act( () => {
			showToast( { id: 'sync-1', intent: 'success', title: 'Push complete' } );
		} );

		expect( screen.getByText( 'Push complete' ) ).toBeVisible();
		expect( screen.queryByText( 'Pushing to live' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Uploading… 62%.' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps errors free of implicit actions before and after expansion', async () => {
		vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockReturnValue( 100 );
		await render( <AppToasts /> );
		act( () => {
			showToast( { intent: 'error', title: 'Failed', description: 'Stack trace…' } );
		} );
		expect( screen.queryByRole( 'button', { name: 'Copy' } ) ).not.toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'View notification: Failed' } ) );

		expect( screen.queryByRole( 'button', { name: 'Copy' } ) ).not.toBeInTheDocument();
	} );

	it( 'runs a toast’s action once, pending until it settles, then closes the toast', async () => {
		let settle = () => {};
		const undo = vi.fn( () => new Promise< void >( ( resolve ) => ( settle = resolve ) ) );
		await render( <AppToasts /> );
		act( () => {
			showToast( { title: 'Archived chat', action: { label: 'Undo', onClick: undo } } );
		} );

		const button = screen.getByRole( 'button', { name: 'Undo' } );
		fireEvent.click( button );
		fireEvent.click( button );
		expect( undo ).toHaveBeenCalledTimes( 1 );
		expect( button ).toBeDisabled();

		await act( async () => settle() );
		expect( getVisibleToasts() ).toHaveLength( 0 );
		expect( screen.queryByRole( 'button', { name: 'Undo' } ) ).not.toBeInTheDocument();
	} );

	it( 'holds a toast open while it has keyboard focus', async () => {
		await render( <AppToasts /> );
		vi.useFakeTimers();
		try {
			act( () => {
				showToast( { title: 'Archived chat', action: { label: 'Undo', onClick: vi.fn() } } );
			} );
			const undo = screen.getByRole( 'button', { name: 'Undo' } );

			act( () => undo.focus() );
			act( () => {
				vi.advanceTimersByTime( 10_000 );
			} );
			expect( getVisibleToasts()[ 0 ].leaving ).toBeFalsy();

			act( () => undo.blur() );
			act( () => {
				vi.advanceTimersByTime( 4_500 );
			} );
			expect( getVisibleToasts() ).toHaveLength( 0 );
			expect( screen.queryByRole( 'button', { name: 'Undo' } ) ).not.toBeInTheDocument();
		} finally {
			vi.useRealTimers();
		}
	} );

	it( 'says when a toast’s action fails, and lets it be tried again', async () => {
		const undo = vi.fn().mockRejectedValueOnce( new Error( 'Disk full' ) );
		await render( <AppToasts /> );
		act( () => {
			showToast( { title: 'Archived chat', action: { label: 'Undo', onClick: undo } } );
		} );

		await act( async () => fireEvent.click( screen.getByRole( 'button', { name: 'Undo' } ) ) );

		expect( screen.getByText( 'Action failed' ) ).toBeVisible();
		expect( screen.getByText( 'Disk full.' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Undo' } ) ).toBeEnabled();
	} );
} );

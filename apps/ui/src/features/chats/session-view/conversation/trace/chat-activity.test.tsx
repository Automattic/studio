import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatElapsed, TurnActivityLine } from '@/features/chats/session-view/conversation/trace';
import type { TurnActivity } from '@/features/chats/session-view/conversation/transcript-items';

const activity: TurnActivity = {
	kind: 'activity',
	items: [ { kind: 'tool-use', key: 'tool', name: 'Read' } ],
	key: 'turn:activity',
	startedAt: 1000,
	endedAt: null,
	status: 'running',
};

const line = ( overrides: Partial< TurnActivity > = {}, waitingOnUser = false ) => (
	<TurnActivityLine
		activity={ { ...activity, ...overrides } }
		waitingOnUser={ waitingOnUser }
		progressMessage={ null }
		renderItems={ () => <p>Reading files</p> }
	/>
);

afterEach( () => vi.useRealTimers() );

describe( 'turn activity line', () => {
	it.each( [
		[ 'running', null, 'Working' ],
		[ 'success', 4000, 'Worked' ],
		[ 'interrupted', 4000, 'You stopped' ],
		[ 'error', 4000, 'Failed' ],
	] as const )(
		'defaults %s activity to the appropriate expansion state',
		( status, endedAt, label ) => {
			vi.useFakeTimers();
			vi.setSystemTime( 4000 );
			render( line( { status, endedAt } ) );
			expect( screen.getByText( label ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: label } ) ).toHaveAttribute(
				'aria-expanded',
				'false'
			);
		}
	);

	it( 'shows the live count only after 10 seconds and keeps the final duration', async () => {
		vi.useFakeTimers();
		vi.setSystemTime( 4000 );
		const view = render( line() );
		expect( screen.getByText( 'Working' ) ).toHaveClass( 'studio-shimmer' );
		await act( () => vi.advanceTimersByTime( 6000 ) );
		expect( screen.getByText( 'Working' ) ).toBeVisible();
		await act( () => vi.advanceTimersByTime( 1000 ) );
		expect( screen.getByText( 'Working for 10s' ) ).toBeVisible();
		await act( () => vi.advanceTimersByTime( 55000 ) );
		expect( screen.getByText( 'Working for 1m 5s' ) ).toBeVisible();
		view.rerender( line( { status: 'success', endedAt: 66000 } ) );
		expect( screen.getByText( 'Worked for 1m 5s' ) ).toBeVisible();
		await act( () => vi.advanceTimersByTime( 5000 ) );
		expect( screen.getByText( 'Worked for 1m 5s' ) ).toBeVisible();
	} );

	it.each( [
		[ 0, '0s' ],
		[ 59, '59s' ],
		[ 60, '1m 0s' ],
		[ 125, '2m 5s' ],
		[ 3599, '59m 59s' ],
		[ 3725, '1h 2m' ],
	] )( 'formats %d seconds as %s', ( seconds, expected ) => {
		expect( formatElapsed( seconds ) ).toBe( expected );
	} );

	it.each( [
		[ 'success', 'Worked for 10s' ],
		[ 'interrupted', 'You stopped after 10s' ],
		[ 'error', 'Failed after 10s' ],
	] as const )( 'shows the duration for a %s turn from 10 seconds', ( status, label ) => {
		render( line( { status, endedAt: 11000 } ) );
		expect( screen.getByText( label ) ).toBeVisible();
	} );

	it( 'keeps the header for a quick turn that used tools', () => {
		render( line( { status: 'success', endedAt: 4000 } ) );
		expect( screen.getByRole( 'button', { name: 'Worked' } ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
	} );

	it.each( [ 4000, 11000, 66000, null ] )(
		'shows only the reply when there are no details (endedAt %s)',
		( endedAt ) => {
			render(
				line( {
					status: 'success',
					endedAt,
					items: [ { kind: 'assistant-text', key: 'text', text: 'Hi', messageText: 'Hi' } ],
				} )
			);
			expect( screen.queryByText( /^Worked/ ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
			expect( screen.getByText( 'Reading files' ) ).toBeVisible();
		}
	);

	it( 'omits duration when historical timestamps are unavailable', () => {
		render( line( { status: 'success', startedAt: null } ) );
		expect( screen.getByText( /^Worked$/ ) ).toBeVisible();
	} );
} );

describe( 'activity disclosure', () => {
	it.each( [ 'success', 'interrupted', 'error' ] as const )(
		'collapses on %s and can reopen',
		( status ) => {
			const view = render( line() );
			fireEvent.click( screen.getByRole( 'button' ) );
			expect( screen.getByText( 'Reading files' ) ).toBeVisible();
			view.rerender( line( { status, endedAt: 6000 } ) );
			expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
			fireEvent.click( screen.getByRole( 'button' ) );
			expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'true' );
			expect( screen.getByText( 'Reading files' ) ).toBeVisible();
			view.rerender( line( { status, endedAt: 6000 } ) );
			expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'true' );
		}
	);
	it( 'preserves a manual disclosure through live updates and resets for a new run', () => {
		const view = render( line() );
		fireEvent.click( screen.getByRole( 'button' ) );
		view.rerender( line( { startedAt: 2000 } ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'true' );
		fireEvent.click( screen.getByRole( 'button' ) );
		view.rerender( line( { startedAt: 3000 } ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
		view.rerender( line( { status: 'success', endedAt: 6000 } ) );
		view.rerender( line() );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
	} );
} );

describe( 'empty activity', () => {
	it.each( [ 'running', 'success', 'interrupted', 'error' ] as const )(
		'renders %s without a disclosure when empty',
		( status ) => {
			render( line( { status, items: [] } ) );
			expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
			expect( screen.queryByText( 'Reading files' ) ).not.toBeInTheDocument();
		}
	);
	it( 'keeps details collapsed when the first activity arrives', () => {
		const view = render( line( { items: [] } ) );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		view.rerender( line() );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.queryByText( 'Reading files' ) ).not.toBeInTheDocument();
		view.rerender( line( { status: 'success', items: [], endedAt: 6000 } ) );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );
	it( 'says what is being written and keeps the elapsed time', async () => {
		vi.useFakeTimers();
		vi.setSystemTime( 4000 );
		render(
			<TurnActivityLine
				activity={ activity }
				waitingOnUser={ false }
				progressMessage={ null }
				writingLabel="Writing the styles"
			/>
		);
		expect( screen.getByText( 'Writing the styles' ) ).toHaveClass( 'studio-shimmer' );
		await act( () => vi.advanceTimersByTime( 8000 ) );
		expect( screen.getByText( 'Writing the styles · 11s' ) ).toBeVisible();
	} );

	it( 'shows live progress once without an empty disclosure and ignores empty progress', () => {
		const element = ( progressMessage: string, status: TurnActivity[ 'status' ] = 'running' ) => (
			<TurnActivityLine
				activity={ { ...activity, status, items: [] } }
				waitingOnUser={ false }
				progressMessage={ progressMessage }
			/>
		);
		const view = render( element( '   ' ) );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		expect( screen.getByText( /^Working/ ) ).toBeVisible();
		view.rerender( element( 'Uploading…' ) );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Uploading…' ) ).toBeVisible();
		view.rerender(
			<TurnActivityLine
				activity={ activity }
				waitingOnUser={ false }
				progressMessage="Uploading…"
			/>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Uploading…' } ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( screen.getByText( 'Uploading…' ) ).toBeVisible();
		view.rerender( element( 'Uploading…', 'success' ) );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );
} );

describe( 'waiting activity', () => {
	it( 'counts elapsed time while waiting without shimmer and restores working after an answer', async () => {
		vi.useFakeTimers();
		vi.setSystemTime( 4000 );
		const view = render( line() );
		expect( screen.getByText( 'Working' ) ).toHaveClass( 'studio-shimmer' );
		view.rerender( line( {}, true ) );
		expect( screen.getByText( 'Waiting' ) ).not.toHaveClass( 'studio-shimmer' );
		expect( screen.getByRole( 'button', { name: 'Waiting' } ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		await act( () => vi.advanceTimersByTime( 10000 ) );
		expect( screen.getByText( 'Waiting for 13s' ) ).toBeVisible();
		view.rerender( line() );
		expect( screen.getByText( 'Working for 13s' ) ).toHaveClass( 'studio-shimmer' );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
	} );
	it( 'allows details to reopen while waiting and collapses again for the next question', () => {
		const view = render( line( {}, true ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
		fireEvent.click( screen.getByRole( 'button' ) );
		view.rerender( line( { startedAt: 2000 }, true ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( screen.getByText( 'Reading files' ) ).toBeVisible();
		view.rerender( line() );
		view.rerender( line( {}, true ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
		fireEvent.click( screen.getByRole( 'button' ) );
		view.rerender( line( { status: 'success', endedAt: 6000 }, true ) );
		expect( screen.getByRole( 'button' ) ).toHaveAttribute( 'aria-expanded', 'false' );
	} );
	it( 'does not override a completed status with a stale pending question', () => {
		render( line( { status: 'success', endedAt: 16000 }, true ) );
		expect( screen.getByText( 'Worked for 15s' ) ).toBeVisible();
		expect( screen.queryByText( /^Waiting for/ ) ).not.toBeInTheDocument();
	} );
} );

it.each( [ 4000, 11000, null ] )(
	'omits the stop label without details (endedAt %s)',
	( endedAt ) => {
		render(
			line( {
				status: 'interrupted',
				endedAt,
				items: [ { kind: 'assistant-text', key: 'text', text: 'Hi', messageText: 'Hi' } ],
			} )
		);
		expect( screen.queryByText( /^You stopped/ ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Reading files' ) ).toBeVisible();
	}
);

it( 'keeps a failure visible even without details', () => {
	render( line( { status: 'error', endedAt: 4000, items: [] } ) );
	expect( screen.getByText( 'Failed' ) ).toBeVisible();
} );

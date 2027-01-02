import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { deferred } from '@/test/deferred';
import { BotStatusIcon, BotStatusLine, formatWakeTime } from './bot-status';
import type { SiteConversationStatus } from '@studio/providers';

const wait = {
	agent: 'Scout',
	wait_id: 'wait-1',
	wake_at: '2027-01-02T13:45:00Z',
	reason: 'Reviewing <b>five</b> fixes',
};
const name = ( id: string ) => id;

it( 'orders and combines bot states without announcing activity label changes', () => {
	const status: SiteConversationStatus = {
		needsYouAgents: [ 'Ada' ],
		activeAgents: [ 'Franklin', 'Ada' ],
		waitingAgents: [ wait ],
		offlineAgents: [ 'Max' ],
		activity: [ { agent: 'Franklin', run_id: 'run', label: 'Reading <b>code</b>' } ],
	};
	const view = ( value: SiteConversationStatus ) => (
		<BotStatusLine name={ name } locale="en-US" status={ value } />
	);
	const { rerender } = render( view( status ) );
	const line = screen.getByRole( 'group', { name: 'Bot status' } );
	expect( line ).toHaveTextContent(
		/Ada needs you.*Franklin is working · Reading <b>code<\/b>.*Scout will check back.*Reviewing <b>five<\/b> fixes.*Max is offline\. Messages are saved\./
	);
	const announcement = screen.getByRole( 'status' ).textContent;
	expect( announcement ).not.toContain( 'Reading' );
	rerender(
		view( {
			...status,
			activity: [ { agent: 'Franklin', run_id: 'run', label: 'Reviewing tests' } ],
		} )
	);
	expect( screen.getByRole( 'status' ) ).toHaveTextContent( announcement! );
	rerender( view( {} ) );
	expect( line ).not.toBeInTheDocument();
} );

it( 'only offers authorized actions, locks both in flight and retries with the same request ID', async () => {
	const first = deferred< 'accepted' | 'gone' >();
	const request = vi.fn().mockReturnValueOnce( first.promise ).mockResolvedValueOnce( 'accepted' );
	const view = ( allowed: boolean ) => (
		<BotStatusLine
			status={ { waitingAgents: [ wait ] } }
			name={ name }
			locale="en"
			canChat={ () => allowed }
			requestWait={ request }
		/>
	);
	const { rerender } = render( view( false ) );
	expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	rerender( view( true ) );
	const group = screen.getByRole( 'group', { name: 'Scout' } );
	const check = within( group ).getByRole( 'button', { name: 'Check now' } );
	const cancel = within( group ).getByRole( 'button', { name: 'Cancel' } );
	fireEvent.click( check );
	expect( cancel ).toBeDisabled();
	fireEvent.click( check );
	fireEvent.click( cancel );
	expect( request ).toHaveBeenCalledTimes( 1 );
	await act( async () => first.reject( new Error( 'Unavailable' ) ) );
	expect( within( group ).getByRole( 'status' ) ).toHaveTextContent( 'Couldn’t send the request' );
	await act( async () => fireEvent.click( check ) );
	expect( request ).toHaveBeenLastCalledWith( wait, 'wake_now', request.mock.calls[ 0 ][ 2 ] );
	expect( within( group ).getByRole( 'status' ) ).toHaveTextContent( 'Check requested' );
} );

it( 'keeps the focus and lets a person cancel after asking for a check, and ask again later', async () => {
	vi.useFakeTimers( { shouldAdvanceTime: true } );
	try {
		const request = vi.fn().mockResolvedValue( 'accepted' );
		const onLeave = vi.fn();
		const view = ( status: SiteConversationStatus ) => (
			<BotStatusLine
				status={ status }
				name={ name }
				locale="en"
				canChat={ () => true }
				requestWait={ request }
				onLeave={ onLeave }
			/>
		);
		const { rerender } = render( view( { waitingAgents: [ wait ] } ) );
		const group = screen.getByRole( 'group', { name: 'Scout' } );
		const check = within( group ).getByRole( 'button', { name: 'Check now' } );
		check.focus();
		await act( async () => fireEvent.click( check ) );
		await act( async () => vi.advanceTimersByTimeAsync( 50 ) );
		expect( within( group ).getByRole( 'status' ) ).toHaveFocus();
		expect( within( group ).getByRole( 'button', { name: 'Cancel' } ) ).toBeEnabled();
		await act( async () => vi.advanceTimersByTimeAsync( 30_000 ) );
		await act( async () =>
			fireEvent.click( within( group ).getByRole( 'button', { name: 'Check now' } ) )
		);
		expect( request.mock.calls[ 1 ][ 2 ] ).not.toBe( request.mock.calls[ 0 ][ 2 ] );
		await act( async () => vi.advanceTimersByTimeAsync( 50 ) );
		rerender( view( {} ) );
		await act( async () => vi.advanceTimersByTimeAsync( 50 ) );
		expect( onLeave ).toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
} );

it( 'removes the controls without an error if the wait is already gone', async () => {
	const request = vi.fn().mockResolvedValue( 'gone' );
	render(
		<BotStatusLine
			status={ { waitingAgents: [ wait ] } }
			name={ name }
			locale="en"
			canChat={ () => true }
			requestWait={ request }
		/>
	);
	await act( async () => fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) ) );
	expect( request ).toHaveBeenCalledWith( wait, 'cancel', expect.any( String ) );
	expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( /couldn’t send/i ) ).not.toBeInTheDocument();
} );

it( 'displays a date only on a different local day and uses the highest sidebar state', () => {
	const time = new Intl.DateTimeFormat( 'en-US', { timeStyle: 'short' } ).format(
		new Date( wait.wake_at )
	);
	expect( formatWakeTime( wait.wake_at, 'en-US', new Date( wait.wake_at ) ) ).toBe( time );
	expect( formatWakeTime( wait.wake_at, 'en-US', new Date( '2026-12-30T00:00:00Z' ) ) ).not.toBe(
		time
	);
	render( <BotStatusIcon status={ { waitingAgents: [ wait ], activeAgents: [ 'Ada' ] } } /> );
	expect( screen.getByRole( 'img', { name: 'A bot is working' } ) ).toBeInTheDocument();
} );

import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { restartTourTracking, useTourTracking } from './tour-analytics';

it( 'attributes a delayed authentication result to its original attempt after replay', async () => {
	const connector = createFakeConnector();
	let completeAuthentication: () => void = () => {};
	function Authentication() {
		const [ replay, setReplay ] = useState( false );
		const track = useTourTracking( 'wpcom-connect', true );
		return (
			<>
				<button
					onClick={ () => {
						completeAuthentication = () => track( 'authenticated', 'resumed' );
					} }
				>
					Connect
				</button>
				<button
					onClick={ () => {
						restartTourTracking( connector );
						setReplay( ! replay );
					} }
				>
					Replay
				</button>
			</>
		);
	}
	const { user } = renderWithProviders( <Authentication />, { connector } );
	await user.click( await screen.findByRole( 'button', { name: 'Connect' } ) );
	const originalAttempt = connector.trackEvent.mock.calls.find(
		( [ event ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED
	)?.[ 1 ]?.attempt_id;
	await user.click( screen.getByRole( 'button', { name: 'Replay' } ) );
	await waitFor( () =>
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_STEP_VIEWED,
			expect.objectContaining( {
				source: 'replay',
				attempt_id: expect.any( String ),
				step: 'wpcom-connect',
				step_index: 6,
				step_count: 11,
				tour_version: '1',
			} )
		)
	);
	const replayAttempt = connector.trackEvent.mock.calls.find(
		( [ event, props ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED && props?.source === 'replay'
	)?.[ 1 ]?.attempt_id;
	expect( replayAttempt ).not.toBe( originalAttempt );
	expect( connector.trackEvent ).toHaveBeenCalledWith(
		TRACKS_EVENTS.TOUR_ACTION,
		expect.objectContaining( {
			step: 'wpcom-connect',
			outcome: 'abandoned',
			attempt_id: originalAttempt,
		} )
	);
	completeAuthentication();
	expect( connector.trackEvent ).toHaveBeenCalledWith(
		TRACKS_EVENTS.TOUR_ACTION,
		expect.objectContaining( {
			action: 'authenticated',
			outcome: 'resumed',
			attempt_id: originalAttempt,
		} )
	);
} );

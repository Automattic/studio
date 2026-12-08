import { createSseParser, parseSiteAgentEvent } from '@studio/providers/wpcom';
import { describe, expect, it } from 'vitest';
import { getTurnMessages, reduceTurn, startTurn, type TurnEvent, type TurnState } from './turn';

// Recorded from the site agent endpoint, with identifiers replaced.
const STREAM = [
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"progress","data":{"summary":"Looking at the homepage"}}]}},"final":false}}',
	'',
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"text","text":"Updating the site title."}]}},"final":false}}',
	'',
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"completed","message":{"role":"agent","parts":[{"type":"text","text":"The site title is now **Corner Bakery**."}]}},"final":true}}',
	'',
	'',
].join( '\n' );

function play( events: TurnEvent[] ) {
	const states: TurnState[] = [];
	let state = startTurn();
	for ( const event of events ) {
		state = reduceTurn( state, event );
		states.push( state );
	}
	return states;
}

function eventsFrom( stream: string ): TurnEvent[] {
	return createSseParser()
		.push( stream )
		.map( ( payload ) => parseSiteAgentEvent( JSON.parse( payload ) ) )
		.filter( ( event ) => event !== null );
}

describe( 'a site agent turn', () => {
	it( 'shows the step, then the interim message, then ends with the reply', () => {
		const [ progress, interim, completed ] = play( eventsFrom( STREAM ) );
		expect( progress ).toMatchObject( { status: 'running', step: 'Looking at the homepage' } );
		expect( interim ).toMatchObject( {
			status: 'running',
			replies: [ 'Updating the site title.' ],
		} );
		expect( completed ).toMatchObject( {
			status: 'completed',
			step: null,
			replies: [ 'Updating the site title.', 'The site title is now **Corner Bakery**.' ],
		} );
		expect( getTurnMessages( completed, () => 'id' ).map( ( message ) => message.text ) ).toEqual( [
			'Updating the site title.',
			'The site title is now **Corner Bakery**.',
		] );
	} );

	it( 'fails with the server’s message, keeping what the agent said before', () => {
		const states = play( [
			{ type: 'text', text: 'Starting.' },
			{ type: 'failed', message: 'The agent is still working on your previous request.' },
			{ type: 'completed', text: 'Ignored after the turn ended.' },
		] );
		const last = states.at( -1 )!;
		expect( last ).toMatchObject( {
			status: 'failed',
			error: 'The agent is still working on your previous request.',
		} );
		expect( getTurnMessages( last, () => 'id' ) ).toEqual( [
			{ id: 'id', role: 'agent', text: 'Starting.' },
			{
				id: 'id',
				role: 'agent',
				text: 'The agent is still working on your previous request.',
				failed: true,
			},
		] );
	} );

	it( 'stops when cancelled', () => {
		const states = play( [
			{ type: 'progress', summary: 'Editing the header' },
			{ type: 'cancelled' },
		] );
		expect( states.at( -1 ) ).toMatchObject( { status: 'cancelled', step: null } );
	} );
} );

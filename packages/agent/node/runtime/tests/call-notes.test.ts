import { expect, it } from 'vitest';
import { CallNotes } from '../call-notes';
import type { AgentMessage } from '@earendil-works/pi-agent-core';

it( 'puts deferred notes on their original call without altering stored results', () => {
	const result = ( toolCallId: string ): Extract< AgentMessage, { role: 'toolResult' } > => ( {
		role: 'toolResult',
		toolCallId,
		toolName: 'Write',
		content: [ { type: 'text', text: 'Wrote file' } ],
		isError: false,
		timestamp: 0,
	} );
	const first = result( 'first' );
	const second = result( 'second' );
	const notes = new CallNotes();
	notes.set( 'first', [ 'A finding' ] );
	const [ enriched, untouched ] = notes.place( [ first, second ] );
	expect( enriched ).toMatchObject( {
		toolCallId: 'first',
		content: [ ...first.content, { type: 'text', text: expect.stringContaining( 'A finding' ) } ],
	} );
	expect( first.content ).toHaveLength( 1 );
	expect( untouched ).toBe( second );
} );

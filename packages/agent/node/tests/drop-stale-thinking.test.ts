import { describe, expect, it } from 'vitest';
import { dropStaleThinking } from '@studio/agent/core/runtime-guards/drop-stale-thinking';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';

const turn = ( timestamp: number, text = 'Done.' ): AssistantMessage =>
	( {
		role: 'assistant',
		content: [
			{ type: 'thinking', thinking: 'Plan.', thinkingSignature: `sig-${ timestamp }` },
			{ type: 'text', text },
		],
		timestamp,
	} ) as AssistantMessage;

const ask = ( timestamp: number, text = 'Go on.' ): Message => ( {
	role: 'user',
	content: [ { type: 'text', text } ],
	timestamp,
} );

const summary = ( timestamp: number ): Message =>
	ask(
		timestamp,
		'The conversation history before this point was compacted into the following summary:\n\n<summary>\nBuilt the home page.\n</summary>'
	);

const thinkingOf = ( messages: Message[] ) =>
	messages.map( ( message ) =>
		message.role === 'assistant'
			? message.content.some( ( block ) => block.type === 'thinking' )
			: null
	);

describe( 'dropStaleThinking', () => {
	it( 'leaves a history nothing rewrote as it is', () => {
		const ctx = { messages: [ ask( 1 ), turn( 2 ), ask( 3 ), turn( 4 ) ] };

		expect( dropStaleThinking( ctx ) ).toBe( ctx );
	} );

	it( 'drops the thinking of turns kept from before a compaction, and keeps later thinking', () => {
		const messages = [ summary( 10 ), turn( 5 ), ask( 6 ), turn( 11 ), ask( 12 ), turn( 13 ) ];

		const result = dropStaleThinking( { messages } );

		expect( thinkingOf( result.messages ) ).toEqual( [ null, false, null, true, null, true ] );
		expect( result.messages[ 1 ] ).toMatchObject( {
			content: [ { type: 'text', text: 'Done.' } ],
		} );
	} );

	it( 'drops the thinking of every turn before a message another guard rewrote', () => {
		const original = [ ask( 1 ), turn( 2 ), ask( 3 ), turn( 4 ), ask( 5 ), turn( 6 ) ];
		const rewritten = [ ...original ];
		rewritten[ 2 ] = ask( 3, '[image removed from older turn to save context]' );

		const result = dropStaleThinking( { messages: rewritten }, original );

		expect( thinkingOf( result.messages ) ).toEqual( [ null, false, null, true, null, true ] );
	} );

	it( 'keeps a turn that holds only thinking, rather than send it empty', () => {
		const lone = {
			role: 'assistant',
			content: [ { type: 'thinking', thinking: 'Plan.', thinkingSignature: 'sig' } ],
			timestamp: 5,
		} as AssistantMessage;

		const result = dropStaleThinking( { messages: [ summary( 10 ), lone, ask( 11 ) ] } );

		expect( result.messages[ 1 ] ).toBe( lone );
	} );
} );

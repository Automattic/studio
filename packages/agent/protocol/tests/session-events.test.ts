import { describe, expect, it } from 'vitest';
import {
	getLengthStopContinuation,
	getLengthStopError,
	isEmptyStop,
	isLengthStop,
	withLengthStopError,
} from '@studio/agent/protocol/session-events';
import type { AssistantMessage } from '@earendil-works/pi-ai';

function assistant( overrides: Partial< AssistantMessage > = {} ): AssistantMessage {
	return {
		role: 'assistant',
		content: [],
		api: 'openai-completions',
		provider: 'studio-wpcom',
		model: 'fast',
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: 'stop',
		timestamp: 0,
		...overrides,
	};
}

describe( 'length stops', () => {
	it( 'recognizes a reply cut off by the output token limit', () => {
		expect( isLengthStop( assistant( { stopReason: 'length' } ) ) ).toBe( true );
		expect( isLengthStop( assistant( { stopReason: 'stop' } ) ) ).toBe( false );
		expect( isEmptyStop( assistant( { stopReason: 'length' } ) ) ).toBe( false );
	} );

	it( 'asks the model to retry with a smaller call', () => {
		expect( getLengthStopContinuation() ).toContain( 'smaller tool call' );
	} );

	it( 'turns a length-stop end into an error the chat can show', () => {
		const message = assistant( { stopReason: 'length' } );
		const event = { type: 'agent_end' as const, messages: [ message ] };
		expect( withLengthStopError( event, getLengthStopError() ).messages[ 0 ] ).toMatchObject( {
			stopReason: 'error',
			errorMessage: getLengthStopError(),
		} );
	} );
} );

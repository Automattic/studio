import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { getAgentEndFailure } from '@studio/agent/protocol/errors';
import { describe, expect, it } from 'vitest';
import { withErrorRewrite } from '../error-rewrite';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

async function fail( errorMessage: string, rewrite: AiConnection[ 'rewriteError' ] ) {
	const source = createAssistantMessageEventStream();
	source.push( {
		type: 'error',
		reason: 'error',
		error: {
			role: 'assistant',
			content: [],
			stopReason: 'error',
			errorMessage,
		} as unknown as AssistantMessage,
	} );
	source.end();
	const message = await withErrorRewrite( source, rewrite ).result();
	const failure = getAgentEndFailure( {
		type: 'agent_end',
		willRetry: false,
		messages: [ message ],
	} as never );
	return { message, failure };
}

describe( 'withErrorRewrite', () => {
	it( 'keeps the error pi retries on, and shows the readable one', async () => {
		const { message, failure } = await fail( '529 Overloaded', () => ( {
			message: 'Anthropic is busy.',
			retryable: true,
		} ) );

		expect( message.errorMessage ).toBe( '529 Overloaded' );
		expect( failure ).toEqual( { message: 'Anthropic is busy.', raw: '529 Overloaded' } );
	} );

	it( 'replaces an error that ends the turn', async () => {
		const { message, failure } = await fail( '402 no credits', () => 'Out of credits.' );

		expect( message.errorMessage ).toBe( 'Out of credits.' );
		expect( failure ).toEqual( { message: 'Out of credits.', raw: '402 no credits' } );
	} );
} );

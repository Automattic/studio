import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { expect, it, vi } from 'vitest';
import { createCompleter } from '@studio/agent/core/completion';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

const ai = {
	apiKey: 'key',
	model: { id: 'claude', api: 'anthropic-messages', provider: 'anthropic', maxTokens: 8000 },
} as AiConnection;

function answering( ...answers: Partial< AssistantMessage >[] ) {
	return vi.fn< StreamFn >( () => {
		const stream = createAssistantMessageEventStream();
		stream.end( {
			usage: { input: 5, cacheRead: 2, cacheWrite: 0, output: 3 },
			content: [],
			...answers.shift(),
		} as unknown as AssistantMessage );
		return stream;
	} );
}

it( 'asks the connection’s model with words and pictures, within its answer length', async () => {
	const stream = answering( { stopReason: 'length', content: [ { type: 'text', text: 'Pai' } ] } );
	const answer = await createCompleter(
		ai,
		'low',
		stream
	)( {
		system: [ 'You paint.', 'Be brief.' ],
		messages: [
			{
				role: 'user',
				content: [
					{ type: 'image', bytes: new Uint8Array( [ 1 ] ), mediaType: 'image/png' },
					{ type: 'text', text: 'Describe it' },
				],
			},
			{ role: 'assistant', content: 'A door' },
			{ role: 'user', content: 'Again' },
		],
	} );
	expect( answer ).toEqual( {
		text: 'Pai',
		cutOff: true,
		usage: { inputTokens: 7, outputTokens: 3 },
	} );
	const [ model, context, options ] = stream.mock.calls[ 0 ];
	expect( model ).toBe( ai.model );
	expect( options ).toMatchObject( { apiKey: 'key', maxTokens: 8000, reasoning: 'low' } );
	expect( JSON.stringify( context ) ).toContain( 'You paint.\\n\\nBe brief.' );
	expect( context.messages.at( -3 )?.content ).toEqual( [
		{ type: 'image', data: 'AQ==', mimeType: 'image/png' },
		{ type: 'text', text: 'Describe it' },
	] );
} );

it( 'fails with what the provider said', async () => {
	const stream = answering( { stopReason: 'error', errorMessage: 'No credits left' } );
	await expect(
		createCompleter( ai, 'low', stream )( { system: [], messages: [] } )
	).rejects.toThrow( 'No credits left' );
	expect( stream ).toHaveBeenCalledOnce();
} );

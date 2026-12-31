import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { expect, it, vi } from 'vitest';
import { cleanSuggestion, readTurnChat, suggestPrompt } from '@studio/agent/core/suggest-prompt';
import type { AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

const ai = {
	apiKey: 'key',
	model: { id: 'claude', api: 'anthropic-messages', provider: 'anthropic', maxTokens: 8000 },
} as AiConnection;

const chat = [
	{ name: 'User', text: 'Add a contact page' },
	{ name: 'WordPress Studio', text: 'Done. Want me to add it to the menu?' },
];

function answering( answer: Partial< AssistantMessage > ) {
	return vi.fn< StreamFn >( () => {
		const stream = createAssistantMessageEventStream();
		stream.end( { stopReason: 'stop', content: [], ...answer } as unknown as AssistantMessage );
		return stream;
	} );
}

const saying = ( text: string ) => answering( { content: [ { type: 'text', text } ] } );

it( 'suggests the next message from the end of the chat, in one short call', async () => {
	const stream = saying( '"Yes, add it to the menu."' );
	const long = [ { name: 'User', text: 'first' }, ...Array( 5 ).fill( chat[ 0 ] ), chat[ 1 ] ];

	expect( await suggestPrompt( ai, long, undefined, stream ) ).toBe( 'Yes, add it to the menu' );

	const [ model, context, options ] = stream.mock.calls[ 0 ];
	expect( model ).toBe( ai.model );
	expect( options ).toMatchObject( { apiKey: 'key', maxTokens: 200, cacheRetention: 'none' } );
	expect( options?.reasoning ).toBeUndefined();
	const sent = JSON.stringify( context.messages );
	expect( sent ).toContain( '[WordPress Studio]: Done. Want me to add it to the menu?' );
	expect( sent ).not.toContain( 'first' );
} );

it.each( [
	[ 'no answer', '' ],
	[ 'a refusal to guess', 'Nothing' ],
	[ 'the agent’s own voice', 'I’ll add the page to the menu now' ],
	[ 'several lines', 'Add it\nThen publish' ],
	[
		'a long answer',
		'Please add the new contact page to the main menu and then to the footer too',
	],
] )( 'suggests nothing for %s', async ( _, text ) => {
	expect( await suggestPrompt( ai, chat, undefined, saying( text ) ) ).toBeUndefined();
} );

it( 'suggests nothing when the model fails or the answer is cut off', async () => {
	const failing = answering( { stopReason: 'error', errorMessage: 'No credits left' } );
	const cutOff = answering( { stopReason: 'length', content: [ { type: 'text', text: 'Add' } ] } );
	const throwing = vi.fn< StreamFn >( () => {
		throw new Error( 'offline' );
	} );

	expect( await suggestPrompt( ai, chat, undefined, failing ) ).toBeUndefined();
	expect( await suggestPrompt( ai, chat, undefined, cutOff ) ).toBeUndefined();
	expect( await suggestPrompt( ai, chat, undefined, throwing ) ).toBeUndefined();
} );

it( 'asks nothing of an agent that answers for itself, or about an empty chat', async () => {
	const stream = saying( 'Publish it' );
	const agent = { ...ai, stream: vi.fn() } as unknown as AiConnection;

	expect( await suggestPrompt( agent, chat, undefined, stream ) ).toBeUndefined();
	expect( await suggestPrompt( ai, [], undefined, stream ) ).toBeUndefined();
	expect( stream ).not.toHaveBeenCalled();
} );

it( 'keeps a question the person would ask', () => {
	expect( cleanSuggestion( ' `How does it look on mobile?` ' ) ).toBe(
		'How does it look on mobile?'
	);
} );

it( 'reads a turn as what the user and the agent wrote, without the tool calls', () => {
	const messages = [
		{ role: 'user', content: 'Add a contact page' },
		{
			role: 'assistant',
			content: [
				{ type: 'thinking', thinking: 'A page.' },
				{ type: 'toolCall', id: '1', name: 'wp_cli', arguments: {} },
			],
		},
		{ role: 'toolResult', content: [ { type: 'text', text: 'Success' } ] },
		{ role: 'assistant', content: [ { type: 'text', text: ' Done. ' } ] },
	] as unknown as AgentMessage[];

	expect( readTurnChat( messages, 'WordPress Studio' ) ).toEqual( [
		{ name: 'User', text: 'Add a contact page' },
		{ name: 'WordPress Studio', text: 'Done.' },
	] );
} );

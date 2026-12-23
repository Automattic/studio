import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { expect, it, vi } from 'vitest';
import { createStreamFn } from '../models';
import type { AiConnection } from '@studio/providers';

it( 'a connection with its own stream, such as a site agent over A2A, sends the turn itself', () => {
	const own = createAssistantMessageEventStream();
	const ai = {
		piProvider: 'a2a',
		apiKey: 'a2a',
		model: { id: 'fast', api: 'a2a', provider: 'a2a', baseUrl: 'https://agent.example' },
		stream: vi.fn( () => own ),
	} as unknown as AiConnection;
	const fetchSpy = vi.spyOn( globalThis, 'fetch' );

	const result = createStreamFn( ai )( ai.model, { messages: [] } as never );

	expect( result ).toBe( own );
	expect( ai.stream ).toHaveBeenCalledOnce();
	expect( fetchSpy ).not.toHaveBeenCalled();
} );

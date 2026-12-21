import { describe, expect, it, vi } from 'vitest';
import {
	ackRuntimeTurn,
	claimRuntimeTurn,
	registerRuntimeAgent,
	writeRuntimeReply,
	type RuntimeTurn,
} from '../runtime';

const turn: RuntimeTurn = {
	claimId: 7,
	leaseToken: 'lease',
	attempts: 1,
	message: '@studio-me which local sites do I have?',
	conversationId: 'session-1',
	runId: 'run-1',
	claimToken: 'claim-token',
	workspace: { workspace_type: 'site', workspace_id: '1' },
	history: [],
};

describe( 'runtime agent abilities', () => {
	it( 'registers and removes the runtime agent', async () => {
		const request = vi.fn( async () => ( {
			status: 200,
			body: { agent_slug: 'studio-me', runtime_id: 'user-1-studio-me' },
		} ) );
		await expect(
			registerRuntimeAgent( request, { agentSlug: 'studio-me', label: 'Studio' } )
		).resolves.toEqual( { agentSlug: 'studio-me', runtimeId: 'user-1-studio-me' } );
		await registerRuntimeAgent( request, {
			agentSlug: 'studio-me',
			label: 'Studio',
			runtimeId: 'studio-me',
			operation: 'remove',
		} );
		expect( request.mock.calls ).toEqual( [
			[ 'wp-coding-agents/register-runtime-agent', { agent_slug: 'studio-me', label: 'Studio' } ],
			[
				'wp-coding-agents/register-runtime-agent',
				{ agent_slug: 'studio-me', label: 'Studio', runtime_id: 'studio-me', operation: 'remove' },
			],
		] );
	} );

	it( 'long-polls for a turn and reads the claimed event', async () => {
		const request = vi
			.fn()
			.mockResolvedValueOnce( { status: 200, body: { status: 'empty' } } )
			.mockResolvedValueOnce( {
				status: 200,
				body: {
					status: 'claimed',
					claim: {
						id: 7,
						lease_token: 'lease',
						attempts: 1,
						event: {
							message: turn.message,
							conversation_id: 'session-1',
							attributes: {
								run_id: 'run-1',
								claim_token: 'claim-token',
								workspace_type: 'site',
								workspace_id: 1,
							},
							conversation_history: [
								{ role: 'user', content: 'Hi' },
								{ role: 'assistant', content: 'Hello', agent_slug: 'editor' },
							],
						},
					},
				},
			} );
		await expect( claimRuntimeTurn( request, 'user-1-studio-me', 60 ) ).resolves.toBeNull();
		await expect( claimRuntimeTurn( request, 'user-1-studio-me' ) ).resolves.toEqual( {
			...turn,
			history: [
				{ role: 'user', content: 'Hi' },
				{ role: 'assistant', content: 'Hello', agentSlug: 'editor' },
			],
		} );
		expect( request ).toHaveBeenNthCalledWith( 1, 'wp-coding-agents/claim-runtime-turn', {
			runtime_id: 'user-1-studio-me',
			wait_seconds: 25,
		} );
	} );

	it( 'writes the reply through the claim-bound abilities, then acknowledges', async () => {
		const request = vi.fn( async () => ( { status: 200, body: { success: true } } ) );
		await writeRuntimeReply( request, turn, { content: 'Two sites.', status: 'completed' } );
		await ackRuntimeTurn( request, turn );
		const bound = {
			run_id: 'run-1',
			claim_token: 'claim-token',
			workspace: { workspace_type: 'site', workspace_id: '1' },
		};
		expect( request.mock.calls ).toEqual( [
			[
				'agents/append-chat-run-messages',
				{
					...bound,
					messages: [
						{ id: expect.any( String ), role: 'assistant', type: 'text', content: 'Two sites.' },
					],
				},
			],
			[ 'agents/set-chat-run-status', { ...bound, status: 'completed' } ],
			[ 'wp-coding-agents/ack-runtime-turn', { claim_id: 7, lease_token: 'lease' } ],
		] );
	} );

	it( 'throws the site’s error message', async () => {
		const request = vi.fn( async () => ( {
			status: 403,
			body: { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' },
		} ) );
		await expect(
			registerRuntimeAgent( request, { agentSlug: 'studio-me', label: 'Studio' } )
		).rejects.toThrow( 'Sorry, you are not allowed to do that.' );
	} );
} );

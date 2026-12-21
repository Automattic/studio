import { __ } from '@wordpress/i18n';
import { z } from 'zod';

/**
 * The runtime contract wp-coding-agents gives an agent that runs off the server, such as the
 * Studio agent on a laptop: register it on the site, claim its queued turns, write each reply
 * through Agents API's claim-bound chat-run abilities and acknowledge the claim.
 */

export type AbilityRequest = (
	ability: string,
	input: Record< string, unknown >
) => Promise< { status: number; body: unknown } >;

export interface RuntimeAgent {
	agentSlug: string;
	runtimeId: string;
}

interface RuntimeHistoryMessage {
	role: string;
	content: string;
	agentSlug?: string;
}

export interface RuntimeTurn {
	claimId: string | number;
	leaseToken: string;
	attempts: number;
	message: string;
	conversationId: string;
	runId: string;
	claimToken: string;
	// The site user whose message started the turn.
	actorUserId?: string;
	workspace?: { workspace_type: string; workspace_id: string };
	history: RuntimeHistoryMessage[];
}

const id = z.union( [ z.string(), z.number() ] ).transform( String );

const registered = z.object( { agent_slug: z.string(), runtime_id: z.string() } );

const claimed = z.union( [
	z.object( { status: z.literal( 'empty' ) } ),
	z.object( {
		status: z.literal( 'claimed' ),
		claim: z.object( {
			id: z.union( [ z.string(), z.number() ] ),
			lease_token: z.string(),
			attempts: z.number().catch( 1 ).default( 1 ),
			event: z.object( {
				message: z.string().catch( '' ).default( '' ),
				conversation_id: id,
				attributes: z.looseObject( {
					run_id: id,
					claim_token: z.string(),
					actor_user_id: id.optional(),
					workspace_type: z.string().optional(),
					workspace_id: id.optional(),
				} ),
				conversation_history: z
					.array(
						z.object( {
							role: z.string(),
							content: z.string(),
							agent_slug: z.string().optional(),
						} )
					)
					.catch( [] )
					.default( [] ),
			} ),
		} ),
	} ),
] );

async function run( request: AbilityRequest, ability: string, input: Record< string, unknown > ) {
	const { status, body } = await request( ability, input );
	if ( status < 200 || status >= 300 ) {
		const message = z.object( { message: z.string() } ).safeParse( body ).data?.message;
		throw new Error( message ?? `${ ability } failed (HTTP ${ status }).` );
	}
	return body;
}

export async function registerRuntimeAgent(
	request: AbilityRequest,
	agent: {
		agentSlug: string;
		label: string;
		runtimeId?: string;
		operation?: 'register' | 'remove';
	}
): Promise< RuntimeAgent > {
	const body = await run( request, 'wp-coding-agents/register-runtime-agent', {
		agent_slug: agent.agentSlug,
		label: agent.label,
		...( agent.runtimeId ? { runtime_id: agent.runtimeId } : {} ),
		...( agent.operation ? { operation: agent.operation } : {} ),
	} );
	const result = registered.safeParse( body );
	if ( ! result.success ) {
		throw new Error( __( 'The site could not register the Studio agent.' ) );
	}
	return { agentSlug: result.data.agent_slug, runtimeId: result.data.runtime_id };
}

// Resolves to null when the queue stayed empty for `waitSeconds`.
export async function claimRuntimeTurn(
	request: AbilityRequest,
	runtimeId: string,
	waitSeconds = 25
): Promise< RuntimeTurn | null > {
	const body = await run( request, 'wp-coding-agents/claim-runtime-turn', {
		runtime_id: runtimeId,
		wait_seconds: Math.min( 25, Math.max( 0, waitSeconds ) ),
	} );
	const result = claimed.safeParse( body );
	if ( ! result.success ) {
		throw new Error( __( 'The site returned an unexpected runtime turn.' ) );
	}
	if ( result.data.status === 'empty' ) return null;
	const { claim } = result.data;
	const { attributes } = claim.event;
	return {
		claimId: claim.id,
		leaseToken: claim.lease_token,
		attempts: claim.attempts,
		message: claim.event.message,
		conversationId: claim.event.conversation_id,
		runId: attributes.run_id,
		claimToken: attributes.claim_token,
		actorUserId: attributes.actor_user_id,
		workspace:
			attributes.workspace_type && attributes.workspace_id
				? { workspace_type: attributes.workspace_type, workspace_id: attributes.workspace_id }
				: undefined,
		history: claim.event.conversation_history.map( ( { role, content, agent_slug } ) => ( {
			role,
			content,
			...( agent_slug ? { agentSlug: agent_slug } : {} ),
		} ) ),
	};
}

export async function writeRuntimeReply(
	request: AbilityRequest,
	turn: RuntimeTurn,
	reply: { content: string; status: 'completed' | 'failed' }
): Promise< void > {
	const bound = {
		run_id: turn.runId,
		claim_token: turn.claimToken,
		...( turn.workspace ? { workspace: turn.workspace } : {} ),
	};
	await run( request, 'agents/append-chat-run-messages', {
		...bound,
		messages: [
			{ id: crypto.randomUUID(), role: 'assistant', type: 'text', content: reply.content },
		],
	} );
	await run( request, 'agents/set-chat-run-status', { ...bound, status: reply.status } );
}

export async function ackRuntimeTurn(
	request: AbilityRequest,
	turn: RuntimeTurn
): Promise< void > {
	await run( request, 'wp-coding-agents/ack-runtime-turn', {
		claim_id: turn.claimId,
		lease_token: turn.leaseToken,
	} );
}

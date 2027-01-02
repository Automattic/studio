import { z } from 'zod';
import type { SiteConversation } from './types';

const text = z.string().nullish().catch( undefined );
const step = z.object( {
	id: text,
	type: z.enum( [ 'tool_call', 'tool_result' ] ),
	created_at: text,
	content: text,
	payload: z
		.object( {
			tool_call_id: text,
			tool_name: text,
			label: text,
			success: z.boolean().optional().catch( undefined ),
			parameters: z.unknown().optional(),
		} )
		.nullish()
		.catch( undefined ),
	metadata: z
		.object( {
			details_withheld: z.boolean().optional().catch( undefined ),
			_agents_chat_run_id: text,
			agent_slug: text,
		} )
		.nullish()
		.catch( undefined ),
} );

export function readToolStep(
	value: unknown,
	fallback: { id?: string; runId?: string; agent?: string; createdAt?: string } = {}
): SiteConversation[ 'messages' ][ number ] | undefined {
	const row = step.safeParse( value ).data;
	if ( ! row ) return;
	const { payload, metadata } = row;
	const id = row.id || fallback.id;
	if ( ! id ) return;
	const withheld = metadata?.details_withheld === true;
	return {
		id,
		role: 'assistant',
		text: '',
		agent: metadata?.agent_slug || fallback.agent,
		runId: metadata?._agents_chat_run_id || fallback.runId,
		createdAt: transcriptTime( row.created_at ) ?? fallback.createdAt,
		step: {
			kind: row.type === 'tool_call' ? 'call' : 'result',
			callId: payload?.tool_call_id || undefined,
			name: payload?.tool_name || undefined,
			label: payload?.label?.trim() || undefined,
			success: payload?.success,
			...( withheld
				? { withheld }
				: { input: payload?.parameters, output: row.content ?? undefined } ),
		},
	};
}

export function transcriptTime( value: string | null | undefined ) {
	return value?.replace( /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z' ) || undefined;
}

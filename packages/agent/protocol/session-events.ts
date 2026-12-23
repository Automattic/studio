import { __ } from '@wordpress/i18n';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';

export function findLastAssistant(
	messages: ReadonlyArray< AgentMessage >
): AssistantMessage | undefined {
	for ( let i = messages.length - 1; i >= 0; i -= 1 ) {
		const message = messages[ i ];
		if ( ( message as AssistantMessage ).role === 'assistant' ) {
			return message as AssistantMessage;
		}
	}
	return undefined;
}

// A reply that ends the turn with neither text nor a tool call: the user
// sees nothing. Any model can do this; the fast tier does it when the model
// spends its whole reasoning budget (about 4,096 tokens) before answering.
export function isEmptyStop( message: AssistantMessage | undefined ): boolean {
	return Boolean(
		message &&
			message.stopReason === 'stop' &&
			! message.content.some(
				( block ) => block.type === 'toolCall' || ( block.type === 'text' && block.text.trim() )
			)
	);
}

// An empty stop ends the turn without the user seeing why. Resume it with a
// message the user doesn't see, up to this many times per turn.
export const MAX_EMPTY_STOP_CONTINUES = 2;

// pi leaves a reply that has only reasoning out of the next request, so the
// message carries that reasoning; otherwise the model starts the same reasoning
// over and runs out again.
export function getEmptyStopContinuation( message: AssistantMessage | undefined ): string {
	const reasoning = ( message?.content ?? [] )
		.map( ( block ) => ( block.type === 'thinking' ? block.thinking : '' ) )
		.join( '' )
		.trim();
	return reasoning
		? `Your reasoning was cut off before you replied. Continue from where it stopped:\n\n${ reasoning }`
		: 'continue';
}

// A reply cut off by the output token limit. pi drops any tool call from that
// reply and asks the model again; if the turn still ends here, the user sees
// neither a finished answer nor an error.
export function isLengthStop( message: AssistantMessage | undefined ): boolean {
	return message?.stopReason === 'length';
}

// Resume a length stop with a message the user doesn't see, up to this many
// times in a row. The same bound stops a model that keeps emitting truncated
// tool calls. A complete reply resets it, so a long turn can recover many times.
export const MAX_LENGTH_STOP_CONTINUES = 2;

export function getLengthStopContinuation(): string {
	return 'Your previous reply hit the output token limit and was cut off, so any tool call in it was not run. Re-issue the work as a smaller tool call, or split it into smaller steps. Do not repeat the oversized call.';
}

export function getLengthStopError(): string {
	return __(
		'The reply was cut off because it reached the output limit. Try again with a smaller request.'
	);
}

export function withLengthStopError< E extends { messages: ReadonlyArray< AgentMessage > } >(
	event: E,
	errorMessage: string
): E {
	const last = findLastAssistant( event.messages );
	if ( ! last ) {
		return event;
	}
	return {
		...event,
		messages: event.messages.map( ( message ) =>
			message === last ? { ...last, stopReason: 'error' as const, errorMessage } : message
		),
	};
}

export interface AgentEndTurnResult {
	success: boolean;
	interrupted: boolean;
}

export function getAgentEndTurnResult(
	event: Extract< AgentSessionEvent, { type: 'agent_end' } >
): AgentEndTurnResult {
	const lastAssistant = findLastAssistant( event.messages );
	const interrupted = lastAssistant?.stopReason === 'aborted';
	return {
		success:
			! lastAssistant ||
			( lastAssistant.stopReason !== 'error' && lastAssistant.stopReason !== 'aborted' ),
		interrupted,
	};
}

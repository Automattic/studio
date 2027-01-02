import { normalizeProviderId, type ProviderId } from '@studio/providers';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { __ } from '@wordpress/i18n';

// The diagnostic on a failed assistant message that names the provider that refused the key or
// sign-in.
export const REFUSED_CREDENTIALS = 'studio.refused_credentials';

// The diagnostic on a failed assistant message whose error Studio says in its own words: `raw` is
// the provider's error, and `message` those words when `errorMessage` still holds the raw one.
export const REWRITTEN_ERROR = 'studio.rewritten_error';

export interface AgentEndFailure {
	message: string;
	// The provider's own error, when `message` replaces it. For sorting failures, never shown.
	raw?: string;
	// The provider to connect again, when it refused the key or sign-in.
	refusedBy?: ProviderId;
}

// The proxy's refusals carry their code inside the message text, since the AI
// SDKs surface only the message string; these helpers key on those codes.

/**
 * The prefix the WordPress.com provider puts on the proxy's monthly cost-cap
 * 429. pi's retry classifier treats this phrase as non-retryable.
 */
export const USAGE_CAP_ERROR_PREFIX = 'Monthly usage limit reached';

const USAGE_CAP_PATTERN = new RegExp( `(?:${ USAGE_CAP_ERROR_PREFIX }|cost_cap_exceeded)`, 'i' );

/**
 * The monthly usage cap. A bare 429 doesn't match: an upstream rate limit or a
 * throttled API key clears on retry.
 */
export function isUsageCapError( message: string | undefined | null ): boolean {
	return USAGE_CAP_PATTERN.test( message ?? '' );
}

/**
 * Both credit pools are empty (STU-2236). Unlike the monthly cap, waiting for
 * the reset doesn't clear it: the user has to buy credits.
 */
export function isOutOfCreditsError( message: string | undefined | null ): boolean {
	return /studio_out_of_credits/i.test( message ?? '' );
}

// The per-account Studio Code AI kill switch (STU-2143).
export function isAiBlockedError( message: string | undefined | null ): boolean {
	return /studio_code_ai_disabled/i.test( message ?? '' );
}

// Studio Code AI beta access isn't enabled for the account (STU-2146).
export function isAiAccessRequiredError( message: string | undefined | null ): boolean {
	return /studio_code_ai_access_required/i.test( message ?? '' );
}

type FailedMessage = Pick< AssistantMessage, 'errorMessage' | 'diagnostics' >;

const getRewrittenError = ( { diagnostics }: FailedMessage ) =>
	diagnostics?.find( ( { type } ) => type === REWRITTEN_ERROR )?.details;

/** What people read about a failed message: Studio's words for the error, or else the error. */
export function getFailureText( message: FailedMessage ): string {
	const text = getRewrittenError( message )?.message;
	return typeof text === 'string' ? text : message.errorMessage?.trim() ?? '';
}

/**
 * Extract the failure of a completed turn from its final `agent_end` event.
 * The error text lives on the last assistant message's `errorMessage`
 * (streamed API failures) or its text blocks (synthetic pre-flight errors).
 * Returns `null` for successful, interrupted, or will-retry ends — and a
 * possibly-empty `message` for failures, so callers can show fallback copy.
 */
export function getAgentEndFailure( event: AgentSessionEvent ): AgentEndFailure | null {
	if ( event.type !== 'agent_end' || event.willRetry ) {
		return null;
	}
	for ( let index = event.messages.length - 1; index >= 0; index -= 1 ) {
		const message = event.messages[ index ];
		if ( message.role !== 'assistant' ) {
			continue;
		}
		if ( message.stopReason !== 'error' ) {
			return null;
		}
		const fromErrorField = message.errorMessage?.trim();
		if ( fromErrorField ) {
			const provider = message.diagnostics?.find( ( { type } ) => type === REFUSED_CREDENTIALS )
				?.details?.provider;
			const refusedBy = typeof provider === 'string' ? normalizeProviderId( provider ) : undefined;
			const raw = getRewrittenError( message )?.raw;
			return {
				message: getFailureText( message ),
				...( typeof raw === 'string' && { raw } ),
				...( refusedBy && { refusedBy } ),
			};
		}
		const fromTextBlocks = message.content
			.filter( ( block ): block is { type: 'text'; text: string } => block.type === 'text' )
			.map( ( block ) => block.text )
			.join( '\n' )
			.trim();
		return { message: fromTextBlocks };
	}
	return null;
}

/**
 * A provider error as people read it: the SDKs put the status and raw body in
 * the message (`529 {"type":"error","error":{…}}`), and Gemini nests another
 * JSON error inside its `message` string. This drops the status codes and
 * replaces the body with its innermost message. A 429 with no body is the
 * SDK's stand-in for a rate limit, so it becomes recovery copy for a stopped
 * turn. Active auto-retries use their own retry wording. For display only:
 * the helpers above key on codes it drops.
 */
export function formatErrorMessage( message: string ): string {
	const trimmed = message.trim();
	if ( isBodylessRateLimitError( trimmed ) ) {
		return __( 'Too many requests. Try again in a moment.' );
	}
	const start = trimmed.indexOf( '{' );
	const end = trimmed.lastIndexOf( '}' );
	const body = start === -1 ? undefined : messageFromJson( trimmed.slice( start, end + 1 ) );
	if ( ! body ) {
		return trimmed;
	}
	const prefix = trimmed
		.slice( 0, start )
		.replace( /\(?\b\d{3}\b\)?/g, '' )
		.replace( /[\s:]+$/, '' )
		.trim();
	return prefix ? `${ prefix }: ${ body }` : body;
}

// The OpenAI SDK reports an empty 429 as `429 status code (no body)`. Usage-cap
// and out-of-credits refusals keep their own copy.
export function isBodylessRateLimitError( message: string | undefined | null ): boolean {
	const text = message ?? '';
	return (
		/\b429\b/.test( text ) &&
		/\(no body\)/i.test( text ) &&
		! isUsageCapError( text ) &&
		! isOutOfCreditsError( text )
	);
}

function messageFromJson( text: string ): string | undefined {
	try {
		return messageFrom( JSON.parse( text ) );
	} catch {
		return undefined;
	}
}

function messageFrom( value: unknown ): string | undefined {
	if ( typeof value === 'string' ) {
		const text = value.trim();
		return ( text.startsWith( '{' ) && messageFromJson( text ) ) || text || undefined;
	}
	if ( ! value || typeof value !== 'object' ) {
		return undefined;
	}
	const { error, message, detail } = value as Record< string, unknown >;
	return (
		( typeof error === 'object' ? messageFrom( error ) : undefined ) ??
		messageFrom( message ) ??
		messageFrom( detail )
	);
}

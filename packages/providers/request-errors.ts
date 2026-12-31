import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import { __, sprintf } from '@wordpress/i18n';
import { getProvider } from './registry';
import type { ProviderId, RetryableFailure } from './types';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const BLOCKED =
	/(?:finish_reason|incomplete): content_filter|content_policy_violation|violates usage guidelines|prompt blocked:|stopped with: (?:sensitive|safety|prohibited_content|blocklist|spii|recitation)\b/i;
const REGION = /(?:country|region|territory|location)\b.{0,40}\bnot (?:supported|available)/i;
const MODEL_REGION = /model is not available in your (?:country|region)/i;
const SPEND_LIMIT =
	/_spend_limit_(?:exceeded|reached)|_usage_limit_exceeded|reached your (?:specified )?API usage limits|budget limit exceeded|key limit exceeded|quota_exceeded|PerDay/i;
const NO_CREDITS =
	/insufficient_quota|credit_balance_exhausted|credit balance is too low|billing_error|billing_not_configured|payment_required|insufficient credits|credits? (?:is|are|have been) depleted/i;
const NO_MODEL =
	/model_not_found|\bmodels?\b.{0,80}\b(?:does not exist|(?:is )?not found|is not supported)|"not_found_error".{0,40}\bmodel:|no endpoints found for/i;
const RATE_LIMIT = /rate_limit_(?:error|exceeded)|\bslow_down\b|too[ _]many[ _]requests/i;
const BUSY =
	/overloaded|\bUNAVAILABLE\b|service_unavailable|high demand|at capacity|temporarily unavailable/i;
const SERVER_FAILED =
	/server_error|"api_error"|internal[ _](?:server )?error|provider returned (?:an )?error|finish_reason: error|malformed_response|stream ended|ended without/i;
const NETWORK =
	/connection (?:error|refused|reset|closed|lost)|network.?error|fetch failed|socket hang up|other side closed|terminated|timed? ?out|\b(?:ECONN\w+|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|ENETUNREACH|EHOSTUNREACH)\b/i;

/**
 * The HTTP status of a stream error: pi puts it first or after the API's name, and Gemini's is in
 * the body.
 */
export function getErrorStatus( message: string ): number | undefined {
	const status =
		/^(?:[\w -]+ API error \()?(\d{3})\b/.exec( message ) ??
		/^\{[\s\S]*?"code\\*"\s*:\s*(\d{3})\b/.exec( message );
	return status ? Number( status[ 1 ] ) : undefined;
}

/**
 * Says what a failed request means, for the errors every provider can answer with. An error that
 * another try can clear is a `RetryableFailure`; `undefined` leaves the provider's own words.
 */
export function describeRequestError(
	provider: ProviderId,
	message: string,
	{ modelName, billingSite }: { modelName: string; billingSite?: string }
): string | RetryableFailure | undefined {
	const { label } = getProvider( provider );
	const status = getErrorStatus( message );
	const retryable = ( text: string ): RetryableFailure => ( { message: text, retryable: true } );

	if ( isContextOverflow( { stopReason: 'error', errorMessage: message } as AssistantMessage ) ) {
		return retryable(
			sprintf(
				/* translators: %s: a model's name, such as GPT-6.1 Terra */
				__( 'This chat is too long for %s. Start a new chat, or pick another model.' ),
				modelName
			)
		);
	}
	if ( BLOCKED.test( message ) ) {
		return sprintf(
			/* translators: %s: an AI provider, such as OpenAI */
			__( '%s’s safety filter stopped this reply. Change your message, then send it again.' ),
			label
		);
	}
	if ( MODEL_REGION.test( message ) ) {
		return sprintf(
			/* translators: %s: a model's name, such as GPT-6.1 Terra */
			__( '%s isn’t available in your region. Pick another model.' ),
			modelName
		);
	}
	if ( REGION.test( message ) ) {
		return sprintf(
			/* translators: %s: an AI provider, such as OpenAI */
			__( '%s isn’t available in your region. Pick a model from another provider.' ),
			label
		);
	}
	if ( billingSite && SPEND_LIMIT.test( message ) ) {
		return sprintf(
			/* translators: 1: an AI provider, such as OpenAI, 2: a website, such as platform.openai.com */
			__( 'Your %1$s account reached a usage limit. Check your limits at %2$s.' ),
			label,
			billingSite
		);
	}
	if ( billingSite && ( status === 402 || NO_CREDITS.test( message ) ) ) {
		return sprintf(
			/* translators: 1: an AI provider, such as OpenAI, 2: a website, such as platform.openai.com */
			__( 'Your %1$s account is out of credits or has a billing problem. Check it at %2$s.' ),
			label,
			billingSite
		);
	}
	if ( NO_MODEL.test( message ) ) {
		return sprintf(
			/* translators: %s: a model's name, such as GPT-6.1 Terra */
			__( '%s isn’t available on your account. Pick another model, or add one in Manage models.' ),
			modelName
		);
	}
	// Any other refusal is about the request itself, which the provider's words explain best.
	if ( status && status >= 400 && status < 500 && status !== 408 && status !== 429 ) {
		return undefined;
	}
	if ( status === 429 || RATE_LIMIT.test( message ) ) {
		return retryable(
			sprintf(
				/* translators: %s: an AI provider, such as OpenAI */
				__( '%s is limiting requests right now. Try again in a moment.' ),
				label
			)
		);
	}
	if ( status === 503 || status === 529 || BUSY.test( message ) ) {
		return retryable(
			sprintf(
				/* translators: %s: an AI provider, such as OpenAI */
				__( '%s is busy right now. Try again in a few minutes.' ),
				label
			)
		);
	}
	if ( ( status && status >= 500 ) || SERVER_FAILED.test( message ) ) {
		return retryable(
			sprintf(
				/* translators: %s: an AI provider, such as OpenAI */
				__( '%s had a problem and couldn’t finish the reply. Try again.' ),
				label
			)
		);
	}
	if ( status === 408 || NETWORK.test( message ) ) {
		return retryable(
			sprintf(
				/* translators: %s: an AI provider, such as OpenAI */
				__( 'The connection to %s failed. Check your internet connection, then try again.' ),
				label
			)
		);
	}
	return undefined;
}

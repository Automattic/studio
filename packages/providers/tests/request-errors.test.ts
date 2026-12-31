import { isContextOverflow, isRetryableAssistantError } from '@earendil-works/pi-ai';
import { describe, expect, it } from 'vitest';
import { getDefaultAiModel } from '../models';
import { getProviderServices } from '../services';
import type { AiProviderId } from '../types';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const key = { method: 'api-key', apiKey: 'key' };
const chatgpt = { method: 'chatgpt', accessToken: 'token' };

const rewrite = async ( provider: AiProviderId, config: object, raw: string ) =>
	(
		await getProviderServices( provider ).ai!.model(
			config as never,
			getDefaultAiModel( provider ),
			{}
		)
	).rewriteError!( raw );

const failed = ( errorMessage: string ) =>
	( { stopReason: 'error', errorMessage } ) as AssistantMessage;

// Errors only the user can clear, in the shape pi passes them on, and part of what Studio says.
const FINAL: [ AiProviderId, object, string, string ][] = [
	[
		'anthropic',
		key,
		'400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
		'out of credits',
	],
	[
		'anthropic',
		key,
		'429 {"type":"error","error":{"type":"rate_limit_error","message":"You have reached your API usage limits: ...","details":{"error_code":"enforced_spend_limit_reached"}}}',
		'reached a usage limit',
	],
	[
		'anthropic',
		key,
		'404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-sonnet-5-6"}}',
		'isn’t available on your account',
	],
	[ 'anthropic', key, 'Provider stopped with: sensitive', 'safety filter' ],
	[
		'openai',
		key,
		'OpenAI API error (429): {"message":"You exceeded your current quota.","type":"insufficient_quota","code":"credit_balance_exhausted"}',
		'out of credits',
	],
	[
		'openai',
		key,
		'OpenAI API error (429): {"message":"Limit reached.","code":"project_spend_limit_exceeded"}',
		'reached a usage limit',
	],
	[
		'openai',
		key,
		'OpenAI API error (404): {"message":"The model `gpt-6.1-terra` does not exist or you do not have access to it.","code":"model_not_found"}',
		'GPT-6.1 Terra isn’t available on your account',
	],
	[
		'openai',
		key,
		'OpenAI API error (403): {"message":"Country, region, or territory not supported"}',
		'OpenAI isn’t available in your region',
	],
	[ 'openai', key, 'OpenAI API error: Response incomplete: content_filter', 'safety filter' ],
	[
		'openai',
		chatgpt,
		'OpenAI API error (429): {"code":"subscription_sharing_workplace_individual_usage_limit_exceeded"}',
		'Ask its admin',
	],
	[
		'gemini',
		key,
		'{"error":{"message":"{\\"error\\":{\\"code\\":429,\\"message\\":\\"You exceeded your current quota.\\",\\"details\\":[{\\"quotaId\\":\\"GenerateRequestsPerDayPerProject\\"}]}}","code":429}}',
		'reached a usage limit',
	],
	[
		'gemini',
		key,
		'{"error":{"code":429,"message":"You exceeded your current quota.\\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0","status":"RESOURCE_EXHAUSTED"}}',
		'no free use',
	],
	[
		'openrouter',
		{ ...key, models: [] },
		'404: {"message":"No endpoints found matching your data policy.","code":404}',
		'privacy settings',
	],
	[ 'gemini', key, 'Google prompt blocked: PROHIBITED_CONTENT', 'safety filter' ],
	[
		'meta',
		key,
		'meta API error (402): {"message":"Billing account issue.","type":"billing_error","code":"billing_not_configured"}',
		'dev.meta.ai',
	],
];

// Errors another try can clear.
const RETRYABLE: [ AiProviderId, object, string, string ][] = [
	[
		'anthropic',
		key,
		'529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
		'Anthropic is busy',
	],
	[ 'anthropic', key, 'Anthropic stream ended before message_stop', 'had a problem' ],
	[
		'openai',
		key,
		'OpenAI API error (429): {"message":"Rate limit reached for requests","code":"rate_limit_exceeded"}',
		'OpenAI is limiting requests',
	],
	[ 'openai', key, 'server_error: The server had an error', 'had a problem' ],
	[
		'openai',
		chatgpt,
		'OpenAI API error (503): {"code":"subscription_sharing_usage_unavailable"}',
		'unavailable right now',
	],
	[
		'gemini',
		key,
		'{"error":{"message":"{\\"error\\":{\\"code\\":503,\\"message\\":\\"This model is overloaded.\\",\\"status\\":\\"UNAVAILABLE\\"}}","code":503}}',
		'Google Gemini is busy',
	],
	[
		'meta',
		key,
		'meta API error (429): {"message":"Rate limit exceeded. Please retry after 15 seconds.","code":"rate_limit_exceeded"}',
		'Meta is limiting requests',
	],
	[ 'xai', key, 'xai API error (429): 429 status code (no body)', 'xAI is limiting requests' ],
	[
		'openrouter',
		{ ...key, models: [] },
		'429: {"message":"Rate limit exceeded","code":429}',
		'OpenRouter is limiting requests',
	],
	[ 'github-copilot', { copilotToken: 't' }, 'Connection error.', 'Check your internet' ],
	[ 'wpcom', { token: 't' }, '502 Bad gateway', 'WordPress.com had a problem' ],
];

describe( 'request errors', () => {
	it.each( FINAL )( 'ends the turn for %s with %o on %s', async ( provider, config, raw, text ) => {
		const message = await rewrite( provider, config, raw );

		expect( message ).toEqual( expect.stringContaining( text ) );
		expect( isRetryableAssistantError( failed( message as string ) ) ).toBe( false );
	} );

	it.each( RETRYABLE )(
		'leaves pi to retry for %s with %o on %s',
		async ( provider, config, raw, text ) => {
			expect( await rewrite( provider, config, raw ) ).toEqual( {
				message: expect.stringContaining( text ),
				retryable: true,
			} );
			expect( isRetryableAssistantError( failed( raw ) ) ).toBe( true );
		}
	);

	it( 'leaves a chat that is too long for pi to compact', async () => {
		const raw =
			'400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 213462 tokens > 200000 maximum"}}';

		expect( isContextOverflow( failed( raw ) ) ).toBe( true );
		expect( await rewrite( 'anthropic', key, raw ) ).toEqual( {
			message: expect.stringContaining( 'too long' ),
			retryable: true,
		} );
	} );

	it( 'keeps the provider’s words for a refusal it explains itself', async () => {
		expect(
			await rewrite(
				'anthropic',
				key,
				'400 {"type":"error","error":{"type":"invalid_request_error","message":"tools.0: invalid schema"}}'
			)
		).toBeUndefined();
	} );
} );

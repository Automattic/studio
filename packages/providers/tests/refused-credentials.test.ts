import { describe, expect, it } from 'vitest';
import { getDefaultAiModel } from '../models';
import { getProviderServices } from '../services';
import type { AiProviderId } from '../types';

const key = { method: 'api-key', apiKey: 'bad' };

// What each provider's API answered a made-up key or sign-in with, as pi passes it on.
const REFUSALS: [ AiProviderId, object, string, string ][] = [
	[
		'anthropic',
		key,
		'401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_1"}',
		'Anthropic rejected the API key. Connect Anthropic again in Settings.',
	],
	[
		'anthropic',
		{ method: 'setup-token', token: 'sk-ant-oat01-bad' },
		'401 {"type":"error","error":{"type":"authentication_error","message":"OAuth access token is invalid."}}',
		'Anthropic no longer accepts your sign-in. Connect Anthropic again in Settings.',
	],
	[
		'openai',
		key,
		'OpenAI API error (401): {"message":"Incorrect API key provided: bad.","type":"invalid_request_error","code":"invalid_api_key","param":null}',
		'OpenAI rejected the API key. Connect OpenAI again in Settings.',
	],
	[
		'openai',
		{ method: 'chatgpt', accessToken: 'bad' },
		'OpenAI API error (401): {"code":"invalid_api_key","message":"Incorrect API key provided: bad.","param":null,"type":"invalid_request_error"}',
		'Your ChatGPT sign-in no longer works. Connect ChatGPT again in Settings.',
	],
	[
		'gemini',
		key,
		'{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 400,\\n    \\"message\\": \\"API key not valid. Please pass a valid API key.\\",\\n    \\"status\\": \\"INVALID_ARGUMENT\\",\\n    \\"details\\": [{\\"reason\\": \\"API_KEY_INVALID\\"}]}}"}}',
		'Google Gemini rejected the API key. Connect Google Gemini again in Settings.',
	],
	[
		'meta',
		key,
		'meta API error (401): {"code":"invalid_api_key","message":"Unauthorized","param":null,"type":"authentication_error"}',
		'Meta rejected the API key. Connect Meta again in Settings.',
	],
	[
		'xai',
		key,
		'xai API error (400): 400 "Incorrect API key provided. You can obtain an API key from https://console.x.ai."',
		'xAI rejected the API key. Connect xAI again in Settings.',
	],
	[
		'openrouter',
		{ ...key, models: [] },
		'401 {"type":"error","error":{"type":"authentication_error","message":"Missing Authentication header"}}',
		'OpenRouter rejected the API key. Connect OpenRouter again in Settings.',
	],
	[
		'wpcom',
		{ token: 'bad' },
		'401 {"code":"invalid_token","message":"The OAuth2 token is invalid."}',
		'WordPress.com no longer accepts your sign-in. Connect WordPress.com again in Settings.',
	],
	[
		'github-copilot',
		{ copilotToken: 'bad' },
		'401 unauthorized: token expired',
		'GitHub Copilot no longer accepts your sign-in. Connect GitHub Copilot again in Settings.',
	],
];

describe( 'refused credentials', () => {
	it.each( REFUSALS )( 'names %s when it refuses %o', async ( provider, config, raw, message ) => {
		const { rewriteError } = await getProviderServices( provider ).ai!.model(
			config as never,
			getDefaultAiModel( provider ),
			{}
		);

		expect( rewriteError!( raw ) ).toEqual( { refusedBy: provider, message } );
		// Other failures don't ask people to connect again.
		expect( rewriteError!( '500 Internal error with request 401' ) ).not.toHaveProperty(
			'refusedBy'
		);
	} );
} );

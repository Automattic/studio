import assert from 'node:assert/strict';
import { test } from 'vitest';
import { modelList, parseGeminiPath } from '../modal/gemini-proxy.mjs';

test( 'parseGeminiPath maps Gemini API calls to model and method', () => {
	assert.deepEqual(
		parseGeminiPath( '/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse' ),
		{
			model: 'gemini-4-neon',
			method: 'streamGenerateContent',
			query: '?alt=sse',
		}
	);
	assert.deepEqual( parseGeminiPath( '/v1/models/gemini-4-neon:countTokens' ), {
		model: 'gemini-4-neon',
		method: 'countTokens',
		query: '',
	} );
	assert.equal( parseGeminiPath( '/v1beta/models' ), null );
	assert.equal( parseGeminiPath( '/v1beta/files/abc' ), null );
} );

test( 'modelList lists only the Google models', () => {
	const list = modelList( {
		models: {
			opus: { id: 'claude-opus-5-5', provider: 'anthropic' },
			neon: { id: 'gemini-4-neon', provider: 'google' },
		},
	} );
	assert.deepEqual(
		list.models.map( ( m ) => m.name ),
		[ 'models/gemini-4-neon' ]
	);
} );

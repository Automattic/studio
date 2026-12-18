import assert from 'node:assert/strict';
import { test } from 'vitest';
import { modelList, parseGeminiPath, upstreamPath } from '../modal/gemini-proxy.mjs';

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

test( 'upstreamPath forwards only configured Google models, known methods and alt=sse', () => {
	const config = {
		models: {
			neon: { id: 'gemini-4-neon', provider: 'google' },
			opus: { id: 'claude-opus-5-5', provider: 'anthropic' },
		},
	};
	assert.equal(
		upstreamPath( '/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse&key=secret', config ),
		'gemini-4-neon:streamGenerateContent?alt=sse'
	);
	assert.equal(
		upstreamPath( '/v1/models/gemini-4-neon:countTokens', config ),
		'gemini-4-neon:countTokens'
	);
	assert.equal( upstreamPath( '/v1/models/claude-opus-5-5:generateContent', config ), null );
	assert.equal( upstreamPath( '/v1/models/gemini-4-neon:deleteEverything', config ), null );
	assert.equal( upstreamPath( '/v1/models/evil.example:generateContent', config ), null );
	assert.equal(
		upstreamPath( '/v1/models/gemini-4-argon:generateContent', config, {
			BENCH_GEMINI_MODEL: 'gemini-4-argon',
		} ),
		'gemini-4-argon:generateContent'
	);
} );

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { modelCost } from '../lib/cost.mjs';
import { mcpCalls, toolCounts } from '../lib/record.mjs';
import { config } from './helpers.mjs';

test( 'modelCost: list price and the same cost in input tokens', () => {
	const cost = modelCost( config.models.opus.prices, {
		input: 1000,
		cacheRead: 1_000_000,
		cacheWrite: 0,
		output: 1000,
	} );
	// 1000*4 + 1M*0.2 + 1000*20 = 224,000 µ$ = $0.224; / $4 per 1M = 56,000 tokens
	assert.equal( cost.usd, 0.224 );
	assert.equal( cost.weightedTokens, 56_000 );
	assert.equal( modelCost( undefined, {} ), null );
} );

test( 'mcpCalls: counts Studio and image tool calls in every CLI naming', () => {
	const calls = [
		{ name: 'Bash' },
		{ name: 'mcp__studio__site_create' },
		{ name: 'mcp__studio__validate_blocks' },
		{ name: 'mcp__bench_images__generate_images' },
		{ name: 'call_mcp_tool', input: { ServerName: 'studio', ToolName: 'site_create' } },
		{ name: 'call_mcp_tool', input: { ServerName: 'bench_images', ToolName: 'generate_images' } },
		{ name: 'mcp__other__x' },
	];
	assert.deepEqual( mcpCalls( calls ), { studio: 3, images: 2, other: 1 } );
	assert.equal( toolCounts( calls )[ 'mcp__studio__site_create' ], 2 );
} );

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { upgradeRecord } from '../lib/record.mjs';
import { trialResult } from '../lib/schema.mjs';
import { BLOCKS } from './fixtures/outcome.mjs';
import { config, recordOf } from './helpers.mjs';

test( 'buildRecord: a Studio trial', () => {
	const r = recordOf();
	assert.equal( r.success, true );
	assert.equal( r.trialId, 'cafe-sol-studio-medium-trunk-1' );
	assert.equal( r.time.agentMs, 3000 );
	assert.equal( r.modelRequests, 12 );
	assert.equal( r.tools.calls, 3 );
	assert.equal( r.tools.errors, 1 );
	assert.equal( r.tokens.total, 115 );
	assert.equal( r.blocks.validPct, 66.7 );
	assert.deepEqual( r.effort, { requested: 'medium', applied: 'medium' } );
	assert.ok(
		trialResult.safeParse( r ).success,
		JSON.stringify( trialResult.safeParse( r ).error?.issues )
	);
} );

test( 'buildRecord: Studio on the wrong model fails the trial', () => {
	const r = recordOf( {}, { result: { model: 'claude-sonnet-5-5' } } );
	assert.equal( r.success, false );
	assert.match( r.problems[ 0 ], /model mismatch/ );
} );

test( 'buildRecord: a Studio version that ignores the effort fails the trial', () => {
	const r = recordOf( { effort: 'high' }, { result: { thinking: undefined } } );
	assert.equal( r.success, false );
	assert.deepEqual( r.effort, { requested: 'high', applied: 'medium' } );
	assert.match( r.problems.join(), /effort mismatch: asked high, ran at medium/ );
} );

test( 'buildRecord: a CLI trial takes time and requests from the sidecar', () => {
	const r = recordOf( { agent: 'codex' } );
	assert.equal( r.agent.id, 'codex' );
	assert.equal( r.time.agentMs, 6000 );
	assert.equal( r.modelRequests, 8 );
	assert.equal( r.success, true );
} );

const DEFAULT_ONLY = {
	sites: [
		{
			created: true,
			theme: { stylesheet: 'twentytwentyfive', isBlockTheme: true },
			content: [
				{ id: 2, type: 'page', slug: 'sample-page', content: BLOCKS },
				{ id: 1, type: 'post', slug: 'hello-world', content: BLOCKS },
			],
			themeChanges: [],
		},
	],
};
const ASKED =
	'Which look should I build?\n\n1. **Earthy**\n2. **Retro**\n\nReply with a number, or describe your own.';

test( 'buildRecord: stopping on a question with only the default pages is "stopped to ask the user"', () => {
	const r = recordOf(
		{ agent: 'claude-code', model: 'opus', mcp: true },
		{ result: { outcome: DEFAULT_ONLY, textSegments: [ 'Site made.', ASKED ] } }
	);
	assert.equal( r.success, false );
	assert.deepEqual( r.problems, [ 'stopped to ask the user' ] );
} );

test( 'buildRecord: only the default pages and no question is "site has no content"', () => {
	const r = recordOf(
		{ agent: 'claude-code', model: 'opus' },
		{ result: { outcome: DEFAULT_ONLY, textSegments: [ 'Done.' ] } }
	);
	assert.deepEqual( r.problems, [ 'site has no content' ] );
} );

test( 'buildRecord: a built site that ends with an offer is still a success', () => {
	const r = recordOf(
		{ agent: 'claude-code', model: 'opus' },
		{ result: { textSegments: [ 'Built it.\n\nWant me to add a blog?' ] } }
	);
	assert.equal( r.success, true );
} );

test( 'upgradeRecord: old harness-bench records read as trials', () => {
	const old = {
		runId: 'cafe-sol-cli-1',
		batch: '2026-12-08T12-30-39-847Z',
		prompt: 'cafe',
		pair: 'sol',
		side: 'cli',
		harness: 'codex',
		modelRequested: 'gpt-6.2-sol',
		studioCommit: 'c4bf9718e0000000',
		success: true,
		tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
		wallMs: 5,
	};
	const r = upgradeRecord( old, config.models );
	assert.equal( r.agent.id, 'codex' );
	assert.equal( r.model.key, 'sol' );
	assert.equal( r.studio.ref, 'c4bf9718' );
	assert.equal( r.job, old.batch );
	assert.equal( upgradeRecord( r ), r );
} );

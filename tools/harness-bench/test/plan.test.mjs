import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildMatrix, studioLabel, trialIdFor } from '../lib/plan.mjs';
import { config, TASK, TRUNK } from './helpers.mjs';

const { opus, sol } = config.models;

test( 'buildMatrix: every task × model × harness × effort × version × attempt the agents can run', () => {
	const { trials, skipped } = buildMatrix( {
		tasks: [ TASK ],
		models: [ opus, sol ],
		agents: [ 'studio', 'claude-code', 'codex' ],
		efforts: [ 'low', 'high' ],
		studios: [ TRUNK ],
		attempts: 2,
	} );
	// Studio runs both models, Claude Code only Opus, Codex only Sol: 4 pairs × 2 efforts × 2 attempts.
	assert.equal( trials.length, 16 );
	assert.deepEqual( skipped, [
		{ agent: 'codex', model: 'opus' },
		{ agent: 'claude-code', model: 'sol' },
	] );
	assert.equal( new Set( trials.map( ( t ) => t.id ) ).size, 16 );
} );

test( 'buildMatrix: the Studio MCP goes only to the CLIs', () => {
	const { trials } = buildMatrix( {
		tasks: [ TASK ],
		models: [ opus ],
		agents: [ 'studio', 'claude-code' ],
		mcp: [ false, true ],
		efforts: [ 'medium' ],
		studios: [ TRUNK ],
	} );
	assert.deepEqual(
		trials.map( ( t ) => t.id ).sort(),
		[
			'cafe-opus-claude-code-medium-trunk-1',
			'cafe-opus-claude-code-mcp-medium-trunk-1',
			'cafe-opus-studio-medium-trunk-1',
		].sort()
	);
} );

test( 'studioLabel and trialIdFor name versions safely', () => {
	assert.equal( studioLabel( { ref: '#6812', sha: 'f'.repeat( 40 ) } ), 'pr-6812' );
	assert.equal( studioLabel( { ref: 'v2.7.0' } ), 'v2.7.0' );
	assert.equal( studioLabel( { ref: 'abcdef1234567890', sha: 'abcdef1234567890' } ), 'abcdef12' );
	const id = trialIdFor( {
		task: TASK,
		model: sol,
		agent: 'codex',
		mcp: true,
		effort: 'high',
		studio: TRUNK,
		attempt: 3,
	} );
	assert.equal( id, 'cafe-sol-codex-mcp-high-trunk-3' );
} );

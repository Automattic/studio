import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildMatrix, studioLabel, trialIdFor } from '../lib/plan.mjs';
import { config, TASK, TRUNK } from './helpers.mjs';

const { opus, sol } = config.models;
const haiku = { key: 'claude-haiku-5-5', id: 'claude-haiku-5-5', provider: 'anthropic' };
const grok = { key: 'grok', id: 'grok-9', provider: 'xai' };

test( 'buildMatrix: a harness names the agent for each model, so models and harnesses never multiply', () => {
	const { trials, skipped } = buildMatrix( {
		tasks: [ TASK ],
		models: [ opus, sol ],
		harnesses: [ 'studio', 'cli' ],
		efforts: [ 'low', 'high' ],
		studios: [ TRUNK ],
		attempts: 2,
	} );
	// 2 models × 2 harnesses × 2 efforts × 2 attempts.
	assert.equal( trials.length, 16 );
	assert.deepEqual( skipped, [] );
	assert.deepEqual(
		[ ...new Set( trials.map( ( t ) => `${ t.model.key }:${ t.agent }` ) ) ].sort(),
		[ 'opus:claude-code', 'opus:studio', 'sol:codex', 'sol:studio' ]
	);
	assert.equal( new Set( trials.map( ( t ) => t.id ) ).size, 16 );
} );

test( 'buildMatrix: cli+mcp is the same CLI with the Studio MCP', () => {
	const { trials } = buildMatrix( {
		tasks: [ TASK ],
		models: [ opus, haiku ],
		harnesses: [ 'cli', 'cli+mcp' ],
		efforts: [ 'medium' ],
		studios: [ TRUNK ],
	} );
	assert.deepEqual(
		trials.map( ( t ) => t.id ).sort(),
		[
			'cafe-claude-haiku-5-5-claude-code-medium-trunk-1',
			'cafe-claude-haiku-5-5-claude-code-mcp-medium-trunk-1',
			'cafe-opus-claude-code-medium-trunk-1',
			'cafe-opus-claude-code-mcp-medium-trunk-1',
		].sort()
	);
} );

test( 'buildMatrix: a maker with no CLI here runs only in Studio', () => {
	const { trials, skipped } = buildMatrix( {
		tasks: [ TASK ],
		models: [ grok ],
		harnesses: [ 'studio', 'cli' ],
		efforts: [ 'medium' ],
		studios: [ TRUNK ],
	} );
	assert.deepEqual(
		trials.map( ( t ) => t.agent ),
		[ 'studio' ]
	);
	assert.deepEqual( skipped, [ { harness: 'cli', model: 'grok' } ] );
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

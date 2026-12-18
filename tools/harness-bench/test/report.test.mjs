import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildMarkdown, groupTrials, jobResult, median, varyingAxes } from '../lib/report.mjs';
import { recordOf } from './helpers.mjs';

const tokens = ( total ) => ( {
	usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, totalTokens: total },
} );

test( 'groupTrials holds every variable but the axis fixed', () => {
	const records = [
		recordOf( { harness: 'studio', model: 'sol' } ),
		recordOf( { harness: 'cli', model: 'sol' }, { result: tokens( 230 ) } ),
		recordOf( { harness: 'studio', model: 'opus' } ),
		recordOf( { harness: 'cli', model: 'opus' } ),
	];
	assert.deepEqual( varyingAxes( records ), [ 'harness', 'model' ] );
	const byHarness = groupTrials( records, { axis: 'harness' } );
	assert.equal( byHarness.length, 2 );
	assert.deepEqual(
		byHarness.map( ( g ) => [ g.fixed.model, g.columns.map( ( c ) => c.label ) ] ),
		[
			[ 'sol', [ 'studio', 'codex' ] ],
			[ 'opus', [ 'studio', 'claude-code' ] ],
		]
	);
	// Comparing models holds the harness: Studio on Sol vs Studio on Opus, and
	// each model's own CLI (Codex vs Claude Code).
	const byModel = groupTrials( records, { axis: 'model' } );
	assert.deepEqual(
		byModel.map( ( g ) => g.fixed.harness ),
		[ 'studio', 'cli' ]
	);
} );

test( 'buildMarkdown: one table per comparison with the change against the baseline', () => {
	const records = [
		recordOf( { harness: 'studio' } ),
		recordOf( { harness: 'cli' }, { result: tokens( 230 ) } ),
	];
	const md = buildMarkdown( records );
	assert.match( md, /## By harness/ );
	assert.match( md, /### cafe · model sol, effort medium, studio version trunk/ );
	assert.match( md, /\| Tokens total \| 115 \| 230 \(\+100%\) \|/ );
	assert.match( md, /\| Agent time \(s\) \| 3 \| 6 \(\+100%\) \|/ );
	const withBase = buildMarkdown( records, { baseline: 'cli' } );
	assert.match( withBase, /\| Tokens total \| 115 \(-50%\) \| 230 \|/ );
} );

test( 'jobResult counts trials and keeps the medians of each comparison', () => {
	const records = [
		recordOf( { harness: 'studio' } ),
		recordOf( { harness: 'cli' }, { sidecar: [ { wallMs: 1, modelReported: 'other' } ] } ),
	];
	const result = jobResult( records, { job: 'job-1' } );
	assert.equal( result.trials, 2 );
	assert.equal( result.failed, 1 );
	assert.equal( result.comparisons[ 0 ].axis, 'harness' );
	assert.equal( median( [ 3, 1, 2 ] ), 2 );
	assert.equal( median( [ 4, 1, 2, 3 ] ), 2.5 );
} );

test( 'a trial run again replaces the earlier one', () => {
	const first = recordOf( { harness: 'studio' }, { result: tokens( 1 ) } );
	const again = recordOf( { harness: 'studio' }, { result: tokens( 3 ) } );
	const other = recordOf( { harness: 'cli' }, { result: tokens( 2 ) } );
	const [ group ] = groupTrials( [ first, other, again ] );
	assert.deepEqual(
		group.columns.map( ( c ) => c.cells[ 'Tokens total' ] ),
		[ 3, 2 ]
	);
} );

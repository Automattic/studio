import assert from 'node:assert/strict';
import { test } from 'vitest';
import { formatMatrix, parseSelection, planMatrix, summarizePick } from '../lib/selection.mjs';
import { config, TASK } from './helpers.mjs';

const tasks = [ TASK, { ...TASK, id: 'restaurant' } ];
const pick = ( flags ) => parseSelection( flags, { config, tasks } );
const summary = ( sel, compare ) => summarizePick( sel, { index: new Map(), config, compare } );

test( 'picking a model brings its own CLI: the count is models × harnesses, not models × agents', () => {
	const sel = pick( { tasks: 'cafe,restaurant', models: 'opus,sol', efforts: 'low,medium,high' } );
	const s = summary( sel, 'harness' );
	assert.equal( s.ok, true );
	// 2 tasks × 2 models × (Studio, own CLI) × 3 efforts.
	assert.equal( s.trials.length, 24 );
	assert.match( s.line, /24 trials/ );
} );

test( 'any catalog model id works, beside the presets', () => {
	const sel = pick( { tasks: 'cafe', models: 'opus,claude-sonnet-5-5', harnesses: 'cli' } );
	assert.deepEqual(
		sel.models.map( ( m ) => [ m.key, m.provider ] ),
		[
			[ 'opus', 'anthropic' ],
			[ 'claude-sonnet-5-5', 'anthropic' ],
		]
	);
	assert.ok( sel.models[ 1 ].prices.input > 0 );
	assert.equal( summary( sel, 'model' ).ok, true );
} );

test( 'a comparison needs two values of its variable', () => {
	const sel = pick( { tasks: 'cafe', models: 'opus,sol', harnesses: 'studio' } );
	assert.equal( summary( sel, 'harness' ).ok, false );
	assert.equal( summary( sel, 'model' ).ok, true );
} );

test( 'the matrix shows a row per model and each cell names its agent', () => {
	const sel = pick( { tasks: 'cafe', models: 'opus,sol', harnesses: 'studio,cli+mcp' } );
	const matrix = planMatrix( summary( sel, 'harness' ).trials );
	assert.deepEqual( matrix.columns, [ 'WordPress Studio', 'Its own CLI + Studio MCP' ] );
	assert.deepEqual(
		matrix.rows.map( ( r ) => [ r.model, ...r.cells.map( ( c ) => `${ c.agent } ${ c.count }` ) ] ),
		[
			[ 'Opus 5.5', 'WordPress Studio 1', 'Claude Code 1' ],
			[ 'Sol 6.2', 'WordPress Studio 1', 'Codex CLI 1' ],
		]
	);
	assert.match( formatMatrix( matrix ), /Opus 5\.5\s+1\s+Claude Code 1/ );
} );

test( 'parseSelection rejects names it does not know', () => {
	assert.throws( () => pick( { tasks: 'cafe', models: 'gpt-9' } ), /Unknown model: gpt-9/ );
	assert.throws(
		() => pick( { tasks: 'cafe', models: 'opus', harnesses: 'codex' } ),
		/Unknown harness/
	);
} );

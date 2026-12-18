import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseSelection, summarizePick } from '../lib/selection.mjs';
import { config, TASK } from './helpers.mjs';

const tasks = [ TASK, { ...TASK, id: 'restaurant' } ];
const pick = ( flags ) => parseSelection( flags, { config, tasks } );

test( 'summarizePick counts trials as you pick', () => {
	const sel = pick( {
		tasks: 'cafe,restaurant',
		models: 'opus',
		agents: 'studio,claude-code',
		efforts: 'low,medium,high',
	} );
	const summary = summarizePick( sel, { index: new Map(), config, compare: 'harness' } );
	assert.equal( summary.ok, true );
	assert.equal( summary.trials.length, 12 );
	assert.match( summary.line, /12 trials/ );
} );

test( 'summarizePick: a comparison needs two values of its variable', () => {
	const sel = pick( { tasks: 'cafe', models: 'opus,sol', agents: 'studio' } );
	assert.equal( summarizePick( sel, { index: new Map(), config, compare: 'harness' } ).ok, false );
	assert.equal( summarizePick( sel, { index: new Map(), config, compare: 'model' } ).ok, true );
} );

test( 'summarizePick: no table changes only the harness when the CLIs share no model', () => {
	const sel = pick( { tasks: 'cafe', models: 'opus,sol', agents: 'claude-code,codex' } );
	const summary = summarizePick( sel, { index: new Map(), config, compare: 'harness' } );
	assert.equal( summary.ok, false );
	assert.match( summary.why, /No table would change only the harness/ );
} );

test( 'parseSelection rejects names it does not know', () => {
	assert.throws(
		() => pick( { tasks: 'cafe', models: 'gpt-9', agents: 'studio' } ),
		/Unknown model: gpt-9/
	);
	assert.throws(
		() => pick( { tasks: 'cafe', models: 'opus', agents: 'studio', mcp: 'maybe' } ),
		/--mcp/
	);
} );

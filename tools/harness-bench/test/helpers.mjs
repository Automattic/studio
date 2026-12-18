// Trials and records for the tests, built the way the bench builds them.
import { loadConfig } from '../lib/config.mjs';
import { buildMatrix } from '../lib/plan.mjs';
import { buildRecord } from '../lib/record.mjs';
import { OUTCOME } from './fixtures/outcome.mjs';

export const config = loadConfig();

export const TASK = {
	id: 'cafe',
	title: 'Cafe',
	site: 'cafe',
	text: 'Build a cafe site.',
	hash: 'abc',
};
export const TRUNK = { ref: 'trunk', sha: '0a801617aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' };

const STUDIO_RESULT = {
	success: true,
	model: 'gpt-6.2-sol',
	thinking: 'medium',
	numTurns: 12,
	turnDurationsMs: [ 1000, 2000 ],
	usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, totalTokens: 115 },
	toolCalls: [ { name: 'Write' }, { name: 'Write' }, { name: 'mcp__studio__site_create' } ],
	toolEvents: [ { isError: true }, {}, {} ],
	outcome: OUTCOME,
};

function trialOf( {
	agent = 'studio',
	model = 'sol',
	effort = 'medium',
	mcp = false,
	studio = TRUNK,
	attempt = 1,
} = {} ) {
	const { trials } = buildMatrix( {
		tasks: [ TASK ],
		models: [ config.models[ model ] ],
		agents: [ agent ],
		mcp: [ mcp ],
		efforts: [ effort ],
		studios: [ studio ],
		attempts: attempt,
	} );
	return trials.at( -1 );
}

export function recordOf( trialOptions = {}, { result = {}, sidecar } = {} ) {
	const trial = trialOf( trialOptions );
	const isStudio = trial.agent === 'studio';
	return buildRecord( {
		trial,
		job: 'job-1',
		result: { ...STUDIO_RESULT, model: trial.model.id, ...result },
		sidecar:
			sidecar ??
			( isStudio ? [] : [ { wallMs: 6000, modelRequests: 8, modelReported: trial.model.id } ] ),
		wallMs: 9000,
		startedAt: 0,
	} );
}

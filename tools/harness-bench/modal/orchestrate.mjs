#!/usr/bin/env node
// Runs in the job's orchestrator sandbox on Modal (see modal/launch.mjs):
// starts one sandbox per trial, within the limits, and leaves everything on
// the jobs Volume at /jobs/<job>/. Nothing needs the launching computer.
//
//   /jobs/<job>/config.json   the plan: trials, images, settings
//   /jobs/<job>/status.json   { state: running | done | failed, done, total }
//   /jobs/<job>/trials/<id>/  one folder per trial (result.json and the rest)
//   /jobs/<job>/logs/<id>.log each trial sandbox's output
//   /jobs/<job>/result.json, summary.md   when the job ends
//
//   node modal/orchestrate.mjs --job <id>
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { writeJobSummary } from '../lib/jobs.mjs';
import { pool, REMOTE_ARCHIVE, REMOTE_JOBS, runTrialSandbox } from './sandbox.mjs';

export const JOB_CONFIG_UPLOAD = '/tmp/job-config.json';

export async function orchestrate( {
	client,
	job,
	jobsDir = REMOTE_JOBS,
	codeArchive = REMOTE_ARCHIVE,
	log = console.log,
} ) {
	const dir = path.join( jobsDir, job );
	mkdirSync( dir, { recursive: true } );
	const configFile = path.join( dir, 'config.json' );
	if ( ! existsSync( configFile ) && existsSync( JOB_CONFIG_UPLOAD ) )
		copyFileSync( JOB_CONFIG_UPLOAD, configFile );
	const jobConfig = JSON.parse( readFileSync( configFile, 'utf8' ) );
	const { settings: config, trials, images } = jobConfig;
	const modal = config.modal;
	const startedAt = new Date().toISOString();
	let done = 0;
	const status = ( fields ) =>
		writeFileSync(
			path.join( dir, 'status.json' ),
			`${ JSON.stringify( { job, startedAt, total: trials.length, done, ...fields }, null, 2 ) }\n`
		);
	status( { state: 'running' } );
	const app = await client.apps.fromName( modal.appName, { createIfMissing: true } );
	const secret = await client.secrets.fromName( modal.secretName );
	const volume = await client.volumes.fromName( modal.volumeName, { createIfMissing: true } );
	const imageOf = new Map();
	for ( const [ sha, name ] of Object.entries( images ) )
		imageOf.set( sha, await client.images.fromName( name ) );
	const maxParallel = jobConfig.maxParallel ?? modal.maxParallel ?? 18;
	log(
		`${ trials.length } trials, ${ maxParallel } at once, per model: ${ JSON.stringify(
			modal.maxParallelByModel ?? {}
		) }.`
	);
	try {
		const tasks = trials.map( ( trial ) => async () => {
			log( `${ trial.id }: starting` );
			const outcome = await runTrialSandbox( {
				client,
				config,
				app,
				image: imageOf.get( trial.studio.sha ),
				secret,
				volume,
				job,
				trial,
				codeArchive,
				logDir: path.join( dir, 'logs' ),
			} );
			done++;
			status( { state: 'running' } );
			log(
				`${ trial.id }: ${
					outcome.error ? `ERROR ${ outcome.error }` : `exit ${ outcome.exitCode }`
				} (${ done }/${ trials.length })`
			);
			return outcome;
		} );
		const outcomes = await pool(
			tasks,
			maxParallel,
			trials.map( ( trial ) => trial.model.key ),
			modal.maxParallelByModel ?? {}
		);
		writeJobSummary( dir, { models: config.models } );
		status( { state: 'done', finishedAt: new Date().toISOString(), outcomes } );
		return outcomes;
	} catch ( error ) {
		status( { state: 'failed', error: String( error?.message ?? error ) } );
		throw error;
	}
}

async function main() {
	const { values: opts } = parseArgs( { options: { job: { type: 'string' } } } );
	if ( ! opts.job ) throw new Error( '--job is required' );
	const { ModalClient } = await import( 'modal' );
	// The launch passed its own token in the env (MODAL_TOKEN_ID/SECRET).
	const client = new ModalClient();
	try {
		await orchestrate( { client, job: opts.job } );
	} finally {
		client.close();
	}
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) await main();

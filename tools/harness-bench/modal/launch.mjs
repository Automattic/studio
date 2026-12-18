// Starts a job on Modal and returns: builds the images it needs (one per
// Studio commit), then starts one small orchestrator sandbox that runs the
// trials (modal/orchestrate.mjs) and keeps the results on the jobs Volume.
// The launching computer (or CI runner) is free as soon as this returns; get
// the results with `studio-bench jobs fetch <job>`.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../lib/config.mjs';
import { serializeTrial } from '../lib/plan.mjs';
import { tokenEnv } from './auth.mjs';
import { DEPS_DIR, ensureImages } from './image.mjs';
import { JOB_CONFIG_UPLOAD } from './orchestrate.mjs';
import { packCode, REMOTE_ARCHIVE, REMOTE_BENCH, REMOTE_JOBS } from './sandbox.mjs';

const READY_MARKER = '/tmp/bench.ready';

// What the orchestrator gets: the plan, with every setting it needs, so a
// later change to bench.config.json does not change a running job.
function jobConfig( { job, config, trials, images, maxParallel, launchedBy } ) {
	return {
		job,
		createdAt: new Date().toISOString(),
		launchedBy,
		maxParallel,
		settings: config,
		images,
		trials: trials.map( serializeTrial ),
	};
}

function orchestratorCommand( job ) {
	const log = `${ REMOTE_JOBS }/${ job }/orchestrator.log`;
	return [
		'bash',
		'-c',
		[
			`for i in $(seq 600); do [ -f ${ READY_MARKER } ] && break; sleep 1; done`,
			`mkdir -p ${ REMOTE_BENCH } ${ REMOTE_JOBS }/${ job }`,
			`tar xzf ${ REMOTE_ARCHIVE } -C ${ REMOTE_BENCH }`,
			`ln -sfn ${ DEPS_DIR }/node_modules ${ REMOTE_BENCH }/node_modules`,
			`cd ${ REMOTE_BENCH } && node modal/orchestrate.mjs --job ${ job } 2>&1 | tee -a ${ log }`,
		].join( ' && ' ),
	];
}

export async function launchJob( {
	client,
	config,
	job,
	trials,
	maxParallel = config.modal.maxParallel ?? 18,
	launchedBy = {},
	jobsDir = JOBS_DIR,
	log = console.log,
} ) {
	const modal = config.modal;
	const images = await ensureImages(
		client,
		config,
		trials.map( ( trial ) => trial.studio.sha ),
		{ log }
	);
	const plan = jobConfig( { job, config, trials, images, maxParallel, launchedBy } );
	const localDir = path.join( jobsDir, job );
	mkdirSync( localDir, { recursive: true } );
	const configFile = path.join( localDir, 'config.json' );
	writeFileSync( configFile, JSON.stringify( plan, null, 2 ) );

	const app = await client.apps.fromName( modal.appName, { createIfMissing: true } );
	const volume = await client.volumes.fromName( modal.volumeName, { createIfMissing: true } );
	const tokenSecret = await client.secrets.fromObject( tokenEnv() );
	const sandbox = await client.sandboxes.create(
		app,
		await client.images.fromName( Object.values( images )[ 0 ] ),
		{
			cpu: modal.orchestrator?.cpu ?? 1,
			memoryMiB: modal.orchestrator?.memoryMiB ?? 2048,
			// Long enough for the job: every trial has its own time-out on top of the queue.
			timeoutMs: modal.orchestrator?.timeoutMs ?? 12 * 3_600_000,
			secrets: [ tokenSecret ],
			volumes: { [ REMOTE_JOBS ]: volume },
			command: orchestratorCommand( job ),
		}
	);
	await sandbox.filesystem.copyFromLocal( packCode(), REMOTE_ARCHIVE );
	await sandbox.filesystem.copyFromLocal( configFile, JOB_CONFIG_UPLOAD );
	const marker = await sandbox.exec( [ 'touch', READY_MARKER ] );
	if ( ( await marker.wait() ) !== 0 ) throw new Error( 'could not start the orchestrator' );
	log( `Job ${ job } is running on Modal (orchestrator ${ sandbox.sandboxId }).` );
	return { job, sandboxId: sandbox.sandboxId, images };
}

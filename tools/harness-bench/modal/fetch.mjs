// Downloads a job from the Modal jobs Volume into ~/.studio-bench/jobs/<job>/.
// Safe to run while the job is still going: it takes what is there so far.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../lib/config.mjs';
import { REMOTE_JOBS } from './sandbox.mjs';

const JOB_ID = /^[0-9A-Za-z_-]+$/;

async function readText( sandbox, command ) {
	const proc = await sandbox.exec( command );
	const [ out, code ] = await Promise.all( [ proc.stdout.readText(), proc.wait() ] );
	return code === 0 ? out : null;
}

async function volumeSandbox( client, config ) {
	const modal = config.modal;
	const app = await client.apps.fromName( modal.appName, { createIfMissing: true } );
	const volume = await client.volumes.fromName( modal.volumeName, { createIfMissing: true } );
	const image = client.images.fromRegistry( 'alpine:3.20' );
	return client.sandboxes.create( app, image, {
		cpu: 0.5,
		memoryMiB: 1024,
		timeoutMs: 3_600_000,
		volumes: { [ REMOTE_JOBS ]: volume },
	} );
}

async function listIn( sandbox ) {
	{
		const out = await readText( sandbox, [
			'sh',
			'-c',
			`for d in ${ REMOTE_JOBS }/*/; do j=$(basename "$d"); printf '%s\\t' "$j"; cat "$d/status.json" 2>/dev/null | tr -d '\\n'; echo; done`,
		] );
		return ( out ?? '' )
			.split( '\n' )
			.filter( Boolean )
			.map( ( line ) => {
				const [ job, json ] = line.split( '\t' );
				let status = null;
				try {
					status = JSON.parse( json );
				} catch {
					// Best effort: go on without it.
				}
				return { job, status };
			} )
			.sort( ( a, b ) => b.job.localeCompare( a.job ) );
	}
}

// The jobs on the Volume, newest first, with their status.
export async function listRemoteJobs( { client, config } ) {
	const sandbox = await volumeSandbox( client, config );
	try {
		return await listIn( sandbox );
	} finally {
		await sandbox.terminate().catch( () => {} );
	}
}

async function download( sandbox, job, { jobsDir, sites } ) {
	const exclude = sites ? [] : [ '--exclude=*/trials/*/sites' ];
	const proc = await sandbox.exec( [ 'tar', 'czf', '-', ...exclude, '-C', REMOTE_JOBS, job ], {
		mode: 'binary',
	} );
	const [ bytes, code ] = await Promise.all( [ proc.stdout.readBytes(), proc.wait() ] );
	if ( code !== 0 ) throw new Error( `tar of ${ job } exited ${ code }` );
	mkdirSync( jobsDir, { recursive: true } );
	const archive = path.join( jobsDir, `${ job }.tgz` );
	writeFileSync( archive, bytes );
	execFileSync( 'tar', [ 'xzf', archive, '-C', jobsDir ] );
	rmSync( archive, { force: true } );
}

const localStatus = ( jobsDir, job ) => {
	const file = path.join( jobsDir, job, 'status.json' );
	try {
		return existsSync( file ) ? JSON.parse( readFileSync( file, 'utf8' ) ) : null;
	} catch {
		return null;
	}
};

// Brings down every job on the Volume that this computer lacks or holds
// unfinished, in one sandbox, so nobody needs a job id. Returns the jobs on
// the Volume (newest first) and the ids it downloaded.
export async function syncJobs( { client, config, jobsDir = JOBS_DIR, log = console.log } ) {
	const sandbox = await volumeSandbox( client, config );
	try {
		const remote = await listIn( sandbox );
		const fetched = [];
		for ( const { job, status } of remote ) {
			if ( ! JOB_ID.test( job ) ) continue;
			const here = localStatus( jobsDir, job );
			if ( here && here.state !== 'running' && here.state === status?.state ) continue;
			log(
				`Fetching job ${ job } (${ status?.state ?? '?' }, ${ status?.done ?? '?' } of ${
					status?.total ?? '?'
				} trials)…`
			);
			await download( sandbox, job, { jobsDir, sites: false } );
			fetched.push( job );
		}
		return { remote, fetched };
	} finally {
		await sandbox.terminate().catch( () => {} );
	}
}

export async function fetchJob( {
	client,
	config,
	job,
	jobsDir = JOBS_DIR,
	sites = false,
	log = console.log,
} ) {
	if ( ! JOB_ID.test( job ) ) throw new Error( `not a job id: ${ job }` );
	const sandbox = await volumeSandbox( client, config );
	try {
		const status = await readText( sandbox, [ 'cat', `${ REMOTE_JOBS }/${ job }/status.json` ] );
		if ( status === null ) throw new Error( `job ${ job } is not on the Modal Volume` );
		await download( sandbox, job, { jobsDir, sites } );
		const parsed = JSON.parse( status );
		log(
			`Job ${ job }: ${ parsed.state }, ${ parsed.done } of ${ parsed.total } trials finished.`
		);
		return parsed;
	} finally {
		await sandbox.terminate().catch( () => {} );
	}
}

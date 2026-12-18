// Jobs on this computer: ~/.studio-bench/jobs/<job>/, as fetched from Modal.
//
//   config.json                  the plan the job ran
//   status.json                  running | done | failed, and how many finished
//   trials/<trial>/result.json   one trial's result (lib/schema.mjs)
//   result.json, summary.md      the job's totals and comparison tables
//   view/index.html              the side-by-side viewer (lib/view.mjs)
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from './config.mjs';
import { upgradeRecord } from './record.mjs';
import { buildMarkdown, jobResult } from './report.mjs';

const readJson = ( file, fallback = null ) => {
	try {
		return JSON.parse( readFileSync( file, 'utf8' ) );
	} catch {
		return fallback;
	}
};

function readTrials( jobDir, models = {} ) {
	const dir = path.join( jobDir, 'trials' );
	if ( ! existsSync( dir ) ) return [];
	return readdirSync( dir )
		.map( ( id ) => readJson( path.join( dir, id, 'result.json' ) ) )
		.filter( ( record ) => record && ( record.schema || record.runId ) )
		.map( ( record ) => upgradeRecord( record, models ) );
}

export function readJob( jobDir, models = {} ) {
	return {
		id: path.basename( jobDir ),
		dir: jobDir,
		config: readJson( path.join( jobDir, 'config.json' ) ),
		status: readJson( path.join( jobDir, 'status.json' ) ),
		trials: readTrials( jobDir, models ),
	};
}

export function listJobs( jobsDir = JOBS_DIR ) {
	if ( ! existsSync( jobsDir ) ) return [];
	return readdirSync( jobsDir, { withFileTypes: true } )
		.filter( ( entry ) => entry.isDirectory() )
		.map( ( entry ) => entry.name )
		.sort()
		.reverse();
}

// Every trial of every job here, for estimates.
export function jobHistory( models = {}, jobsDir = JOBS_DIR ) {
	return listJobs( jobsDir ).flatMap( ( job ) => readTrials( path.join( jobsDir, job ), models ) );
}

// The job's result.json, summary.md and results.jsonl (one trial per line).
export function writeJobSummary( jobDir, { models = {}, baseline } = {} ) {
	const records = readTrials( jobDir, models );
	const job = path.basename( jobDir );
	writeFileSync(
		path.join( jobDir, 'result.json' ),
		`${ JSON.stringify( jobResult( records, { job } ), null, 2 ) }\n`
	);
	writeFileSync(
		path.join( jobDir, 'summary.md' ),
		buildMarkdown( records, { title: `Job ${ job }`, baseline } )
	);
	writeFileSync(
		path.join( jobDir, 'results.jsonl' ),
		records.map( ( r ) => `${ JSON.stringify( r ) }\n` ).join( '' )
	);
	return records;
}

// Brings results of the first harness-bench (results/results.jsonl with one
// folder per batch and run) in as jobs: each run becomes a trial whose
// result.json is the upgraded record, and `legacy` links to the old folder.
export function importLegacy( resultsFile, { jobsDir = JOBS_DIR, models = {} } = {} ) {
	const resultsDir = path.dirname( resultsFile );
	const lines = readFileSync( resultsFile, 'utf8' ).split( '\n' ).filter( Boolean );
	const jobs = new Set();
	let count = 0;
	for ( const line of lines ) {
		const old = JSON.parse( line );
		if ( ! old.batch || ! old.runId ) continue;
		const record = upgradeRecord( old, models );
		const trialDir = path.join( jobsDir, old.batch, 'trials', old.runId );
		mkdirSync( trialDir, { recursive: true } );
		const legacy = path.join( resultsDir, old.batch, old.runId );
		if ( existsSync( legacy ) && ! existsSync( path.join( trialDir, 'legacy' ) ) ) {
			symlinkSync( legacy, path.join( trialDir, 'legacy' ) );
		}
		record.files = Object.fromEntries(
			Object.entries( record.files ).map( ( [ key, value ] ) => [
				key,
				value && ! path.isAbsolute( value ) ? `legacy/${ value }` : value,
			] )
		);
		writeFileSync( path.join( trialDir, 'result.json' ), JSON.stringify( record, null, 2 ) );
		jobs.add( old.batch );
		count++;
	}
	for ( const job of jobs ) {
		const dir = path.join( jobsDir, job );
		if ( ! existsSync( path.join( dir, 'status.json' ) ) ) {
			writeFileSync(
				path.join( dir, 'status.json' ),
				JSON.stringify( { job, state: 'done', imported: true } )
			);
		}
		writeJobSummary( dir, { models } );
	}
	return { trials: count, jobs: [ ...jobs ] };
}

// Running trials in Modal sandboxes: the bench's code goes into each sandbox
// as an archive, the trial as JSON, and the result onto the jobs Volume at
// /jobs/<job>/trials/<trial>/.
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../lib/config.mjs';
import { CA_FILE as GEMINI_CA_FILE } from './gemini-proxy.mjs';
import { DEPS_DIR, STUDIO_DIR } from './image.mjs';

export const REMOTE_BENCH = '/bench';
export const REMOTE_JOBS = '/jobs';
export const REMOTE_ARCHIVE = '/tmp/bench.tgz';
// What a sandbox needs of the bench; node_modules comes from the image.
const CODE = [ 'bench.config.json', 'package.json', 'cli.mjs', 'bin', 'lib', 'modal', 'tasks' ];

export function packCode( root = ROOT ) {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-code-' ) );
	const file = path.join( dir, 'bench.tgz' );
	execFileSync( 'tar', [
		'czf',
		file,
		'-C',
		root,
		...CODE.filter( ( p ) => existsSync( path.join( root, p ) ) ),
	] );
	return file;
}

const SETUP_COMMAND =
	`mkdir -p ${ REMOTE_BENCH } && tar xzf ${ REMOTE_ARCHIVE } -C ${ REMOTE_BENCH } && ` +
	`ln -sfn ${ DEPS_DIR }/node_modules ${ REMOTE_BENCH }/node_modules && ` +
	`node ${ REMOTE_BENCH }/modal/setup.mjs`;

// The command that runs one trial in its sandbox.
function trialCommand( trialFile, job ) {
	return [
		'node',
		`${ REMOTE_BENCH }/cli.mjs`,
		'trial',
		'--trial',
		trialFile,
		'--job',
		job,
		'--jobs-dir',
		REMOTE_JOBS,
		'--studio-path',
		STUDIO_DIR,
		'--host',
		'modal',
	];
}

async function pipeTo( stream, out ) {
	if ( ! stream ) return;
	for await ( const chunk of stream ) out.write( chunk );
}

// Runs a command in the sandbox, its output into `log`; returns the exit code.
async function execLogged( sandbox, command, log, params = {} ) {
	log.write( `$ ${ command.join( ' ' ) }\n` );
	const proc = await sandbox.exec( command, params );
	const [ , , code ] = await Promise.all( [
		pipeTo( proc.stdout, log ),
		pipeTo( proc.stderr, log ),
		proc.wait(),
	] );
	return code;
}

// Runs `tasks` (functions returning promises) with at most `limit` at once,
// and at most limits[ key ] of one key (the model, so one provider's rate
// limit is not overrun). A task whose key is full waits; later tasks of other
// keys go first.
export async function pool( tasks, limit, keys = [], limits = {} ) {
	const results = new Array( tasks.length );
	const started = new Array( tasks.length ).fill( false );
	const live = new Map();
	let waiting = [];
	const free = ( key ) => ( live.get( key ) ?? 0 ) < ( limits[ key ] ?? Infinity );
	const worker = async () => {
		for (;;) {
			const index = started.findIndex( ( s, i ) => ! s && free( keys[ i ] ) );
			if ( index === -1 ) {
				if ( started.every( Boolean ) ) return;
				await new Promise( ( resolve ) => waiting.push( resolve ) );
				continue;
			}
			started[ index ] = true;
			const key = keys[ index ];
			live.set( key, ( live.get( key ) ?? 0 ) + 1 );
			try {
				results[ index ] = await tasks[ index ]();
			} finally {
				live.set( key, live.get( key ) - 1 );
				const woken = waiting;
				waiting = [];
				for ( const resolve of woken ) resolve();
			}
		}
	};
	await Promise.all( Array.from( { length: Math.min( limit, tasks.length ) }, worker ) );
	return results;
}

// Runs one trial in a sandbox of its own. Returns { id, exitCode, error, sandboxId }.
export async function runTrialSandbox( {
	client,
	config,
	app,
	image,
	secret,
	volume,
	job,
	trial,
	codeArchive,
	logDir,
} ) {
	const modal = config.modal;
	mkdirSync( logDir, { recursive: true } );
	const logFile = path.join( logDir, `${ trial.id }.log` );
	const out = createWriteStream( logFile );
	const outcome = { id: trial.id, exitCode: null, error: null, sandboxId: null };
	let sandbox;
	try {
		sandbox = await client.sandboxes.create( app, image, {
			cpu: modal.cpu,
			memoryMiB: modal.memoryMiB,
			timeoutMs: modal.timeoutMs,
			secrets: [ secret ],
			volumes: { [ REMOTE_JOBS ]: volume },
			env: {
				BENCH_VERBOSE: '1',
				// The Gemini proxy serves this model too when it isn't in bench.config.json.
				...( trial.model.provider === 'google' ? { BENCH_GEMINI_MODEL: trial.model.id } : {} ),
				AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
				// Node trusts the CA modal/gemini-proxy.mjs makes (Go reads the system store).
				...( modal.geminiProxy ? { NODE_EXTRA_CA_CERTS: GEMINI_CA_FILE } : {} ),
			},
		} );
		outcome.sandboxId = sandbox.sandboxId;
		await sandbox.filesystem.copyFromLocal( codeArchive, REMOTE_ARCHIVE );
		const trialFile = path.join( logDir, `${ trial.id }.json` );
		writeFileSync( trialFile, JSON.stringify( trial ) );
		await sandbox.filesystem.copyFromLocal( trialFile, '/tmp/trial.json' );
		const setupCode = await execLogged( sandbox, [ 'bash', '-c', SETUP_COMMAND ], out );
		if ( setupCode !== 0 ) throw new Error( `setup exited ${ setupCode }` );
		outcome.exitCode = await execLogged( sandbox, trialCommand( '/tmp/trial.json', job ), out, {
			workdir: REMOTE_BENCH,
		} );
		if ( modal.geminiProxy ) {
			// One line per Gemini request (path, status, ms), kept with the trial.
			await execLogged(
				sandbox,
				[
					'bash',
					'-c',
					`cp /tmp/gemini-proxy.log ${ REMOTE_JOBS }/${ job }/trials/${ trial.id }/ 2> /dev/null || true`,
				],
				out
			);
		}
	} catch ( error ) {
		outcome.error = error instanceof Error ? error.message : String( error );
		out.write( `\nSANDBOX ERROR: ${ outcome.error }\n` );
	} finally {
		await new Promise( ( resolve ) => out.end( resolve ) );
		if ( sandbox ) await sandbox.terminate().catch( () => {} );
	}
	return outcome;
}

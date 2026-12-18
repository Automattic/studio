// Runs one planned trial in this machine (a Modal sandbox, or a computer for a
// test), through the eval runner of the trial's Studio version. A CLI agent
// runs through the same runner: its shim (bin/) stands in for Claude Code, so
// every agent gets the same fresh sites, instruction, time-out and outcome
// capture.
import { execFileSync, spawn } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureRun } from './capture.mjs';
import { AGENTS, agentBin, ROOT } from './config.mjs';
import { imageLogStats } from './image-gen.mjs';
import { imageStats } from './images.mjs';
import { measureRun } from './measure.mjs';
import { buildRecord } from './record.mjs';
import { keepSites, listSiteRoots } from './sites.mjs';
import { evalRunnerOf, studioCliOf } from './studio-builds.mjs';
import { pinnedStudioDir, studioOpenaiKey } from './studio-config.mjs';

const FETCH_IMAGE_LOG = pathToFileURL( path.join( ROOT, 'lib', 'fetch-image-log.mjs' ) ).href;
const KEEP_SITES = pathToFileURL( path.join( ROOT, 'lib', 'keep-sites-preload.mjs' ) ).href;

const shimFor = ( agent ) =>
	AGENTS[ agent ]?.shim ? path.join( ROOT, 'bin', AGENTS[ agent ].shim ) : null;

// A `studio` command on PATH that runs the trial's Studio build, for the
// agents' shell calls and for `studio mcp`. A folder of its own per trial.
function studioWrapper( studioCli ) {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-bin-' ) );
	const file = path.join( dir, 'studio' );
	writeFileSync(
		file,
		`#!/bin/sh\nexec ${ JSON.stringify( process.execPath ) } ${ JSON.stringify(
			studioCli
		) } "$@"\n`
	);
	chmodSync( file, 0o755 );
	return file;
}

function runEvalRunner( { evalRunner, prompt, env, timeoutMs, verbose } ) {
	return new Promise( ( resolve ) => {
		const vars = JSON.stringify( { vars: { timeoutMs } } );
		const child = spawn( process.execPath, [ evalRunner, prompt, '', vars ], {
			env,
			stdio: [ 'ignore', 'pipe', 'pipe' ],
		} );
		let stdout = '';
		let stderr = '';
		child.stdout.on( 'data', ( chunk ) => ( stdout += chunk ) );
		child.stderr.on( 'data', ( chunk ) => {
			stderr += chunk;
			if ( verbose ) process.stderr.write( chunk );
		} );
		child.on( 'close', ( code ) => {
			const file = stdout.match( /EVAL_RUNNER_RESULT_FILE=(\S+)/ )?.[ 1 ];
			if ( file && existsSync( file ) ) {
				resolve( { file, result: JSON.parse( readFileSync( file, 'utf8' ) ) } );
			} else {
				resolve( {
					file: null,
					result: {
						success: false,
						error: `eval runner exited ${ code }: ${ stderr.slice( -2000 ) }`,
					},
				} );
			}
		} );
	} );
}

function readLines( file ) {
	if ( ! existsSync( file ) ) return [];
	return readFileSync( file, 'utf8' )
		.split( '\n' )
		.filter( Boolean )
		.map( ( line ) => JSON.parse( line ) );
}

// The Studio MCP server's generate_images, as each CLI names it.
const isStudioImageCall = ( c ) =>
	c.name === 'mcp__studio__generate_images' ||
	( c.name === 'call_mcp_tool' &&
		c.input?.ServerName === 'studio' &&
		c.input?.ToolName === 'generate_images' );

// Image calls, images, image time and tokens. Studio: its generate_images
// calls and the requests lib/fetch-image-log.mjs saw. A CLI: the bench image
// tool's log, one line per call.
function imageGenStats( agent, lines, toolEvents = [], toolCalls = [] ) {
	const calls =
		agent === 'studio'
			? toolEvents.filter( ( e ) => e.toolName === 'generate_images' ).length
			: lines.filter( ( l ) => l.source !== 'fetch' ).length +
			  toolCalls.filter( isStudioImageCall ).length;
	return { calls, ...imageLogStats( lines ) };
}

// The CLI's version, as `<bin> --version` prints it.
function cliVersion( agent ) {
	const bin = agentBin( agent );
	if ( ! bin ) return null;
	try {
		return execFileSync( bin, [ '--version' ], { encoding: 'utf8', timeout: 30_000 } )
			.trim()
			.split( '\n' )[ 0 ];
	} catch {
		return null;
	}
}

// Runs one trial. `ctx`: { job, jobDir, studioPath, config, host, measure,
// capture, verbose, log }. Writes <jobDir>/trials/<id>/result.json and
// returns it.
export async function runTrial( trial, ctx ) {
	const { config, studioPath, log = console.log } = ctx;
	const evalRunner = evalRunnerOf( studioPath );
	const studioCli = studioCliOf( studioPath );
	const studioBin = studioWrapper( studioCli );
	const runDir = trialDir( ctx.jobDir, trial.id );
	mkdirSync( runDir, { recursive: true } );
	const sidecarFile = path.join( runDir, 'sidecar.jsonl' );
	const imageLog = path.join( runDir, 'images.jsonl' );
	const imageProvider = config.images?.provider ?? null;
	const imageModel = config.images?.model ?? null;
	const effort = trial.effort;
	const studioConfigDir = imageProvider ? pinnedStudioDir( imageProvider ) : null;
	const env = {
		...process.env,
		PATH: `${ path.dirname( studioBin ) }${ path.delimiter }${ process.env.PATH }`,
		STUDIO_EVAL_MODEL: trial.model.id,
		STUDIO_EVAL_THINKING: effort,
		STUDIO_EVAL_HARNESS: trial.agent === 'studio' ? 'studio' : 'claude-code',
		STUDIO_EVAL_SESSION_DIR: path.join( runDir, 'session' ),
		BENCH_STUDIO_BIN: studioBin,
		BENCH_SIDECAR: sidecarFile,
		BENCH_RAW: path.join( runDir, 'cli-stream.jsonl' ),
		BENCH_MCP: trial.mcp ? '1' : '0',
		BENCH_EFFORT: effort,
		BENCH_IMAGE_LOG: imageLog,
		BENCH_KEEP_SITES: path.join( runDir, 'sites' ),
	};
	if ( imageModel ) env.BENCH_IMAGE_MODEL = imageModel;
	// The CLIs' image tool takes Studio's OpenAI key when the shell has none.
	if ( ! env.OPENAI_API_KEY && ! env.BENCH_OPENAI_API_KEY ) {
		const key = studioOpenaiKey();
		if ( key ) env.BENCH_OPENAI_API_KEY = key;
	}
	if ( studioConfigDir ) env.DEV_CONFIG_DIR = studioConfigDir;
	// Newer runners remove their sites before they exit; this preload copies them first.
	const preloads = [ `--import=${ KEEP_SITES }` ];
	if ( trial.agent !== 'studio' ) env.STUDIO_EVAL_CLAUDE_BIN = shimFor( trial.agent );
	else preloads.push( `--import=${ FETCH_IMAGE_LOG }` );
	env.NODE_OPTIONS = [ process.env.NODE_OPTIONS ?? '', ...preloads ].join( ' ' ).trim();
	delete env.CLAUDECODE;

	const rootsBefore = new Set( listSiteRoots() );
	const startedAt = Date.now();
	const { file, result } = await runEvalRunner( {
		evalRunner,
		prompt: trial.task.text,
		env,
		timeoutMs: trial.task.timeoutMs ?? config.timeoutMs ?? 2_700_000,
		verbose: ctx.verbose,
	} );
	const wallMs = Date.now() - startedAt;
	if ( studioConfigDir ) rmSync( studioConfigDir, { recursive: true, force: true } );
	rmSync( path.dirname( studioBin ), { recursive: true, force: true } );
	if ( file ) copyFileSync( file, path.join( runDir, 'eval-result.json' ) );
	else writeFileSync( path.join( runDir, 'eval-result.json' ), JSON.stringify( result, null, 2 ) );

	const record = buildRecord( {
		trial,
		job: ctx.job,
		result,
		sidecar: readLines( sidecarFile ),
		wallMs,
		startedAt,
		host: ctx.host ?? { kind: 'local', os: process.platform, arch: process.arch },
	} );
	record.agent.version = cliVersion( trial.agent );
	// Keep the sites the run made (the runner leaves them in the temp dir), then measure them.
	const sitesDir = path.join( runDir, 'sites' );
	const newRoots = listSiteRoots().filter( ( root ) => ! rootsBefore.has( root ) );
	record.sitesKept = existsSync( path.join( sitesDir, 'eval-config.json' ) )
		? readdirSync( sitesDir ).filter( ( name ) => name !== 'eval-config.json' )
		: newRoots.flatMap( ( root ) => keepSites( root, sitesDir ) );
	record.images = imageStats( sitesDir, result.toolEvents );
	record.imageGen = imageGenStats(
		trial.agent,
		readLines( imageLog ),
		result.toolEvents,
		result.toolCalls
	);
	if ( ctx.measure !== false && record.success ) {
		try {
			record.site = await measureRun( runDir, { studioCli } );
		} catch ( error ) {
			record.site = { error: error instanceof Error ? error.message : String( error ) };
		}
	}
	if ( ctx.capture !== false && record.success ) {
		try {
			record.screenshots = await captureRun( runDir, { studioCli } );
		} catch ( error ) {
			record.screenshots = {
				pages: [],
				error: error instanceof Error ? error.message : String( error ),
			};
		}
	}
	writeFileSync( path.join( runDir, 'result.json' ), JSON.stringify( record, null, 2 ) );
	log( summaryLine( record ) );
	return record;
}

const trialDir = ( jobDir, id ) => path.join( jobDir, 'trials', id );

function summaryLine( record ) {
	const b = record.blocks;
	const s = record.site?.summary;
	return (
		`${ record.trialId } ${ record.success ? 'ok' : 'FAILED' } · ${ Math.round(
			( record.time.agentMs ?? 0 ) / 1000
		) }s · ` +
		`${ record.tokens.total.toLocaleString( 'en-US' ) } tokens` +
		( record.cost ? ` ($${ record.cost.usd.toFixed( 2 ) })` : '' ) +
		` · ${ record.tools.calls } tool calls · valid ${ b?.validPct ?? '-' }% · classic ${
			b?.classicPct ?? '-'
		}%` +
		( s ? ` · perf ${ s.performance } · load ${ s.loadMs } ms` : '' ) +
		( record.problems.length ? `\n    ${ record.problems.join( '\n    ' ) }` : '' )
	);
}

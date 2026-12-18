// Shared code for the CLI shims in bin/.
//
// Studio's eval runner (apps/cli/ai/eval-runner.ts) runs its `claude-code`
// harness by spawning `STUDIO_EVAL_CLAUDE_BIN` with Claude Code's arguments and
// reading Claude Code's stream-json from stdout. Each shim takes those same
// arguments, runs its own CLI, and writes Claude Code's stream-json back. So
// every CLI runs through the same runner: same fresh sites, same prompt, same
// time-out, same outcome capture.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The arguments Studio's claude-code harness passes:
// -p --output-format stream-json --verbose --permission-mode bypassPermissions
// [--model <id>] [--resume <session id>] <prompt>
export function parseClaudeArgs( argv ) {
	const out = { model: undefined, resume: undefined, prompt: argv[ argv.length - 1 ] };
	for ( let i = 0; i < argv.length - 1; i++ ) {
		if ( argv[ i ] === '--model' ) out.model = argv[ ++i ];
		else if ( argv[ i ] === '--resume' ) out.resume = argv[ ++i ];
	}
	return out;
}

function emit( event ) {
	process.stdout.write( `${ JSON.stringify( event ) }\n` );
}

// The reasoning effort run.mjs asks for (BENCH_EFFORT), or null for the CLI's
// own default.
export function effortLevel() {
	return process.env.BENCH_EFFORT || null;
}

export function mcpEnabled() {
	return process.env.BENCH_MCP === '1';
}

// The `studio` wrapper that run.mjs puts on PATH, so the MCP server and the
// agent's shell calls use the same Studio build as the Studio side.
export function studioBin() {
	return process.env.BENCH_STUDIO_BIN || 'studio';
}

// Seconds a CLI waits for the Studio MCP server to start: it loads the whole
// agent runtime, which takes longer than the CLIs' defaults allow on a slow box.
export const STUDIO_STARTUP_SEC = 120;

// The env the Studio MCP server needs, set in each CLI's MCP config so it does
// not depend on what env a CLI passes on (Codex passes only a short list):
// the eval runner's own config folder, sites root, process manager and port
// range (DEV_CONFIG_DIR, E2E, E2E_SITES_ROOT, STUDIO_PROCESS_MANAGER_HOME,
// STUDIO_BASE_PORT), so the sites the server makes and starts are the run's
// sites, run by the run's own process manager on the run's ports (without
// them a site took Studio's default port 8881 under another manager, and the
// runner could not start it again to read its outcome); and
// lib/fetch-image-log.mjs, so its
// generate_images draws with the bench's image model and is logged like
// Studio's. No keys: Studio reads its image provider's key from that config.
function studioServerEnv( env = process.env ) {
	const preload = path.join(
		path.dirname( fileURLToPath( import.meta.url ) ),
		'fetch-image-log.mjs'
	);
	const out = { NODE_OPTIONS: `--import=${ pathToFileURL( preload ).href }` };
	for ( const name of STUDIO_SERVER_ENV ) {
		if ( env[ name ] ) out[ name ] = env[ name ];
	}
	return out;
}

const STUDIO_SERVER_ENV = [
	'DEV_CONFIG_DIR',
	'E2E',
	'E2E_SITES_ROOT',
	'STUDIO_PROCESS_MANAGER_HOME',
	'STUDIO_BASE_PORT',
	'STUDIO_WP_CLI_PHAR',
	'BENCH_IMAGE_LOG',
	'BENCH_IMAGE_MODEL',
];

// Stops the sites the Studio MCP server started, once the CLI is done, so none
// holds a port when the runner starts them again to read the outcome. Only
// under the run's own config and process manager: never the user's sites.
export function stopStudioSites( env = process.env ) {
	if ( ! mcpEnabled() || ! env.DEV_CONFIG_DIR || ! env.STUDIO_PROCESS_MANAGER_HOME ) return false;
	const out = spawnSync( studioBin(), [ 'site', 'stop', '--all' ], {
		env,
		stdio: [ 'ignore', 'ignore', 'pipe' ],
		encoding: 'utf8',
		timeout: 120_000,
	} );
	if ( out.status !== 0 )
		process.stderr.write(
			`studio site stop --all: ${ out.stderr || out.error?.message || out.status }\n`
		);
	return true;
}

export function studioServer( env = process.env ) {
	return { command: studioBin(), args: [ 'mcp' ], env: studioServerEnv( env ) };
}

// MCP tool calls in a run's tool calls, by server. Claude Code and Codex name
// them mcp__<server>__<tool>; agy calls call_mcp_tool with ServerName.
export function mcpServerOf( call ) {
	const match = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec( call?.name ?? '' );
	if ( match ) return match[ 1 ];
	if ( call?.name === 'call_mcp_tool' ) return call.input?.ServerName ?? 'unknown';
	return null;
}

// The bench's image tool (bin/image-mcp.mjs), on for every CLI unless
// BENCH_IMAGES=0. It gets its key (BENCH_OPENAI_API_KEY, else OPENAI_API_KEY)
// and BENCH_IMAGE_LOG from the env the CLI passes on, so no key is written to a
// file or put on a command line.
export const IMAGE_SERVER = 'bench_images';
export const IMAGE_TOOL = `mcp__${ IMAGE_SERVER }__generate_images`;
// A batch of images can take minutes; the CLIs' own MCP time-outs are shorter.
export const IMAGE_TOOL_TIMEOUT_SEC = 900;

export function imagesEnabled() {
	return process.env.BENCH_IMAGES !== '0';
}

export function imageServer() {
	return {
		command: process.execPath,
		args: [
			path.join( path.dirname( fileURLToPath( import.meta.url ) ), '..', 'bin', 'image-mcp.mjs' ),
		],
	};
}

export function tempDir( prefix ) {
	return mkdtempSync( path.join( os.tmpdir(), prefix ) );
}

// One JSON line per CLI call, for numbers the stream-json shape can't carry
// (raw usage, model requests, wall time of the CLI process).
export function writeSidecar( record ) {
	const file = process.env.BENCH_SIDECAR;
	if ( ! file ) return;
	mkdirSync( path.dirname( file ), { recursive: true } );
	appendFileSync( file, `${ JSON.stringify( record ) }\n` );
}

function rawLog( line ) {
	const file = process.env.BENCH_RAW;
	if ( ! file ) return;
	mkdirSync( path.dirname( file ), { recursive: true } );
	appendFileSync( file, `${ line }\n` );
}

// Runs the CLI, feeds each JSON line of its stdout to `mapper.handle()`, and
// writes the Claude-style events it returns. Ends with `mapper.finish()`'s
// result event, and exits with the CLI's exit code.
export async function runMapped( { cli, command, args, cwd, env, mapper, model } ) {
	const startedAt = Date.now();
	const child = spawn( command, args, { cwd, env, stdio: [ 'ignore', 'pipe', 'pipe' ] } );
	// The runner kills the shim on time-out or stop; take the CLI with it.
	for ( const signal of [ 'SIGTERM', 'SIGINT' ] ) {
		process.once( signal, () => {
			child.kill( 'SIGKILL' );
			process.exit( 1 );
		} );
	}
	child.stderr.on( 'data', ( chunk ) => process.stderr.write( chunk ) );
	const lines = createInterface( { input: child.stdout } );
	const linesClosed = new Promise( ( resolve ) => lines.once( 'close', resolve ) );
	lines.on( 'line', ( line ) => {
		rawLog( line );
		let event;
		try {
			event = JSON.parse( line );
		} catch {
			return;
		}
		for ( const out of mapper.handle( event ) ) emit( out );
	} );
	const exitCode = await new Promise( ( resolve ) => {
		child.on( 'error', ( error ) => {
			process.stderr.write( `${ cli }: ${ error.message }\n` );
			resolve( 127 );
		} );
		child.on( 'close', ( code ) => resolve( code ?? 1 ) );
	} );
	await linesClosed;
	stopStudioSites();
	const result = mapper.finish( exitCode );
	emit( result );
	writeSidecar( {
		cli,
		modelRequested: model ?? null,
		modelReported: mapper.modelReported ?? null,
		sessionId: mapper.sessionId ?? null,
		mcp: mcpEnabled(),
		effort: effortLevel(),
		startedAt,
		endedAt: Date.now(),
		wallMs: Date.now() - startedAt,
		exitCode,
		modelRequests: mapper.modelRequests ?? null,
		rawUsage: mapper.rawUsage ?? null,
	} );
	return exitCode;
}

export function writeJson( file, value ) {
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, JSON.stringify( value, null, 2 ) );
}

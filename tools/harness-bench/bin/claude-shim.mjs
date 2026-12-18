#!/usr/bin/env node
// Runs Claude Code as Studio's eval runner asks, with two changes: the user's
// own MCP servers stay out (--strict-mcp-config), and with BENCH_MCP=1 the
// Studio MCP server is added. The bench's image tool (bin/image-mcp.mjs) is
// added unless BENCH_IMAGES=0. Output passes through as it is.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
	effortLevel,
	IMAGE_SERVER,
	IMAGE_TOOL,
	IMAGE_TOOL_TIMEOUT_SEC,
	imageServer,
	imagesEnabled,
	mcpEnabled,
	STUDIO_STARTUP_SEC,
	stopStudioSites,
	studioServer,
	tempDir,
	writeJson,
	writeSidecar,
} from '../lib/shim.mjs';

const argv = process.argv.slice( 2 );
const prompt = argv[ argv.length - 1 ];
// --mcp-config and --allowedTools take a list, so each is followed by a flag
// (--strict-mcp-config), never by the prompt, which they would take as theirs.
const configDir = tempDir( 'bench-claude-mcp-' );
const servers = {};
const mcpArgs = [];
if ( mcpEnabled() ) servers.studio = studioServer();
if ( imagesEnabled() ) {
	servers[ IMAGE_SERVER ] = imageServer();
	mcpArgs.push( '--allowedTools', IMAGE_TOOL );
}
if ( Object.keys( servers ).length ) {
	const file = path.join( configDir, 'mcp.json' );
	writeJson( file, { mcpServers: servers } );
	mcpArgs.push( '--mcp-config', file );
}
const args = [ ...argv.slice( 0, -1 ), ...mcpArgs, '--strict-mcp-config' ];
// The user's plugins stay out too: a plugin's skills and hooks (the Studio
// plugin above all) would change what a plain Claude Code does.
args.push( '--settings', JSON.stringify( { enabledPlugins: userPluginsOff() } ) );
if ( effortLevel() ) args.push( '--effort', effortLevel() );
args.push( prompt );

function userPluginsOff() {
	const dir = process.env.CLAUDE_CONFIG_DIR || path.join( os.homedir(), '.claude' );
	try {
		const settings = JSON.parse( readFileSync( path.join( dir, 'settings.json' ), 'utf8' ) );
		return Object.fromEntries(
			Object.keys( settings.enabledPlugins ?? {} ).map( ( id ) => [ id, false ] )
		);
	} catch {
		return {};
	}
}

const modelIndex = argv.indexOf( '--model' );
const model = modelIndex >= 0 ? argv[ modelIndex + 1 ] : null;
const startedAt = Date.now();
let sessionId = null;
let modelReported = null;
let modelRequests = null;
let rawUsage = null;

const child = spawn( process.env.BENCH_CLAUDE_BIN || 'claude', args, {
	cwd: process.cwd(),
	// Claude Code passes its env on to MCP servers; MCP_TOOL_TIMEOUT is in ms.
	// MCP_TIMEOUT is the server start-up wait, in ms.
	env: {
		...( imagesEnabled() || mcpEnabled()
			? { MCP_TOOL_TIMEOUT: String( IMAGE_TOOL_TIMEOUT_SEC * 1000 ) }
			: {} ),
		...( mcpEnabled() ? { MCP_TIMEOUT: String( STUDIO_STARTUP_SEC * 1000 ) } : {} ),
		...process.env,
	},
	stdio: [ 'ignore', 'pipe', 'inherit' ],
} );
for ( const signal of [ 'SIGTERM', 'SIGINT' ] ) {
	process.once( signal, () => {
		child.kill( 'SIGKILL' );
		process.exit( 1 );
	} );
}
const lines = createInterface( { input: child.stdout } );
const linesClosed = new Promise( ( resolve ) => lines.once( 'close', resolve ) );
lines.on( 'line', ( line ) => {
	process.stdout.write( `${ line }\n` );
	try {
		const event = JSON.parse( line );
		sessionId = event.session_id ?? sessionId;
		if ( event.type === 'assistant' ) modelReported = event.message?.model ?? modelReported;
		if ( event.type === 'result' ) {
			modelRequests = event.num_turns ?? null;
			rawUsage = event.usage ?? null;
		}
	} catch {
		// Best effort: go on without it.
	}
} );
const code = await new Promise( ( resolve ) => {
	child.on( 'error', () => resolve( 127 ) );
	child.on( 'close', ( exitCode ) => resolve( exitCode ?? 1 ) );
} );
await linesClosed;
stopStudioSites();
writeSidecar( {
	cli: 'claude',
	modelRequested: model,
	modelReported,
	sessionId,
	mcp: mcpEnabled(),
	effort: effortLevel(),
	startedAt,
	endedAt: Date.now(),
	wallMs: Date.now() - startedAt,
	exitCode: code,
	modelRequests,
	rawUsage,
} );
rmSync( configDir, { recursive: true, force: true } );
process.exit( code );

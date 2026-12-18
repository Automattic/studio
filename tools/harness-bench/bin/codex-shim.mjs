#!/usr/bin/env node
// Runs Codex CLI with the arguments of Claude Code, and prints Claude Code's
// stream-json. See lib/shim.mjs.
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodexMapper } from '../lib/codex-events.mjs';
import {
	effortLevel,
	IMAGE_SERVER,
	IMAGE_TOOL_TIMEOUT_SEC,
	imageServer,
	imagesEnabled,
	mcpEnabled,
	parseClaudeArgs,
	runMapped,
	STUDIO_STARTUP_SEC,
	studioBin,
	studioServer,
	tempDir,
} from '../lib/shim.mjs';

const { model, resume, prompt } = parseClaudeArgs( process.argv.slice( 2 ) );

// A clean CODEX_HOME that holds only the login, so the user's own
// config.toml (MCP servers, instructions, profiles) stays out of the run.
const userHome = process.env.CODEX_HOME || path.join( os.homedir(), '.codex' );
const codexHome = tempDir( 'bench-codex-home-' );
const auth = path.join( userHome, 'auth.json' );
if ( existsSync( auth ) ) copyFileSync( auth, path.join( codexHome, 'auth.json' ) );

const args = [
	'exec',
	'--json',
	'--skip-git-repo-check',
	'--dangerously-bypass-approvals-and-sandbox',
];
// The account's plugins and apps (connectors) stay out, as the user's own
// config.toml does. A login shell would source the user's profile and put
// their own `studio` ahead of the bench build on PATH.
args.push(
	'-c',
	'features.plugins=false',
	'-c',
	'features.remote_plugin=false',
	'-c',
	'features.apps=false',
	'-c',
	'allow_login_shell=false'
);
if ( model ) args.push( '--model', model );
if ( effortLevel() )
	args.push( '-c', `model_reasoning_effort=${ JSON.stringify( effortLevel() ) }` );
if ( mcpEnabled() ) {
	args.push( '-c', `mcp_servers.studio.command=${ JSON.stringify( studioBin() ) }` );
	args.push( '-c', 'mcp_servers.studio.args=["mcp"]' );
	const { env } = studioServer();
	const table = Object.entries( env )
		.map( ( [ k, v ] ) => `${ k }=${ JSON.stringify( v ) }` )
		.join( ',' );
	args.push( '-c', `mcp_servers.studio.env={${ table }}` );
	args.push( '-c', `mcp_servers.studio.startup_timeout_sec=${ STUDIO_STARTUP_SEC }` );
	args.push( '-c', `mcp_servers.studio.tool_timeout_sec=${ IMAGE_TOOL_TIMEOUT_SEC }` );
}
if ( imagesEnabled() ) {
	// Codex's own image tool and its bundled imagegen skill would draw with
	// another model; the bench's tool is the one image tool every CLI gets.
	args.push( '-c', 'features.image_generation=false', '-c', 'skills.bundled.enabled=false' );
	const server = imageServer();
	const key = `mcp_servers.${ IMAGE_SERVER }`;
	args.push( '-c', `${ key }.command=${ JSON.stringify( server.command ) }` );
	args.push( '-c', `${ key }.args=${ JSON.stringify( server.args ) }` );
	// Codex gives MCP servers a short list of env vars; these are passed by name.
	args.push(
		'-c',
		`${ key }.env_vars=["OPENAI_API_KEY","BENCH_OPENAI_API_KEY","BENCH_IMAGE_LOG","BENCH_IMAGE_MODEL"]`
	);
	args.push( '-c', `${ key }.tool_timeout_sec=${ IMAGE_TOOL_TIMEOUT_SEC }` );
}
if ( resume ) args.push( 'resume', resume );
args.push( prompt );

let code = 1;
try {
	code = await runMapped( {
		cli: 'codex',
		command: process.env.BENCH_CODEX_BIN || 'codex',
		args,
		cwd: process.cwd(),
		env: { ...process.env, CODEX_HOME: codexHome },
		mapper: new CodexMapper( model ),
		model,
	} );
} finally {
	rmSync( codexHome, { recursive: true, force: true } );
}
process.exit( code );

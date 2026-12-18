#!/usr/bin/env node
// Runs Antigravity CLI with the arguments of Claude Code, and prints Claude
// Code's stream-json. See lib/shim.mjs.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AgyMapper } from '../lib/agy-events.mjs';
import {
	effortLevel,
	IMAGE_SERVER,
	imageServer,
	imagesEnabled,
	mcpEnabled,
	parseClaudeArgs,
	runMapped,
	studioServer,
} from '../lib/shim.mjs';

const { model, resume, prompt } = parseClaudeArgs( process.argv.slice( 2 ) );

// The run's work folder is a fresh temp folder, so a workspace MCP config
// there reaches this run only.
// The image tool's key comes from the env agy passes on, never from this file.
const mcpConfig = path.join( process.cwd(), '.agents', 'mcp_config.json' );
const servers = {};
if ( mcpEnabled() ) servers.studio = studioServer();
if ( imagesEnabled() ) servers[ IMAGE_SERVER ] = imageServer();
if ( Object.keys( servers ).length ) {
	mkdirSync( path.dirname( mcpConfig ), { recursive: true } );
	writeFileSync( mcpConfig, JSON.stringify( { mcpServers: servers }, null, 2 ) );
} else {
	rmSync( mcpConfig, { force: true } );
}

const args = [ '-p', prompt, '--output-format', 'stream-json', '--dangerously-skip-permissions' ];
// agy lists each Gemini model once per effort (`gemini-4-neon-medium`), so the
// effort goes into the model id as well as into --effort.
const EFFORTS = /-(low|medium|high|xhigh|max)$/;
const effort = effortLevel();
const agyModel = model && effort && ! EFFORTS.test( model ) ? `${ model }-${ effort }` : model;
if ( agyModel ) args.push( '--model', agyModel );
if ( effort ) args.push( '--effort', effort );
if ( resume ) args.push( '--conversation', resume );

const code = await runMapped( {
	cli: 'agy',
	command: process.env.BENCH_AGY_BIN || 'agy',
	args,
	cwd: process.cwd(),
	env: process.env,
	mapper: new AgyMapper( model ),
	model: agyModel,
} );
process.exit( code );

#!/usr/bin/env node
// Prints a fixture file as a CLI's stream, and records its arguments.
import { readFileSync, writeFileSync } from 'node:fs';
if ( process.env.FAKE_ARGS_FILE )
	writeFileSync( process.env.FAKE_ARGS_FILE, JSON.stringify( process.argv.slice( 2 ) ) );
// Keeps a copy of the --mcp-config file, which the shim removes when the CLI ends.
const mcpConfig = process.argv.indexOf( '--mcp-config' );
if ( process.env.FAKE_MCP_COPY && mcpConfig > 0 ) {
	writeFileSync( process.env.FAKE_MCP_COPY, readFileSync( process.argv[ mcpConfig + 1 ] ) );
}
if ( process.argv[ 2 ] === 'models' ) {
	process.stdout.write( 'gemini-3.8-flash   Gemini 3.8 Flash\ngemini-4-neon   Gemini Neon 4\n' );
	process.exit( 0 );
}
process.stdout.write( readFileSync( process.env.FAKE_FIXTURE, 'utf8' ) );
process.exit( Number( process.env.FAKE_EXIT ?? 0 ) );

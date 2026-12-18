import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const FAKE = path.join( ROOT, 'test/fixtures/fake-cli.mjs' );
// The arguments Studio's claude-code eval harness passes.
const CLAUDE_ARGS = [
	'-p',
	'--output-format',
	'stream-json',
	'--verbose',
	'--permission-mode',
	'bypassPermissions',
	'--model',
	'm-1',
	'Build a cafe site',
];

function runShim( shim, fixture, extraEnv = {} ) {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-test-' ) );
	const env = {
		...process.env,
		FAKE_FIXTURE: path.join( ROOT, 'test/fixtures', fixture ),
		FAKE_ARGS_FILE: path.join( dir, 'args.json' ),
		BENCH_SIDECAR: path.join( dir, 'sidecar.jsonl' ),
		BENCH_CODEX_BIN: FAKE,
		BENCH_AGY_BIN: FAKE,
		BENCH_CLAUDE_BIN: FAKE,
		...extraEnv,
	};
	let stdout;
	let status = 0;
	try {
		stdout = execFileSync( path.join( ROOT, 'bin', shim ), CLAUDE_ARGS, {
			cwd: dir,
			env,
			encoding: 'utf8',
		} );
	} catch ( error ) {
		stdout = error.stdout;
		status = error.status;
	}
	return {
		status,
		events: stdout
			.split( '\n' )
			.filter( Boolean )
			.map( ( line ) => JSON.parse( line ) ),
		args: JSON.parse( readFileSync( env.FAKE_ARGS_FILE, 'utf8' ) ),
		sidecar: readFileSync( env.BENCH_SIDECAR, 'utf8' )
			.split( '\n' )
			.filter( Boolean )
			.map( ( line ) => JSON.parse( line ) ),
		dir,
	};
}

const toolUses = ( events ) =>
	events.flatMap( ( e ) =>
		e.type === 'assistant' ? e.message.content.filter( ( b ) => b.type === 'tool_use' ) : []
	);
const toolResults = ( events ) =>
	events.flatMap( ( e ) =>
		e.type === 'user' ? e.message.content.filter( ( b ) => b.type === 'tool_result' ) : []
	);

test( 'codex shim: runs codex exec and prints Claude stream-json', () => {
	const { events, args, sidecar, status } = runShim( 'codex-shim.mjs', 'codex.jsonl', {
		BENCH_IMAGES: '0',
	} );
	assert.equal( status, 0 );
	assert.deepEqual( args.slice( 0, 4 ), [
		'exec',
		'--json',
		'--skip-git-repo-check',
		'--dangerously-bypass-approvals-and-sandbox',
	] );
	assert.ok( args.includes( 'm-1' ) );
	assert.equal( args.at( -1 ), 'Build a cafe site' );
	assert.ok(
		! args.some( ( a ) => a.startsWith( 'mcp_servers.' ) ),
		'no MCP server without BENCH_MCP or images'
	);
	for ( const off of [
		'features.plugins=false',
		'features.remote_plugin=false',
		'features.apps=false',
		'allow_login_shell=false',
	] ) {
		assert.ok( args.includes( off ), off );
	}
	assert.ok(
		! args.some( ( a ) => a.startsWith( 'model_reasoning_effort' ) ),
		'no effort without BENCH_EFFORT'
	);

	assert.equal( events[ 0 ].session_id, 'th_123' );
	assert.deepEqual(
		toolUses( events ).map( ( t ) => t.name ),
		[ 'shell', 'shell', 'apply_patch' ]
	);
	assert.deepEqual(
		toolResults( events ).map( ( t ) => t.is_error ),
		[ false, true, false ]
	);
	const result = events.at( -1 );
	assert.equal( result.type, 'result' );
	assert.equal( result.subtype, 'success' );
	assert.deepEqual( result.usage, {
		input_tokens: 400,
		output_tokens: 200,
		cache_read_input_tokens: 600,
		cache_creation_input_tokens: 0,
	} );
	assert.equal( sidecar[ 0 ].cli, 'codex' );
	assert.equal( sidecar[ 0 ].modelRequests, null );
	assert.equal( sidecar[ 0 ].rawUsage.reasoningOutput, 50 );
} );

test( 'codex shim: adds the Studio MCP server with BENCH_MCP=1', () => {
	const { args } = runShim( 'codex-shim.mjs', 'codex.jsonl', {
		BENCH_MCP: '1',
		BENCH_STUDIO_BIN: '/x/studio',
	} );
	assert.ok( args.includes( 'mcp_servers.studio.command="/x/studio"' ) );
	assert.ok( args.includes( 'mcp_servers.studio.args=["mcp"]' ) );
	assert.ok( args.includes( 'mcp_servers.studio.startup_timeout_sec=120' ) );
} );

test( 'codex shim: gives the Studio MCP server the run config folder', () => {
	const { args } = runShim( 'codex-shim.mjs', 'codex.jsonl', {
		BENCH_MCP: '1',
		DEV_CONFIG_DIR: '/x/config',
	} );
	const env = args.find( ( a ) => a.startsWith( 'mcp_servers.studio.env=' ) );
	assert.ok( env, 'env table is set' );
	assert.match( env, /DEV_CONFIG_DIR="\/x\/config"/ );
	assert.match( env, /NODE_OPTIONS="--import=file:[^"]*fetch-image-log\.mjs"/ );
} );

test( 'codex shim: gives the Studio MCP server the run ports, sites root and process manager', () => {
	const { args } = runShim( 'codex-shim.mjs', 'codex.jsonl', {
		BENCH_MCP: '1',
		STUDIO_BASE_PORT: '20100',
		STUDIO_PROCESS_MANAGER_HOME: '/x/pm',
		E2E_SITES_ROOT: '/x/sites',
	} );
	const env = args.find( ( a ) => a.startsWith( 'mcp_servers.studio.env=' ) );
	assert.match( env, /STUDIO_BASE_PORT="20100"/ );
	assert.match( env, /STUDIO_PROCESS_MANAGER_HOME="\/x\/pm"/ );
	assert.match( env, /E2E_SITES_ROOT="\/x\/sites"/ );
} );

function studioCalls( extraEnv ) {
	const log = path.join( mkdtempSync( path.join( os.tmpdir(), 'bench-studio-' ) ), 'calls.jsonl' );
	writeFileSync( log, '' );
	const env = {
		BENCH_STUDIO_BIN: path.join( ROOT, 'test/fixtures/fake-studio.mjs' ),
		FAKE_STUDIO_LOG: log,
		...extraEnv,
	};
	return ( shim, fixture ) => {
		runShim( shim, fixture, env );
		return readFileSync( log, 'utf8' )
			.split( '\n' )
			.filter( Boolean )
			.map( ( l ) => JSON.parse( l ) );
	};
}

for ( const [ shim, fixture ] of [
	[ 'codex-shim.mjs', 'codex.jsonl' ],
	[ 'agy-shim.mjs', 'agy.jsonl' ],
	[ 'claude-shim.mjs', 'codex.jsonl' ],
] ) {
	test( `${ shim }: stops the run's Studio sites after the CLI exits, with BENCH_MCP=1`, () => {
		const calls = studioCalls( {
			BENCH_MCP: '1',
			DEV_CONFIG_DIR: '/x/config',
			STUDIO_PROCESS_MANAGER_HOME: '/x/pm',
		} )( shim, fixture );
		assert.deepEqual( calls, [
			{
				args: [ 'site', 'stop', '--all' ],
				DEV_CONFIG_DIR: '/x/config',
				STUDIO_PROCESS_MANAGER_HOME: '/x/pm',
			},
		] );
	} );
}

test( 'shims: never stop sites outside a run (no run config or process manager), or without MCP', () => {
	assert.deepEqual(
		studioCalls( { BENCH_MCP: '1', DEV_CONFIG_DIR: '', STUDIO_PROCESS_MANAGER_HOME: '' } )(
			'codex-shim.mjs',
			'codex.jsonl'
		),
		[]
	);
	assert.deepEqual(
		studioCalls( { BENCH_MCP: '1', DEV_CONFIG_DIR: '/x/config', STUDIO_PROCESS_MANAGER_HOME: '' } )(
			'codex-shim.mjs',
			'codex.jsonl'
		),
		[]
	);
	assert.deepEqual(
		studioCalls( {
			BENCH_MCP: '0',
			DEV_CONFIG_DIR: '/x/config',
			STUDIO_PROCESS_MANAGER_HOME: '/x/pm',
		} )( 'codex-shim.mjs', 'codex.jsonl' ),
		[]
	);
} );

test( 'codex shim: a failed exit is an error result with the same exit code', () => {
	const { events, status } = runShim( 'codex-shim.mjs', 'codex.jsonl', { FAKE_EXIT: '3' } );
	assert.equal( status, 3 );
	assert.equal( events.at( -1 ).is_error, true );
} );

test( 'agy shim: runs agy headless and prints Claude stream-json', () => {
	const { events, args, sidecar } = runShim( 'agy-shim.mjs', 'agy.jsonl' );
	assert.deepEqual( args.slice( 0, 2 ), [ '-p', 'Build a cafe site' ] );
	assert.ok( args.includes( 'stream-json' ) );
	assert.ok( args.includes( '--dangerously-skip-permissions' ) );
	assert.ok( args.includes( 'm-1' ) );
	assert.deepEqual(
		toolUses( events ).map( ( t ) => t.name ),
		[ 'run_command', 'write_to_file' ]
	);
	assert.deepEqual(
		toolResults( events ).map( ( t ) => t.is_error ),
		[ false, true ]
	);
	const text = events.flatMap( ( e ) =>
		e.type === 'assistant' ? e.message.content.filter( ( b ) => b.type === 'text' ) : []
	);
	assert.deepEqual(
		text.map( ( t ) => t.text ),
		[ 'Making the site.', 'All done.' ]
	);
	const result = events.at( -1 );
	assert.equal( result.subtype, 'success' );
	assert.equal( result.num_turns, 1 );
	assert.deepEqual( result.usage, {
		input_tokens: 5000,
		output_tokens: 400,
		cache_read_input_tokens: 2000,
		cache_creation_input_tokens: 0,
	} );
	assert.equal( sidecar[ 0 ].modelReported, 'gemini-4-neon-medium' );
	assert.equal( sidecar[ 0 ].modelRequests, 2, 'one per agent response' );
	assert.ok( ! args.includes( '--effort' ), 'no effort without BENCH_EFFORT' );
	assert.equal( sidecar[ 0 ].sessionId, 'conv_9' );
} );

test( 'agy shim: writes a workspace MCP config with BENCH_MCP=1', () => {
	const { dir } = runShim( 'agy-shim.mjs', 'agy.jsonl', {
		BENCH_MCP: '1',
		BENCH_STUDIO_BIN: '/x/studio',
		DEV_CONFIG_DIR: '/x/config',
		E2E: '1',
	} );
	const config = JSON.parse( readFileSync( path.join( dir, '.agents/mcp_config.json' ), 'utf8' ) );
	const studio = config.mcpServers.studio;
	assert.equal( studio.command, '/x/studio' );
	assert.deepEqual( studio.args, [ 'mcp' ] );
	// The server uses the run's own config folder, and Studio's image requests are logged.
	assert.equal( studio.env.DEV_CONFIG_DIR, '/x/config' );
	assert.equal( studio.env.E2E, '1' );
	assert.match( studio.env.NODE_OPTIONS, /fetch-image-log\.mjs$/ );
} );

test( 'claude shim: passes output through and keeps the user MCP servers out', () => {
	const { events, args, sidecar } = runShim( 'claude-shim.mjs', 'codex.jsonl', {
		BENCH_IMAGES: '0',
	} );
	assert.equal( events[ 0 ].type, 'thread.started', 'output is passed as it is' );
	assert.ok( args.includes( '--strict-mcp-config' ) );
	assert.ok( ! args.includes( '--mcp-config' ) );
	assert.equal( args.at( -1 ), 'Build a cafe site' );
	assert.equal( sidecar[ 0 ].cli, 'claude' );
	assert.equal( sidecar[ 0 ].modelRequested, 'm-1' );
} );

test( 'claude shim: adds the Studio MCP server with BENCH_MCP=1', () => {
	const { args } = runShim( 'claude-shim.mjs', 'codex.jsonl', { BENCH_MCP: '1' } );
	assert.ok( args.includes( '--mcp-config' ) );
	assert.equal( args.at( -1 ), 'Build a cafe site' );
} );

test( 'codex shim: passes BENCH_EFFORT as model_reasoning_effort', () => {
	const { args, sidecar } = runShim( 'codex-shim.mjs', 'codex.jsonl', { BENCH_EFFORT: 'medium' } );
	const i = args.indexOf( 'model_reasoning_effort="medium"' );
	assert.ok( i > 0 );
	assert.equal( args[ i - 1 ], '-c' );
	assert.equal( sidecar[ 0 ].effort, 'medium' );
} );

test( 'claude shim: passes BENCH_EFFORT as --effort', () => {
	const { args, sidecar } = runShim( 'claude-shim.mjs', 'codex.jsonl', { BENCH_EFFORT: 'medium' } );
	assert.equal( args[ args.indexOf( '--effort' ) + 1 ], 'medium' );
	assert.equal( args.at( -1 ), 'Build a cafe site' );
	assert.equal( sidecar[ 0 ].effort, 'medium' );
} );

test( 'claude shim: turns off the user plugins', () => {
	const home = mkdtempSync( path.join( os.tmpdir(), 'bench-claude-home-' ) );
	writeFileSync(
		path.join( home, 'settings.json' ),
		JSON.stringify( { enabledPlugins: { 'wp-studio@studio': true, 'x@y': false } } )
	);
	const { args } = runShim( 'claude-shim.mjs', 'codex.jsonl', { CLAUDE_CONFIG_DIR: home } );
	const settings = JSON.parse( args[ args.indexOf( '--settings' ) + 1 ] );
	assert.deepEqual( settings.enabledPlugins, { 'wp-studio@studio': false, 'x@y': false } );
} );

test( 'agy shim: puts BENCH_EFFORT in the model id and in --effort', () => {
	const { args } = runShim( 'agy-shim.mjs', 'agy.jsonl', { BENCH_EFFORT: 'medium' } );
	assert.equal( args[ args.indexOf( '--model' ) + 1 ], 'm-1-medium' );
	assert.equal( args[ args.indexOf( '--effort' ) + 1 ], 'medium' );
} );

const IMAGE_MCP = path.join( ROOT, 'bin', 'image-mcp.mjs' );

test( 'claude shim: adds the bench image tool and allows it', () => {
	const copy = path.join( mkdtempSync( path.join( os.tmpdir(), 'bench-test-' ) ), 'mcp.json' );
	const { args } = runShim( 'claude-shim.mjs', 'codex.jsonl', {
		BENCH_MCP: '1',
		FAKE_MCP_COPY: copy,
	} );
	assert.equal(
		args[ args.indexOf( '--allowedTools' ) + 1 ],
		'mcp__bench_images__generate_images'
	);
	const config = JSON.parse( readFileSync( copy, 'utf8' ) );
	assert.deepEqual( Object.keys( config.mcpServers ).sort(), [ 'bench_images', 'studio' ] );
	assert.deepEqual( config.mcpServers.bench_images.args, [ IMAGE_MCP ] );
	assert.ok( ! JSON.stringify( config ).includes( 'OPENAI' ), 'no key in the file' );
	assert.equal( args.at( -1 ), 'Build a cafe site' );
	// Both flags take a list: a flag, not the prompt, must come next.
	for ( const flag of [ '--allowedTools', '--mcp-config' ] ) {
		assert.match( args[ args.indexOf( flag ) + 2 ], /^--/, `${ flag } is followed by a flag` );
	}
} );

test( 'codex shim: adds the bench image tool and turns off its own image tools', () => {
	const { args } = runShim( 'codex-shim.mjs', 'codex.jsonl' );
	for ( const want of [
		'features.image_generation=false',
		'skills.bundled.enabled=false',
		`mcp_servers.bench_images.args=${ JSON.stringify( [ IMAGE_MCP ] ) }`,
		'mcp_servers.bench_images.env_vars=["OPENAI_API_KEY","BENCH_OPENAI_API_KEY","BENCH_IMAGE_LOG","BENCH_IMAGE_MODEL"]',
		'mcp_servers.bench_images.tool_timeout_sec=900',
	] ) {
		assert.equal( args[ args.indexOf( want ) - 1 ], '-c', want );
	}
	assert.equal( args.at( -1 ), 'Build a cafe site' );
} );

test( 'agy shim: lists the bench image tool in the workspace MCP config', () => {
	const { dir } = runShim( 'agy-shim.mjs', 'agy.jsonl' );
	const config = JSON.parse( readFileSync( path.join( dir, '.agents/mcp_config.json' ), 'utf8' ) );
	assert.deepEqual( Object.keys( config.mcpServers ), [ 'bench_images' ] );
	assert.deepEqual( config.mcpServers.bench_images.args, [ IMAGE_MCP ] );
} );

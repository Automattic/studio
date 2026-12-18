import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { generateImages, imageLogStats, requestBody } from '../lib/image-gen.mjs';

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const tmp = () => mkdtempSync( path.join( os.tmpdir(), 'bench-img-' ) );
const PIXEL = Buffer.from( 'RIFF0000WEBPVP8 ' ).toString( 'base64' );
const reply = ( status, body ) => ( { status, text: async () => JSON.stringify( body ) } );

test( 'image tool: asks for what Studio’s OpenAI provider asks for', () => {
	assert.deepEqual( requestBody( 'a cup', 'portrait' ), {
		model: 'gpt-image-2',
		prompt: 'a cup',
		quality: 'medium',
		size: '1024x1536',
		output_format: 'webp',
		output_compression: 82,
	} );
	assert.equal( requestBody( 'a cup' ).size, '1536x1024', 'landscape by default' );
	assert.equal( requestBody( 'a cup', 'square' ).size, '1024x1024' );
} );

test( 'image tool: writes the images, retries a 429, logs the call', async () => {
	const dir = tmp();
	const log = path.join( dir, 'images.jsonl' );
	const sleeps = [];
	let calls = 0;
	const fetchImpl = async ( url, init ) => {
		assert.equal( url, 'https://api.openai.com/v1/images/generations' );
		assert.equal( init.headers.authorization, 'Bearer k' );
		calls++;
		if ( calls === 1 ) return reply( 429, { error: { message: 'slow down' } } );
		return reply( 200, {
			data: [ { b64_json: PIXEL } ],
			usage: { input_tokens: 10, output_tokens: 100, total_tokens: 110 },
		} );
	};
	const { results } = await generateImages(
		[
			{ path: 'a/hero.webp', prompt: 'x' },
			{ path: path.join( dir, 'b.webp' ), prompt: 'y', aspectRatio: 'square' },
		],
		{ apiKey: 'k', cwd: dir, logFile: log, fetchImpl, sleep: async ( s ) => sleeps.push( s ) }
	);
	assert.ok( results.every( ( r ) => r.ok ) );
	assert.ok( existsSync( path.join( dir, 'a/hero.webp' ) ) );
	assert.deepEqual( sleeps, [ 2 ] );
	const [ line ] = readFileSync( log, 'utf8' )
		.trim()
		.split( '\n' )
		.map( ( l ) => JSON.parse( l ) );
	assert.equal( line.count, 2 );
	assert.equal( line.ok, 2 );
	assert.equal( line.attempts, 3 );
	assert.equal( line.usage.total_tokens, 220 );
	assert.deepEqual( imageLogStats( [ line ] ), {
		images: 2,
		failed: 0,
		ms: line.ms,
		tokens: 220,
		models: [ 'gpt-image-2' ],
	} );
} );

test( 'image tool: a 400 fails at once and is reported', async () => {
	const dir = tmp();
	const { results, log } = await generateImages( [ { path: 'x.webp', prompt: 'x' } ], {
		apiKey: 'k',
		cwd: dir,
		logFile: null,
		fetchImpl: async () => reply( 400, { error: { message: 'bad size' } } ),
		sleep: async () => assert.fail( 'no retry' ),
	} );
	assert.equal( results[ 0 ].ok, false );
	assert.match( results[ 0 ].error, /HTTP 400/ );
	assert.equal( log.ok, 0 );
	assert.equal( existsSync( path.join( dir, 'x.webp' ) ), false );
} );

test( 'image MCP server: lists generate_images and reports a missing key', async () => {
	const dir = tmp();
	const log = path.join( dir, 'images.jsonl' );
	const env = { PATH: process.env.PATH, BENCH_IMAGE_LOG: log };
	const transport = new StdioClientTransport( {
		command: process.execPath,
		args: [ path.join( ROOT, 'bin', 'image-mcp.mjs' ) ],
		env,
		cwd: dir,
	} );
	const client = new Client( { name: 'test', version: '1.0.0' } );
	await client.connect( transport );
	try {
		const { tools } = await client.listTools();
		assert.deepEqual(
			tools.map( ( t ) => t.name ),
			[ 'generate_images' ]
		);
		const result = await client.callTool( {
			name: 'generate_images',
			arguments: { images: [ { path: 'hero.webp', prompt: 'a cafe' } ] },
		} );
		assert.equal( result.isError, true );
		assert.match( result.content[ 0 ].text, /OPENAI_API_KEY is not set/ );
		assert.equal( JSON.parse( readFileSync( log, 'utf8' ) ).count, 1 );
	} finally {
		await client.close();
	}
} );

test( 'image log stats: parallel requests count their time once', () => {
	const at = ( s ) => new Date( Date.UTC( 2026, 0, 1, 0, 0, s ) ).toISOString();
	const stats = imageLogStats( [
		{ at: at( 0 ), ms: 10_000, count: 1, ok: 1, usage: { total_tokens: 5 }, model: 'gpt-image-2' },
		{ at: at( 5 ), ms: 10_000, count: 1, ok: 0 },
		{ at: at( 30 ), ms: 2_000, count: 1, ok: 1, usage: { total_tokens: 7 } },
	] );
	assert.deepEqual( stats, {
		images: 2,
		failed: 1,
		ms: 17_000,
		tokens: 12,
		models: [ 'gpt-image-2' ],
	} );
} );

test( 'studio config: a copy that picks the image provider, links the rest', async () => {
	const { pinnedStudioDir, studioOpenaiKey, withImageProvider } = await import(
		'../lib/studio-config.mjs'
	);
	const { lstatSync, writeFileSync, mkdirSync } = await import( 'node:fs' );
	const user = tmp();
	mkdirSync( path.join( user, 'server-files' ) );
	writeFileSync(
		path.join( user, 'config.json' ),
		JSON.stringify( {
			version: 2,
			providers: {
				selected: 'anthropic-api-key',
				configs: { openai: { method: 'api-key', apiKey: 'k1' } },
			},
		} )
	);
	const dir = pinnedStudioDir( 'openai', user );
	const config = JSON.parse( readFileSync( path.join( dir, 'config.json' ), 'utf8' ) );
	assert.equal( config.providers.selectedImage, 'openai' );
	assert.equal( config.providers.selected, 'anthropic-api-key' );
	assert.ok( lstatSync( path.join( dir, 'server-files' ) ).isSymbolicLink() );
	assert.equal( studioOpenaiKey( user ), 'k1' );
	assert.throws(
		() => withImageProvider( { providers: { configs: {} } }, 'openai' ),
		/no openai provider/
	);
} );

test( 'fetch image log: logs Studio’s image requests, not its other requests', async () => {
	const { createServer } = await import( 'node:http' );
	const { execFile } = await import( 'node:child_process' );
	const server = createServer( ( req, res ) => {
		res.setHeader( 'content-type', 'application/json' );
		res.end(
			req.url.startsWith( '/v1/images/generations' )
				? JSON.stringify( { data: [ { b64_json: PIXEL } ], usage: { total_tokens: 42 } } )
				: '{}'
		);
	} );
	await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	const base = `http://127.0.0.1:${ server.address().port }`;
	const log = path.join( tmp(), 'images.jsonl' );
	const script =
		`await fetch('${ base }/v1/chat', { method: 'POST', body: '{}' });` +
		`await fetch('${ base }/v1/images/generations', { method: 'POST', body: JSON.stringify({ model: 'gpt-image-2' }) });`;
	try {
		await new Promise( ( resolve, reject ) =>
			execFile(
				process.execPath,
				[
					`--import=${ path.join( ROOT, 'lib', 'fetch-image-log.mjs' ) }`,
					'--input-type=module',
					'-e',
					script,
				],
				{ env: { ...process.env, BENCH_IMAGE_LOG: log } },
				( error ) => ( error ? reject( error ) : resolve() )
			)
		);
	} finally {
		server.close();
	}
	const lines = readFileSync( log, 'utf8' )
		.trim()
		.split( '\n' )
		.map( ( l ) => JSON.parse( l ) );
	assert.equal( lines.length, 1 );
	assert.equal( lines[ 0 ].ok, 1 );
	assert.equal( lines[ 0 ].model, 'gpt-image-2' );
	assert.equal( lines[ 0 ].usage.total_tokens, 42 );
	assert.equal( imageLogStats( lines ).tokens, 42 );
} );

test( 'fetch image log: puts the bench image model in Studio’s OpenAI requests only', async () => {
	const { rewriteModel } = await import( '../lib/fetch-image-log.mjs' );
	const body = JSON.stringify( { model: 'gpt-image-2', prompt: 'x' } );
	const url = 'https://api.openai.com/v1/images/generations';
	assert.equal(
		JSON.parse( rewriteModel( url, { body }, 'gpt-image-2.6-flare' ).body ).model,
		'gpt-image-2.6-flare'
	);
	assert.equal(
		rewriteModel( 'https://proxy.example/v1/images/generations', { body }, 'm' ).body,
		body
	);
	assert.equal( rewriteModel( url, { body }, undefined ).body, body );
} );

test( 'image tool: asks for the bench image model when one is set', () => {
	const before = process.env.BENCH_IMAGE_MODEL;
	process.env.BENCH_IMAGE_MODEL = 'gpt-image-2.6-flare';
	try {
		assert.equal( requestBody( 'a cup' ).model, 'gpt-image-2.6-flare' );
	} finally {
		if ( before === undefined ) delete process.env.BENCH_IMAGE_MODEL;
		else process.env.BENCH_IMAGE_MODEL = before;
	}
} );

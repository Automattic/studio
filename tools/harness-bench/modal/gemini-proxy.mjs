#!/usr/bin/env node
// Sends a sandbox's Gemini API traffic through the Automattic AI proxy.
//
// The a8c key for Google is an AI proxy token for Vertex AI, not a Gemini API
// key. Studio's Gemini provider and agy both call the Gemini API at
// generativelanguage.googleapis.com, and neither takes a base URL we can set
// without changing the harness. So, in the sandbox only:
//
// - /etc/hosts sends generativelanguage.googleapis.com to 127.0.0.1;
// - this server answers there with a certificate from a CA made in the
//   sandbox, which the system store (Go: agy) and NODE_EXTRA_CA_CERTS (Node:
//   Studio) trust;
// - it forwards /v1beta/models/<model>:<method> to the proxy's Vertex path
//   <proxy>/<model>:<method> with the token as a Bearer header, and streams
//   the answer back unchanged;
// - it answers model list and model get itself, from bench.config.json.
//
// Studio and agy go through it the same way. One line per request
// goes to the log (method, path, status, ms); never a header or a body.
//
//   node modal/gemini-proxy.mjs install   # certs, hosts, CA; then starts the server, detached
//   node modal/gemini-proxy.mjs serve     # the server itself
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
export const HOST = 'generativelanguage.googleapis.com';
export const CA_DIR = '/etc/bench-ca';
export const CA_FILE = `${ CA_DIR }/ca.pem`;
const LOG = '/tmp/gemini-proxy.log';

// /v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse → { model, method, query }
export function parseGeminiPath( url ) {
	const match = /^\/v1(?:beta|alpha)?\/models\/([^/:?]+):([A-Za-z]+)(\?.*)?$/.exec( url );
	return match ? { model: match[ 1 ], method: match[ 2 ], query: match[ 3 ] ?? '' } : null;
}

const METHODS = [ 'generateContent', 'streamGenerateContent', 'countTokens' ];

// The path to call upstream, built only from the configured models, the known
// methods and `alt`, never from the request as such: null for anything else.
// The Google models the proxy serves: the configured ones, and the trial's own
// (BENCH_GEMINI_MODEL, set on the sandbox), which may come from the catalog.
function googleModels( config, env = process.env ) {
	const ids = Object.values( config.models )
		.filter( ( model ) => model.provider === 'google' )
		.map( ( model ) => model.id );
	if ( env.BENCH_GEMINI_MODEL && ! ids.includes( env.BENCH_GEMINI_MODEL ) )
		ids.push( env.BENCH_GEMINI_MODEL );
	return ids;
}

export function upstreamPath( url, config, env = process.env ) {
	const parsed = parseGeminiPath( url );
	if ( ! parsed ) return null;
	const model = googleModels( config, env ).find( ( id ) => id === parsed.model );
	const method = METHODS.find( ( m ) => m === parsed.method );
	if ( ! model || ! method ) return null;
	const alt = new URLSearchParams( parsed.query ).get( 'alt' ) === 'sse' ? '?alt=sse' : '';
	return `${ encodeURIComponent( model ) }:${ method }${ alt }`;
}

export function modelList( config, env = process.env ) {
	const models = googleModels( config, env ).map( ( id ) => ( {
		name: `models/${ id }`,
		displayName: id,
		inputTokenLimit: 1048576,
		outputTokenLimit: 65536,
		supportedGenerationMethods: METHODS,
	} ) );
	return { models };
}

function run( command, args ) {
	const result = spawnSync( command, args, { encoding: 'utf8' } );
	if ( result.status !== 0 )
		throw new Error( `${ command } ${ args[ 0 ] } failed: ${ result.stderr?.slice( -300 ) }` );
}

function install() {
	mkdirSync( CA_DIR, { recursive: true } );
	const key = ( name ) => `${ CA_DIR }/${ name }`;
	run( 'openssl', [
		'req',
		'-x509',
		'-newkey',
		'rsa:2048',
		'-nodes',
		'-days',
		'2',
		'-subj',
		'/CN=bench-ca',
		'-keyout',
		key( 'ca.key' ),
		'-out',
		CA_FILE,
		'-addext',
		'basicConstraints=critical,CA:TRUE',
		'-addext',
		'keyUsage=critical,keyCertSign,cRLSign',
	] );
	run( 'openssl', [
		'req',
		'-newkey',
		'rsa:2048',
		'-nodes',
		'-subj',
		`/CN=${ HOST }`,
		'-keyout',
		key( 'leaf.key' ),
		'-out',
		key( 'leaf.csr' ),
	] );
	writeFileSync( key( 'leaf.ext' ), `subjectAltName=DNS:${ HOST }\nextendedKeyUsage=serverAuth\n` );
	run( 'openssl', [
		'x509',
		'-req',
		'-in',
		key( 'leaf.csr' ),
		'-CA',
		CA_FILE,
		'-CAkey',
		key( 'ca.key' ),
		'-CAcreateserial',
		'-days',
		'2',
		'-extfile',
		key( 'leaf.ext' ),
		'-out',
		key( 'leaf.pem' ),
	] );
	// Go reads the system store; Node reads NODE_EXTRA_CA_CERTS (set on each sandbox).
	writeFileSync( '/usr/local/share/ca-certificates/bench-ca.crt', readFileSync( CA_FILE ) );
	run( 'update-ca-certificates', [] );
	const hosts = readFileSync( '/etc/hosts', 'utf8' );
	const mapped = hosts.split( '\n' ).some( ( line ) =>
		line
			.trim()
			.split( /\s+/ )
			.slice( 1 )
			.some( ( name ) => name === HOST )
	);
	if ( ! mapped ) appendFileSync( '/etc/hosts', `\n127.0.0.1 ${ HOST }\n::1 ${ HOST }\n` );
	const out = openSync( LOG, 'a' );
	const child = spawn( process.execPath, [ fileURLToPath( import.meta.url ), 'serve' ], {
		detached: true,
		stdio: [ 'ignore', out, out ],
		env: process.env,
	} );
	child.unref();
}

function serve() {
	const config = JSON.parse( readFileSync( path.join( ROOT, 'bench.config.json' ), 'utf8' ) );
	const target = config.modal.geminiProxy.replace( /\/+$/, '' );
	const token = process.env.GEMINI_API_KEY;
	const list = JSON.stringify( modelList( config ) );
	const server = https.createServer(
		{ key: readFileSync( `${ CA_DIR }/leaf.key` ), cert: readFileSync( `${ CA_DIR }/leaf.pem` ) },
		async ( req, res ) => {
			const started = Date.now();
			const done = ( status ) =>
				appendFileSync(
					LOG,
					`${ new Date().toISOString() } ${ req.method } ${
						req.url.split( '?' )[ 0 ]
					} ${ status } ${ Date.now() - started }ms\n`
				);
			const urlPath = req.url.split( '?' )[ 0 ];
			if ( req.method === 'GET' && /^\/v1(beta|alpha)?\/models\/?$/.test( urlPath ) ) {
				res.writeHead( 200, { 'content-type': 'application/json' } ).end( list );
				return done( 200 );
			}
			const getOne = /^\/v1(?:beta|alpha)?\/models\/([^/:]+)$/.exec( urlPath );
			if ( req.method === 'GET' && getOne ) {
				const one = modelList( config ).models.find(
					( m ) => m.name === `models/${ getOne[ 1 ] }`
				);
				res
					.writeHead( one ? 200 : 404, { 'content-type': 'application/json' } )
					.end( JSON.stringify( one ?? { error: { code: 404 } } ) );
				return done( one ? 200 : 404 );
			}
			const parsed = upstreamPath( req.url, config );
			if ( ! parsed ) {
				res.writeHead( 404, { 'content-type': 'application/json' } ).end(
					JSON.stringify( {
						error: { code: 404, message: `bench gemini proxy: no route for ${ urlPath }` },
					} )
				);
				return done( 404 );
			}
			const chunks = [];
			for await ( const chunk of req ) chunks.push( chunk );
			try {
				const upstream = await fetch( `${ target }/${ parsed }`, {
					method: req.method,
					headers: {
						authorization: `Bearer ${ token }`,
						'content-type': req.headers[ 'content-type' ] ?? 'application/json',
						'x-wpcom-ai-feature': 'studio-benchmark',
					},
					body: chunks.length ? Buffer.concat( chunks ) : undefined,
				} );
				const headers = {
					'content-type': upstream.headers.get( 'content-type' ) ?? 'application/json',
				};
				res.writeHead( upstream.status, headers );
				if ( upstream.body ) for await ( const chunk of upstream.body ) res.write( chunk );
				res.end();
				done( upstream.status );
			} catch ( error ) {
				res
					.writeHead( 502, { 'content-type': 'application/json' } )
					.end(
						JSON.stringify( { error: { code: 502, message: String( error?.message ?? error ) } } )
					);
				done( 502 );
			}
		}
	);
	// Both stacks: some clients look up IPv6 first.
	server.listen( { port: 443, host: '::', ipv6Only: false } );
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	if ( process.argv[ 2 ] === 'install' ) install();
	else if ( process.argv[ 2 ] === 'serve' ) serve();
}

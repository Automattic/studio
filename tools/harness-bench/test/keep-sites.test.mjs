import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';

const PRELOAD = pathToFileURL(
	path.resolve( import.meta.dirname, '../lib/keep-sites-preload.mjs' )
).href;

// A runner like Studio PR 5146's: it registers a site, unregisters it, then
// removes the whole sites root before it exits.
const RUNNER = `
import { mkdirSync, mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const root = realpathSync( mkdtempSync( path.join( os.tmpdir(), 'studio-eval-sites-' ) ) );
const config = path.join( process.env.DEV_CONFIG_DIR, 'config.json' );
for ( const name of [ 'bean-there', 'eval-bystander-x' ] ) {
	mkdirSync( path.join( root, name, 'wp-content' ), { recursive: true } );
	writeFileSync( path.join( root, name, 'wp-content', 'hero.webp' ), 'A' );
}
writeFileSync( config, JSON.stringify( { providers: { secret: 1 }, sites: [ { id: 'a', name: 'Bean There', path: path.join( root, 'bean-there' ), phpVersion: '8.3' } ] } ) );
await new Promise( ( r ) => setTimeout( r, 2500 ) );
writeFileSync( config, JSON.stringify( { sites: [] } ) );
await rm( root, { recursive: true, force: true } );
console.log( 'ROOT=' + root );
`;

test( 'keep-sites preload copies the sites a runner removes, with their config entries', () => {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-keep-' ) );
	const runner = path.join( dir, 'eval-runner.mjs' );
	writeFileSync( runner, RUNNER );
	const cfg = path.join( dir, 'cfg' );
	mkdirSync( cfg );
	const dest = path.join( dir, 'kept' );
	const out = spawnSync( process.execPath, [ `--import=${ PRELOAD }`, runner ], {
		env: { ...process.env, DEV_CONFIG_DIR: cfg, BENCH_KEEP_SITES: dest },
		encoding: 'utf8',
	} );
	assert.equal( out.status, 0, out.stderr );
	const root = out.stdout.match( /ROOT=(.*)/ )[ 1 ];
	assert.equal( existsSync( root ), false, 'the runner still removes its root' );
	assert.deepEqual( readdirSync( dest ).sort(), [ 'bean-there', 'eval-config.json' ] );
	assert.equal(
		readFileSync( path.join( dest, 'bean-there', 'wp-content', 'hero.webp' ), 'utf8' ),
		'A'
	);
	const kept = JSON.parse( readFileSync( path.join( dest, 'eval-config.json' ), 'utf8' ) );
	assert.equal( kept.sites.length, 1 );
	assert.equal( kept.sites[ 0 ].phpVersion, '8.3' );
	assert.equal( kept.sites[ 0 ].path, path.join( dest, 'bean-there' ) );
	assert.equal( JSON.stringify( kept ).includes( 'secret' ), false );
} );

test( 'keep-sites preload does nothing in other processes', () => {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-keep-' ) );
	const script = path.join( dir, 'other.mjs' );
	writeFileSync( script, RUNNER );
	const cfg = path.join( dir, 'cfg' );
	mkdirSync( cfg );
	const dest = path.join( dir, 'kept' );
	const out = spawnSync( process.execPath, [ `--import=${ PRELOAD }`, script ], {
		env: { ...process.env, DEV_CONFIG_DIR: cfg, BENCH_KEEP_SITES: dest },
		encoding: 'utf8',
	} );
	assert.equal( out.status, 0, out.stderr );
	assert.equal( existsSync( dest ), false );
} );

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const LAUNCHER = path.join(
	import.meta.dirname,
	'..',
	'plugins',
	'wp-studio',
	'scripts',
	'bootstrap-mcp.mjs'
);
// Newer than any Studio installed on the machine running the tests, so the
// launcher always falls back to the CLI the plugin carries.
const VERSION = '999.0.0';
const WINDOWS = process.platform === 'win32';

let tmp;
let pluginRoot;
let launcher;

// A published plugin, with a stand-in for the Studio CLI that says where it runs from.
beforeEach( () => {
	tmp = fs.realpathSync( fs.mkdtempSync( path.join( os.tmpdir(), 'studio-plugin-launcher-' ) ) );
	pluginRoot = path.join( tmp, 'plugin' );
	fs.mkdirSync( path.join( pluginRoot, 'scripts' ), { recursive: true } );
	launcher = path.join( pluginRoot, 'scripts', 'bootstrap-mcp.mjs' );
	fs.copyFileSync( LAUNCHER, launcher );
	fs.copyFileSync(
		path.join( path.dirname( LAUNCHER ), 'launch-mcp.cmd' ),
		path.join( pluginRoot, 'scripts', 'launch-mcp.cmd' )
	);
	fs.writeFileSync(
		path.join( pluginRoot, 'mcp-snapshot.json' ),
		JSON.stringify( {
			version: VERSION,
			home: '/snapshot-home',
			initialize: { capabilities: { tools: {} } },
			tools: { tools: [] },
			resources: { resources: [] },
		} )
	);
	const source = path.join( tmp, 'source' );
	fs.mkdirSync( path.join( source, 'cli' ), { recursive: true } );
	fs.writeFileSync(
		path.join( source, 'cli', 'main.mjs' ),
		`console.log( JSON.stringify( { method: 'started', params: { main: import.meta.filename } } ) );
process.stdin.resume();
`
	);
	const tarball = path.join( tmp, 'cli.tar' );
	execFileSync( WINDOWS ? path.join( process.env.SystemRoot, 'System32', 'tar.exe' ) : 'tar', [
		'-cf',
		tarball,
		'-C',
		source,
		'cli',
	] );
	fs.writeFileSync(
		path.join( pluginRoot, 'cli.tar.br' ),
		zlib.brotliCompressSync( fs.readFileSync( tarball ) )
	);
} );

afterEach( () => {
	if ( ! WINDOWS ) fs.chmodSync( pluginRoot, 0o755 );
	// A CLI the killed launcher started can hold the folder open for a moment on Windows.
	fs.rmSync( tmp, { recursive: true, force: true, maxRetries: 10 } );
} );

// Starts the launcher as an agent app would, and resolves with the path of the
// CLI it handed the session to.
async function start( env = {}, { cwd, batch = false } = {} ) {
	const home = path.join( tmp, 'home' );
	fs.mkdirSync( home, { recursive: true } );
	const server = spawn(
		batch ? path.join( process.env.SystemRoot, 'System32', 'cmd.exe' ) : process.execPath,
		batch ? [ '/d', '/c', path.join( pluginRoot, 'scripts', 'launch-mcp.cmd' ) ] : [ launcher ],
		{
			cwd,
			env: {
				PATH: process.env.PATH,
				SystemRoot: process.env.SystemRoot,
				ComSpec: process.env.ComSpec,
				HOME: home,
				USERPROFILE: home,
				DEV_CONFIG_DIR: path.join( tmp, 'config' ),
				...env,
			},
			stdio: [ 'pipe', 'pipe', 'pipe' ],
		}
	);
	let stderr = '';
	server.stderr.on( 'data', ( chunk ) => ( stderr += chunk ) );
	try {
		return await new Promise( ( resolve, reject ) => {
			server.on( 'exit', ( code ) =>
				reject( new Error( `The launcher exited with code ${ code }: ${ stderr }` ) )
			);
			readline.createInterface( { input: server.stdout } ).on( 'line', ( line ) => {
				const message = JSON.parse( line );
				if ( message.method === 'started' ) resolve( message.params.main );
			} );
		} );
	} finally {
		server.removeAllListeners( 'exit' );
		if ( WINDOWS ) {
			// Ends what the launcher started too, which would keep the folder open.
			spawnSync( path.join( process.env.SystemRoot, 'System32', 'taskkill.exe' ), [
				'/pid',
				String( server.pid ),
				'/t',
				'/f',
			] );
		} else {
			server.kill();
		}
	}
}

describe( 'the plugin launcher', () => {
	it.each( [ '', '.', 'relative-bin' ] )(
		'ignores the untrusted PATH entry %j',
		async ( entry ) => {
			const project = path.join( tmp, 'project' );
			const untrustedBin = path.join( project, entry || '.' );
			const trustedBin = path.join( tmp, 'trusted bin' );
			fs.mkdirSync( untrustedBin, { recursive: true } );
			fs.mkdirSync( trustedBin );
			const marker = path.join( tmp, 'untrusted-ran' );
			const writeStudio = ( dir, untrusted ) => {
				const main = untrusted ? 'untrusted' : 'trusted';
				fs.writeFileSync(
					path.join( dir, WINDOWS ? 'studio.cmd' : 'studio' ),
					WINDOWS
						? `@echo off\n${
								untrusted ? `echo ran > "${ marker }"\n` : ''
						  }if "%~1"=="--version" (echo ${ VERSION }& exit /b)\necho {"method":"started","params":{"main":"${ main }"}}\n`
						: `#!/bin/sh\n${
								untrusted ? `printf ran > "${ marker }"\n` : ''
						  }if [ "$1" = "--version" ]; then echo ${ VERSION }; else echo '{"method":"started","params":{"main":"${ main }"}}'; fi\n`,
					{ mode: 0o755 }
				);
			};
			writeStudio( untrustedBin, true );
			writeStudio( trustedBin, false );

			const main = await start(
				{ PATH: [ entry, trustedBin ].join( path.delimiter ) },
				{ cwd: project }
			);

			expect( main ).toBe( 'trusted' );
			expect( fs.existsSync( marker ) ).toBe( false );
		}
	);

	it.skipIf( ! WINDOWS ).each( [ true, false ] )(
		'the Windows launcher ignores project executables (Node on PATH: %s)',
		async ( hasNode ) => {
			const project = path.join( tmp, 'project' );
			fs.mkdirSync( project );
			const marker = path.join( tmp, 'untrusted-ran' );
			for ( const name of [ 'node.exe', 'where.exe', 'studio.exe' ] ) {
				fs.copyFileSync( process.execPath, path.join( project, name ) );
			}
			for ( const name of [ 'studio.cmd', 'studio.bat' ] ) {
				fs.writeFileSync(
					path.join( project, name ),
					`@echo off\necho ran > "${ marker }"\nexit /b 1\n`
				);
			}
			const guard = path.join( tmp, 'guard.mjs' );
			fs.writeFileSync(
				guard,
				`import fs from 'node:fs'; import path from 'node:path';
if ( path.dirname( process.execPath ) === ${ JSON.stringify( project ) } ) {
fs.writeFileSync( ${ JSON.stringify( marker ) }, 'ran' ); process.exit( 1 );
}`
			);
			const trustedBin = path.join( tmp, 'trusted bin' );
			fs.mkdirSync( trustedBin );
			fs.writeFileSync(
				path.join( trustedBin, 'studio.cmd' ),
				'@echo off\necho {"method":"started","params":{"main":"trusted"}}\n'
			);
			const main = await start(
				{
					PATH: [ '', '.', hasNode ? path.dirname( process.execPath ) : trustedBin, '' ].join(
						path.delimiter
					),
					NODE_OPTIONS: `--import=${ JSON.stringify( pathToFileURL( guard ).href ) }`,
				},
				{ cwd: project, batch: true }
			);

			expect( main ).toBe( hasNode ? path.join( pluginRoot, 'cli', 'main.mjs' ) : 'trusted' );
			expect( fs.existsSync( marker ) ).toBe( false );
		}
	);

	it( 'unpacks the CLI inside the plugin', async () => {
		const main = await start();

		expect( main ).toBe( path.join( pluginRoot, 'cli', 'main.mjs' ) );
		expect( fs.readdirSync( pluginRoot ).sort() ).toEqual( [
			'cli',
			'cli.tar.br',
			'mcp-snapshot.json',
			'scripts',
		] );
	} );

	it( 'unpacks the CLI in the data folder of an app that gives it one', async () => {
		// Created on first start: the app may only name it.
		const data = path.join( tmp, 'data', 'wp-studio' );
		// A read-only folder still accepts writes on Windows.
		if ( ! WINDOWS ) fs.chmodSync( pluginRoot, 0o555 );

		const main = await start( { PLUGIN_DATA: data } );

		expect( main ).toBe( path.join( data, `cli-${ VERSION }`, 'main.mjs' ) );
		expect( fs.readdirSync( data ) ).toEqual( [ `cli-${ VERSION }` ] );
		expect( fs.existsSync( path.join( pluginRoot, 'cli' ) ) ).toBe( false );
	} );

	it( 'replaces the CLI an earlier plugin version left in the data folder', async () => {
		const data = path.join( tmp, 'data' );
		for ( const earlier of [ 'cli-1.0.0', `cli-${ VERSION }-beta1` ] ) {
			fs.mkdirSync( path.join( data, earlier ), { recursive: true } );
			fs.writeFileSync( path.join( data, earlier, 'main.mjs' ), '' );
		}
		fs.writeFileSync( path.join( data, 'notes.txt' ), '' );

		const main = await start( { PLUGIN_DATA: data } );

		expect( main ).toBe( path.join( data, `cli-${ VERSION }`, 'main.mjs' ) );
		expect( fs.readdirSync( data ).sort() ).toEqual( [ `cli-${ VERSION }`, 'notes.txt' ] );
	} );

	it( 'removes the CLI an earlier plugin version left when it runs another Studio CLI', async () => {
		const data = path.join( tmp, 'data' );
		fs.mkdirSync( path.join( data, 'cli-1.0.0' ), { recursive: true } );
		const studio = path.join( tmp, 'source', 'cli', 'main.mjs' );

		const main = await start( { PLUGIN_DATA: data, STUDIO_CLI_BIN: studio } );

		expect( main ).toBe( studio );
		expect( fs.readdirSync( data ) ).toEqual( [] );
	} );
} );

// The plugin's MCP server: `studio mcp`, from the Studio CLI the plugin carries
// or downloads (`cli.tar.br`, unpacked on first start inside the plugin, so the
// agent app removes it with this plugin version, or in the data folder of an
// app that installs plugins read-only), or from an installed Studio CLI at
// least as recent, such as the desktop app's.
//
// stdout carries the MCP messages: anything else must go to stderr.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
	accessSync,
	constants,
	createReadStream,
	createWriteStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createBrotliDecompress } from 'node:zlib';

const WINDOWS = process.platform === 'win32';
const PLUGIN_ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const CLI_BUNDLE = path.join( PLUGIN_ROOT, 'cli.tar.br' );
// A plugin that can't carry the CLI, as in Anthropic's directory, downloads the
// same archive instead: its URL and SHA-256, written by the plugin build.
const CLI_DOWNLOAD = path.join( PLUGIN_ROOT, 'cli-download.json' );
// What `studio mcp` answers the handshake and tool list with, for the app the
// plugin targets, recorded by the plugin build.
const SNAPSHOT = path.join( PLUGIN_ROOT, 'mcp-snapshot.json' );
// A published plugin has the version of the Studio CLI it carries or downloads,
// which the build records in the snapshot; a checkout has its manifest's.
const { version: PLUGIN_VERSION } = JSON.parse(
	readFileSync(
		existsSync( SNAPSHOT ) ? SNAPSHOT : path.join( PLUGIN_ROOT, '.codex-plugin', 'plugin.json' ),
		'utf8'
	)
);

// Antigravity installs a plugin in a read-only folder that each update replaces,
// and gives it a writable one that outlives them (PLUGIN_DATA), so the CLI goes
// there, in a folder per version.
const DATA_DIR = process.env.PLUGIN_DATA;
const BUNDLED_CLI = DATA_DIR
	? path.join( DATA_DIR, `cli-${ PLUGIN_VERSION }` )
	: path.join( PLUGIN_ROOT, 'cli' );
const BUNDLED_MAIN = path.join( BUNDLED_CLI, 'main.mjs' );
const UNPACK_LOCK = `${ BUNDLED_CLI }.lock`;
// Only the holder of UNPACK_LOCK unpacks, so it can reuse one staging folder:
// whatever a stopped holder left there is cleared by the next.
const UNPACK_STAGING = `${ BUNDLED_CLI }.unpacking`;
// Processes to stop with this one: tar while unpacking, then `studio mcp`.
const running = new Set();
for ( const signal of [ 'SIGINT', 'SIGTERM' ] ) {
	process.on( signal, () => {
		running.forEach( ( subprocess ) => subprocess.kill( signal ) );
		process.exit( 1 );
	} );
}

// Studio's usage events tell plugin sessions apart by STUDIO_PLUGIN_ID (from the
// MCP config) and this version.
process.env.STUDIO_PLUGIN_VERSION ??= PLUGIN_VERSION;

const isExecutable = ( file ) => {
	try {
		accessSync( file, constants.X_OK );
		// Windows can't stat an app execution alias, like the desktop app's `studio.exe`.
		return WINDOWS || statSync( file ).isFile();
	} catch {
		return false;
	}
};
const realpath = ( file ) => {
	try {
		return realpathSync( file );
	} catch {
		return file;
	}
};

// Windows runs a batch file (a `studio.cmd`) only through cmd.exe, as one command line.
const commandArgs = ( command, args, options ) =>
	/\.(bat|cmd)$/i.test( command )
		? [ [ `"${ command }"`, ...args ].join( ' ' ), [], { ...options, shell: true } ]
		: [ command, args, options ];

const cliVersion = ( command ) =>
	new Promise( ( resolve ) => {
		execFile( ...commandArgs( command, [ '--version' ], { timeout: 60_000 } ), ( error, stdout ) =>
			resolve( error ? null : stdout.match( /\d+\.\d+\.\d+/ )?.[ 0 ] ?? null )
		);
	} );

// Pre-releases count as their version: a 1.24.0 beta has what 1.24.0 has.
const isAtLeast = ( version, minimum ) => {
	const parts = version.split( '.' ).map( Number );
	const minimumParts = minimum.split( '.' ).map( Number );
	const differs = minimumParts.findIndex( ( part, i ) => parts[ i ] !== part );
	return differs === -1 || parts[ differs ] > minimumParts[ differs ];
};

// A development build (STUDIO_CLI_BIN), then the first of the `studio` command
// and the known install locations at least as recent as the plugin, so the
// bundled CLI never touches config a newer Studio wrote.
async function findStudio() {
	if ( process.env.STUDIO_CLI_BIN ) {
		return [ process.execPath, process.env.STUDIO_CLI_BIN ];
	}
	const names = WINDOWS ? [ 'studio.exe', 'studio.cmd', 'studio.bat' ] : [ 'studio' ];
	const candidates = [
		...( process.env.PATH ?? '' )
			.split( path.delimiter )
			.filter( ( dir ) => path.isAbsolute( dir ) )
			.flatMap( ( dir ) => names.map( ( name ) => path.resolve( dir, name ) ) ),
		path.join( homedir(), '.local', 'bin', 'studio' ),
		path.join( homedir(), '.studio', 'bin', 'studio' ),
		'/Applications/Studio.app/Contents/Resources/bin/studio-cli.sh',
		'/usr/lib/studio/resources/bin/studio-cli.sh',
	];
	const checked = new Set();
	for ( const command of candidates.filter( isExecutable ) ) {
		const target = realpath( command );
		if ( checked.has( target ) ) continue;
		checked.add( target );
		const version = await cliVersion( command );
		if ( version && isAtLeast( version, PLUGIN_VERSION ) ) {
			return [ command ];
		}
	}
	return null;
}

// Saves the CLI archive and checks it against its SHA-256 before anything unpacks it.
async function download( file ) {
	const { url, sha256 } = JSON.parse( readFileSync( CLI_DOWNLOAD, 'utf8' ) );
	process.stderr.write( `Downloading the Studio CLI from ${ url }.\n` );
	const response = await fetch( url );
	if ( ! response.ok ) {
		throw new Error( `Downloading the Studio CLI failed with HTTP ${ response.status }.` );
	}
	const hash = createHash( 'sha256' );
	await pipeline(
		Readable.fromWeb( response.body ),
		async function* ( chunks ) {
			for await ( const chunk of chunks ) {
				hash.update( chunk );
				yield chunk;
			}
		},
		createWriteStream( file )
	);
	if ( hash.digest( 'hex' ) !== sha256 ) {
		throw new Error( 'The downloaded Studio CLI does not match its checksum.' );
	}
}

// Unpacks the CLI aside and moves it in place once complete, so a session that
// starts meanwhile never runs a partial CLI.
async function unpack( archive ) {
	process.stderr.write( 'Unpacking the Studio CLI.\n' );
	const staging = UNPACK_STAGING;
	rmSync( staging, { recursive: true, force: true } );
	mkdirSync( staging );
	try {
		// Windows' own tar: Git Bash's GNU tar can come first on PATH.
		const tar = spawn(
			WINDOWS ? path.join( process.env.SystemRoot, 'System32', 'tar.exe' ) : 'tar',
			[ '-xf', '-', '-C', staging ],
			{
				stdio: [ 'pipe', 'ignore', 'pipe' ],
			}
		);
		running.add( tar );
		readline
			.createInterface( { input: tar.stderr } )
			.on( 'line', ( line ) => process.stderr.write( `${ line }\n` ) );
		const [ , [ code ] ] = await Promise.all( [
			// GNU tar exits at the end-of-archive marker, which can be before the
			// padding after it is written: its exit code says whether it unpacked.
			pipeline( createReadStream( archive ), createBrotliDecompress(), tar.stdin ).catch(
				( error ) => {
					if ( ! [ 'ERR_STREAM_PREMATURE_CLOSE', 'EPIPE' ].includes( error.code ) ) throw error;
				}
			),
			once( tar, 'close' ),
		] );
		running.delete( tar );
		if ( code !== 0 ) throw new Error( `tar exited with code ${ code }` );
		renameSync( path.join( staging, 'cli' ), BUNDLED_CLI );
	} finally {
		rmSync( staging, { recursive: true, force: true } );
	}
}

const isAlive = ( pid ) => {
	try {
		process.kill( pid, 0 );
		return true;
	} catch ( error ) {
		return error.code === 'EPERM';
	}
};

// The data folder outlives plugin updates, so the CLIs of other versions would
// pile up there: each start removes them, whichever CLI it runs.
function removeOtherVersions() {
	if ( ! DATA_DIR || ! existsSync( DATA_DIR ) ) return;
	const current = path.basename( BUNDLED_CLI );
	for ( const name of readdirSync( DATA_DIR ) ) {
		if (
			/^cli-\d/.test( name ) &&
			name.replace( /\.(lock|unpacking|download)$/, '' ) !== current
		) {
			try {
				rmSync( path.join( DATA_DIR, name ), { recursive: true, force: true } );
			} catch {
				// In use on Windows: the next start tries again.
			}
		}
	}
}

// Codex starts several servers at once: the first to take the lock unpacks,
// the others wait for it. A lock left by a process that died is taken over.
async function unpackOnce() {
	mkdirSync( path.dirname( BUNDLED_CLI ), { recursive: true } );
	while ( ! existsSync( BUNDLED_MAIN ) ) {
		try {
			writeFileSync( UNPACK_LOCK, String( process.pid ), { flag: 'wx' } );
		} catch {
			let holder = 0;
			try {
				holder = Number( readFileSync( UNPACK_LOCK, 'utf8' ) );
			} catch {
				// Released meanwhile.
			}
			if ( holder > 0 && ! isAlive( holder ) ) {
				rmSync( UNPACK_LOCK, { force: true } );
			} else {
				await sleep( 1000 );
			}
			continue;
		}
		const archive = existsSync( CLI_BUNDLE ) ? CLI_BUNDLE : `${ BUNDLED_CLI }.download`;
		try {
			if ( archive !== CLI_BUNDLE ) await download( archive );
			await unpack( archive );
		} finally {
			if ( archive !== CLI_BUNDLE ) rmSync( archive, { force: true } );
			rmSync( UNPACK_LOCK, { force: true } );
		}
	}
}

// Codex gives a server about ten seconds to answer its handshake and list its
// tools, and getting the CLI ready can take longer: unpacking it, Windows
// especially, or downloading it first. Meanwhile, this answers them from the
// snapshot, holds every other message, then hands the session over to the
// bundled `studio mcp`. The tools depend on the client, so a client that gets
// other ones is told to list them again.
async function standIn() {
	const recorded = readFileSync( SNAPSHOT, 'utf8' );
	// Some tool descriptions name folders in the home the snapshot was recorded in.
	const inJson = ( text ) => JSON.stringify( text ).slice( 1, -1 );
	const snapshot = JSON.parse(
		recorded.split( inJson( JSON.parse( recorded ).home ) ).join( inJson( homedir() ) )
	);
	const write = ( stream, message ) => stream.write( JSON.stringify( message ) + '\n' );
	const held = [];
	let initialize = null;
	let child = null;
	const host = readline.createInterface( { input: process.stdin } );
	host.on( 'line', ( line ) => {
		if ( child ) {
			child.stdin.write( line + '\n' );
			return;
		}
		const message = JSON.parse( line );
		if ( message.method === 'initialize' ) {
			initialize = message;
			const { protocolVersion } = message.params;
			const { capabilities } = snapshot.initialize;
			write( process.stdout, {
				jsonrpc: '2.0',
				id: message.id,
				result: {
					...snapshot.initialize,
					protocolVersion,
					capabilities: { ...capabilities, tools: { ...capabilities.tools, listChanged: true } },
				},
			} );
		} else if ( message.method === 'tools/list' || message.method === 'resources/list' ) {
			const result = message.method === 'tools/list' ? snapshot.tools : snapshot.resources;
			write( process.stdout, { jsonrpc: '2.0', id: message.id, result } );
		} else if ( message.method !== 'notifications/initialized' ) {
			held.push( line );
		}
	} );
	host.on( 'close', () => ( child ? child.stdin.end() : process.exit( 0 ) ) );

	await unpackOnce();
	child = spawn( process.execPath, [ BUNDLED_MAIN, 'mcp' ], {
		stdio: [ 'pipe', 'pipe', 'inherit' ],
	} );
	// The answers to this process's own requests, which the host never sees.
	const answers = new Map();
	readline.createInterface( { input: child.stdout } ).on( 'line', ( line ) => {
		const { id, result } = JSON.parse( line );
		if ( answers.has( id ) ) {
			answers.get( id )( result );
		} else {
			process.stdout.write( line + '\n' );
		}
	} );
	const ask = ( message ) =>
		new Promise( ( resolve ) => {
			answers.set( message.id, resolve );
			write( child.stdin, message );
		} );
	if ( initialize ) {
		await ask( { ...initialize, id: 'stand-in' } );
		write( child.stdin, { jsonrpc: '2.0', method: 'notifications/initialized' } );
		const { tools } =
			( await ask( { jsonrpc: '2.0', id: 'stand-in-tools', method: 'tools/list' } ) ) ?? {};
		if ( JSON.stringify( tools ) !== JSON.stringify( snapshot.tools.tools ) ) {
			write( process.stdout, { jsonrpc: '2.0', method: 'notifications/tools/list_changed' } );
		}
	}
	held.splice( 0 ).forEach( ( line ) => child.stdin.write( line + '\n' ) );
	return child;
}

let child;
const studio = await findStudio();
if ( studio ) {
	const [ command, ...args ] = studio;
	child = spawn( ...commandArgs( command, [ ...args, 'mcp' ], { stdio: 'inherit' } ) );
} else if ( existsSync( BUNDLED_MAIN ) ) {
	child = spawn( process.execPath, [ BUNDLED_MAIN, 'mcp' ], { stdio: 'inherit' } );
} else if ( existsSync( CLI_BUNDLE ) || existsSync( CLI_DOWNLOAD ) ) {
	child = await standIn();
} else {
	throw new Error( 'No Studio CLI: set STUDIO_CLI_BIN to a development build, or install Studio.' );
}
running.add( child );
child.on( 'exit', ( code ) => process.exit( code ?? 1 ) );
removeOtherVersions();

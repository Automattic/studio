/**
 * WP-CLI commands on a WordPress loaded once. A WP-CLI process loads WP-CLI
 * and all of WordPress before it runs its command, which takes a second or
 * two; a worker loads them once, then forks a child of the loaded process for
 * each command (pcntl_fork()), which runs it as `wp` would in a few
 * milliseconds. The child opens its own database connection and empties the
 * object cache, so it reads the database as it is now, and its stdin is empty,
 * as a WP-CLI process's is when its input is /dev/null.
 *
 * A command WP-CLI runs before WordPress loads (`@when before_wp_load`, as `wp
 * core download` and `wp db` are), but for `wp eval` and `wp eval-file`, which
 * load it themselves, one with global options of its own, and a group of
 * commands, which prints its usage, are left to a WP-CLI process.
 *
 * The worker compares the files WordPress loaded, their folders, the active
 * theme's files and the options WordPress loads as it boots with the boot's,
 * before each command and after it; when any changed, as a theme edit or a
 * change of the active plugins does, it exits and a new one loads the site as
 * it is now: a command reads the site as a new process would. Without pcntl,
 * as on Windows, every command returns undefined and the caller runs WP-CLI
 * itself.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import {
	DETACH_FOR_GROUP_KILL,
	getPhpChildEnv,
	killPhpProcessTree,
} from './native-php/php-process';
import { prepareWpCliCommand } from './run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export interface WarmWpCliOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

// The worker, run by `wp eval-file` once WordPress has loaded. Each command is
// a line of JSON on fd 3, its arguments and environment, { args, env }. When it
// is done, the worker writes "\n<marker> <status>\n" to stdout and
// "\n<marker>\n" to stderr; the status is the command's exit code, then
// "stale" where it changed the site, or "cold" for a command a WP-CLI process
// runs, or "stale" for a site that changed before the command.
const WORKER = `<?php
$studio_marker = getenv( 'STUDIO_WARM_MARKER' );
$studio_reply  = function ( $status ) use ( $studio_marker ) {
	fwrite( STDOUT, "\\n$studio_marker $status\\n" );
	fwrite( STDERR, "\\n$studio_marker\\n" );
};
$studio_requests = function_exists( 'pcntl_fork' ) ? fopen( 'php://fd/3', 'r' ) : false;
if ( ! $studio_requests ) {
	$studio_reply( 'unsupported' );
	exit( 0 );
}
$studio_stamp = function () {
	global $wpdb;
	clearstatcache();
	$parts = array();
	$dirs  = array();
	foreach ( get_included_files() as $file ) {
		if ( ! str_starts_with( $file, 'phar://' ) ) {
			$parts[ $file ]           = @filemtime( $file ) . ':' . @filesize( $file );
			$dirs[ dirname( $file ) ] = true;
		}
	}
	foreach ( array_keys( $dirs ) as $dir ) {
		$parts[ $dir ] = @filemtime( $dir );
	}
	foreach ( array_unique( array( get_stylesheet_directory(), get_template_directory() ) ) as $theme ) {
		if ( is_dir( $theme ) ) {
			// Its code and templates, not the packages or history a build keeps there.
			$files = new RecursiveCallbackFilterIterator(
				new RecursiveDirectoryIterator( $theme, FilesystemIterator::SKIP_DOTS ),
				fn( $file ) => ! in_array( $file->getFilename(), array( 'node_modules', '.git' ), true )
			);
			foreach ( new RecursiveIteratorIterator( $files ) as $file ) {
				$parts[ $file->getPathname() ] = $file->getMTime() . ':' . $file->getSize();
			}
		}
	}
	// The options WordPress loads as it boots (wp_load_alloptions()), but for
	// transients, caches each request rebuilds as it needs them, and the cron
	// schedule, which a save of a post often changes and which WordPress reads
	// as it runs cron.
	$options = $wpdb->get_results(
		"SELECT option_name, option_value FROM $wpdb->options WHERE autoload IN ( '" .
		implode( "', '", esc_sql( wp_autoload_values_to_autoload() ) ) . "' )",
		ARRAY_N
	);
	foreach ( $options as list( $name, $value ) ) {
		if ( 'cron' !== $name && ! str_starts_with( $name, '_transient_' ) && ! str_starts_with( $name, '_site_transient_' ) ) {
			$parts[ "option $name" ] = $value;
		}
	}
	return md5( serialize( $parts ) );
};
$studio_runner = WP_CLI::get_runner();
// The commands WP-CLI runs before WordPress loads, but for eval and
// eval-file, which load it themselves (Runner::load_wordpress()), once.
$studio_early  = ( function () {
	$early = array_merge( array(), ...array_values( array_diff_key( $this->early_invoke, array( 'after_wp_load' => 0 ) ) ) );
	return array_filter( $early, fn( $path ) => ! in_array( $path, array( array( 'eval' ), array( 'eval-file' ) ), true ) );
} )->call( $studio_runner );
$studio_booted = $studio_stamp();
while ( false !== ( $studio_line = fgets( $studio_requests ) ) ) {
	if ( $studio_stamp() !== $studio_booted ) {
		$studio_reply( 'stale' );
		exit( 0 );
	}
	$studio_request = json_decode( $studio_line, true );
	list( $studio_args, $studio_assoc, $studio_runtime ) = WP_CLI::get_configurator()->parse_args( $studio_request['args'] );
	$studio_command = $studio_runner->find_command_to_run( $studio_args );
	$studio_cold    = $studio_runtime || ( is_array( $studio_command ) && $studio_command[0]->can_have_subcommands() );
	foreach ( is_array( $studio_command ) ? $studio_early : array() as $studio_path ) {
		$studio_cold = $studio_cold || array_slice( $studio_command[2], 0, count( $studio_path ) ) === $studio_path;
	}
	if ( $studio_cold ) {
		$studio_reply( 'cold' );
		continue;
	}
	$studio_pid = pcntl_fork();
	if ( 0 === $studio_pid ) {
		fclose( $studio_requests );
		foreach ( array_keys( getenv() ) as $studio_name ) {
			putenv( $studio_name );
		}
		foreach ( $studio_request['env'] as $studio_name => $studio_value ) {
			putenv( "$studio_name=$studio_value" );
		}
		( function () {
			$this->dbh   = null;
			$this->ready = false;
		} )->call( $GLOBALS['wpdb'] );
		unset( $GLOBALS['@pdo'] );
		$GLOBALS['wpdb']->db_connect();
		wp_cache_flush();
		( function () use ( $studio_args, $studio_assoc ) {
			$this->arguments  = $studio_args;
			$this->assoc_args = $studio_assoc;
		} )->call( $studio_runner );
		WP_CLI::run_command( $studio_args, $studio_assoc );
		exit( 0 );
	}
	pcntl_waitpid( $studio_pid, $studio_status );
	$studio_exit = pcntl_wifexited( $studio_status ) ? pcntl_wexitstatus( $studio_status ) : 255;
	if ( $studio_stamp() !== $studio_booted ) {
		$studio_reply( "$studio_exit stale" );
		exit( 0 );
	}
	$studio_reply( $studio_exit );
}
`;

// The worker's file, named for its content, which every Studio process shares.
let workerFile: string | undefined;
function workerPath(): string {
	if ( ! workerFile ) {
		const hash = createHash( 'sha256' ).update( WORKER ).digest( 'hex' ).slice( 0, 12 );
		workerFile = path.join( os.tmpdir(), `studio-warm-wp-cli-${ hash }.php` );
		if ( ! existsSync( workerFile ) ) {
			const temp = `${ workerFile }.${ process.pid }.tmp`;
			writeFileSync( temp, WORKER );
			renameSync( temp, workerFile );
		}
	}
	return workerFile;
}

// A worker left idle this long exits, so a session holds no PHP it does not use.
const IDLE_MS = 60_000;
// The workers each site keeps, for commands that run side by side.
const WORKERS_PER_SITE = 3;

type Reply = { output: WarmWpCliOutput; stale: boolean } | 'cold' | 'stale' | 'unsupported';

class Worker {
	private readonly marker = `studio-warm-${ randomUUID() }`;
	private readonly child: ChildProcess;
	private stdout = '';
	private stderr = '';
	private current?: { resolve: ( reply: Reply ) => void; reject: ( error: Error ) => void };
	private idle?: NodeJS.Timeout;
	exited = false;

	constructor( command: { command: string; args: string[]; cwd: string } ) {
		this.child = spawn( command.command, command.args, {
			cwd: command.cwd,
			env: getPhpChildEnv( { STUDIO_WARM_MARKER: this.marker } ),
			stdio: [ 'ignore', 'pipe', 'pipe', 'pipe' ],
			detached: DETACH_FOR_GROUP_KILL,
		} );
		this.child.stdout!.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			this.stdout += chunk;
			this.settle();
		} );
		this.child.stderr!.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			this.stderr += chunk;
			this.settle();
		} );
		this.requests.on( 'error', () => undefined );
		const gone = ( error?: Error ) => {
			this.exited = true;
			clearTimeout( this.idle );
			this.current?.reject( error ?? new Error( 'The WordPress worker exited' ) );
			this.current = undefined;
		};
		this.child.once( 'exit', () => gone() );
		this.child.once( 'error', gone );
		this.waitIdle();
	}

	private get requests() {
		return this.child.stdio[ 3 ] as Writable;
	}

	// An idle worker does not keep the CLI running: it exits with it, as its
	// requests pipe closes.
	private hold( held: boolean ) {
		for ( const stream of [ this.child.stdout, this.child.stderr, this.requests ] ) {
			const socket = stream as ( Readable | Writable ) & { ref?(): void; unref?(): void };
			if ( held ) {
				socket.ref?.();
			} else {
				socket.unref?.();
			}
		}
		if ( held ) {
			this.child.ref();
		} else {
			this.child.unref();
		}
	}

	private waitIdle() {
		clearTimeout( this.idle );
		this.hold( false );
		this.idle = setTimeout( () => this.stop(), IDLE_MS ).unref();
	}

	run( args: string[], env: NodeJS.ProcessEnv ): Promise< Reply > {
		clearTimeout( this.idle );
		this.hold( true );
		return new Promise( ( resolve, reject ) => {
			this.current = { resolve, reject };
			this.requests.write( JSON.stringify( { args, env } ) + '\n' );
		} );
	}

	private settle() {
		if ( ! this.current ) {
			return;
		}
		const end = new RegExp( `\\n${ this.marker } ([^\\n]+)\\n` ).exec( this.stdout );
		const errEnd = this.stderr.indexOf( `\n${ this.marker }\n` );
		if ( ! end || errEnd < 0 ) {
			return;
		}
		const stdout = this.stdout.slice( 0, end.index );
		const stderr = this.stderr.slice( 0, errEnd );
		this.stdout = this.stdout.slice( end.index + end[ 0 ].length );
		this.stderr = this.stderr.slice( errEnd + this.marker.length + 2 );
		const { resolve } = this.current;
		this.current = undefined;
		this.waitIdle();
		const [ status, after ] = end[ 1 ].split( ' ' );
		if ( status === 'stale' || status === 'unsupported' || status === 'cold' ) {
			resolve( status );
			return;
		}
		resolve( { output: { exitCode: Number( status ), stdout, stderr }, stale: after === 'stale' } );
	}

	stop() {
		clearTimeout( this.idle );
		if ( ! this.exited ) {
			// The group, so a command the worker forked dies with it.
			killPhpProcessTree( this.child, 'SIGKILL' );
		}
	}
}

interface Pool {
	sitePath: string;
	workers: Set< Worker >;
	idle: Worker[];
	running: number;
	waiting: Array< () => void >;
}

const pools = new Map< string, Pool >();
let unsupported = process.platform === 'win32';
// When a site's worker last exited without answering, as one does whose
// WordPress fails to load: its commands run in WP-CLI processes for a while.
const failedAt = new Map< string, number >();
const RETRY_MS = 30_000;

process.once( 'exit', () => stopWarmWpCli() );

/**
 * Stops the workers of the site at `sitePath`, or of every site.
 */
export function stopWarmWpCli( sitePath?: string ): void {
	for ( const [ key, pool ] of pools ) {
		if ( sitePath === undefined || path.resolve( pool.sitePath ) === path.resolve( sitePath ) ) {
			pool.workers.forEach( ( worker ) => worker.stop() );
			pool.workers.clear();
			pool.idle = [];
			pools.delete( key );
		}
	}
}

// WP-CLI's global options that apply as WordPress loads, which a worker loads it with.
const BOOT_OPTIONS = [
	'url',
	'user',
	'skip-plugins',
	'skip-themes',
	'skip-packages',
	'exec',
	'require',
	'context',
];

function isBootOption( arg: string ): boolean {
	return BOOT_OPTIONS.some( ( name ) => arg === `--${ name }` || arg.startsWith( `--${ name }=` ) );
}

/**
 * Runs WP-CLI arguments `argv`, as `wp` takes them, on a WordPress loaded once
 * for the site and the global options among them that apply as WordPress loads,
 * with the output a WP-CLI process with empty stdin gives; undefined for a
 * command a WP-CLI process runs, or where this PHP cannot fork, and the caller
 * runs it itself.
 */
export async function runWarmWpCli(
	site: ConfigSite,
	argv: string[],
	{ signal }: { signal?: AbortSignal } = {}
): Promise< WarmWpCliOutput | undefined > {
	const bootArgs = argv.filter( isBootOption );
	const args = argv.filter( ( arg ) => ! isBootOption( arg ) );
	const key = JSON.stringify( [ path.resolve( site.path ), bootArgs ] );
	if ( unsupported || Date.now() - ( failedAt.get( key ) ?? -RETRY_MS ) < RETRY_MS ) {
		return undefined;
	}
	const pool = pools.get( key ) ?? {
		sitePath: site.path,
		workers: new Set(),
		idle: [],
		running: 0,
		waiting: [],
	};
	pools.set( key, pool );
	while ( pool.running >= WORKERS_PER_SITE ) {
		await new Promise< void >( ( resolve ) => pool.waiting.push( resolve ) );
	}
	pool.running++;
	const boot = async () => {
		const worker = new Worker(
			await prepareWpCliCommand( site, [ ...bootArgs, 'eval-file', workerPath() ] )
		);
		pool.workers.add( worker );
		return worker;
	};
	const retire = ( worker: Worker ) => {
		worker.stop();
		pool.workers.delete( worker );
	};
	let worker = pool.idle.pop();
	const abort = () => worker && retire( worker );
	signal?.addEventListener( 'abort', abort, { once: true } );
	try {
		// A worker that finds the site changed exits; a new one loads it as it is now.
		for ( let attempt = 0; attempt < 2; attempt++ ) {
			signal?.throwIfAborted();
			if ( ! worker || worker.exited ) {
				worker = await boot();
				signal?.throwIfAborted();
			}
			const reply = await worker.run( args, getPhpChildEnv() );
			if ( reply === 'unsupported' ) {
				unsupported = true;
				retire( worker );
				return undefined;
			}
			if ( reply === 'cold' ) {
				pool.idle.push( worker );
				return undefined;
			}
			if ( reply !== 'stale' ) {
				if ( reply.stale ) {
					// It exits; the next command finds its replacement loading already.
					pool.workers.delete( worker );
					void boot().then(
						( replacement ) =>
							pools.get( key ) === pool ? pool.idle.push( replacement ) : replacement.stop(),
						() => undefined
					);
				} else {
					pool.idle.push( worker );
				}
				return reply.output;
			}
			retire( worker );
			worker = undefined;
		}
		return undefined;
	} catch ( error ) {
		if ( worker ) {
			retire( worker );
		}
		if ( signal?.aborted ) {
			throw error;
		}
		failedAt.set( key, Date.now() );
		return undefined;
	} finally {
		signal?.removeEventListener( 'abort', abort );
		pool.running--;
		pool.waiting.shift()?.();
	}
}

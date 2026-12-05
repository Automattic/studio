/**
 * `wp eval` on a WordPress booted once. A WP-CLI run boots WP-CLI and all of
 * WordPress before it runs anything, which takes a second or two; a worker
 * boots it once, then forks a child of the booted process for each request
 * (pcntl_fork()), which runs the code as `wp eval` would in about 20ms. The
 * child opens its own database connection and empties the object cache, so it
 * reads the database as it is now. Before each request the worker compares
 * the files WordPress loaded, their folders, the active theme's files and the
 * options WordPress loads as it boots with the boot's, and when any changed,
 * as a theme edit or a change of the active plugins does, it exits for a new boot: a request reads the site as a
 * new process would. Without pcntl, as on Windows, every request returns
 * undefined and the caller runs WP-CLI itself.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPhpChildEnv } from './native-php/php-process';
import { prepareWpCliCommand } from './run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export interface WarmOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

// The worker, run by `wp eval-file` once WordPress has loaded. Each request is
// a line of JSON on stdin, {"code": "..."}. After its child exits, the worker
// writes "\n<marker> <exit code>\n" to stdout and "\n<marker>\n" to stderr.
const WORKER = `<?php
$studio_marker = getenv( 'STUDIO_WARM_MARKER' );
if ( ! function_exists( 'pcntl_fork' ) ) {
	fwrite( STDOUT, "\\n$studio_marker unsupported\\n" );
	fwrite( STDERR, "\\n$studio_marker\\n" );
	exit( 0 );
}
$studio_stamp = function () {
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
			foreach ( new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $theme, FilesystemIterator::SKIP_DOTS ) ) as $file ) {
				$parts[ $file->getPathname() ] = $file->getMTime() . ':' . $file->getSize();
			}
		}
	}
	// The options WordPress loads as it boots (wp_load_alloptions()), but for
	// transients, caches each request rebuilds as it needs them, and the cron
	// schedule, which a save of a post often changes and which WordPress reads
	// as it runs cron.
	global $wpdb;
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
$studio_booted = $studio_stamp();
while ( false !== ( $studio_line = fgets( STDIN ) ) ) {
	if ( $studio_stamp() !== $studio_booted ) {
		fwrite( STDOUT, "\\n$studio_marker stale\\n" );
		fwrite( STDERR, "\\n$studio_marker\\n" );
		exit( 0 );
	}
	$studio_pid = pcntl_fork();
	if ( 0 === $studio_pid ) {
		$studio_code = json_decode( $studio_line, true )['code'];
		if ( isset( $GLOBALS['wpdb'] ) ) {
			( function () {
				$this->dbh   = null;
				$this->ready = false;
			} )->call( $GLOBALS['wpdb'] );
			unset( $GLOBALS['@pdo'] );
			$GLOBALS['wpdb']->db_connect();
		}
		wp_cache_flush();
		eval( $studio_code );
		exit( 0 );
	}
	pcntl_waitpid( $studio_pid, $studio_status );
	$studio_exit = pcntl_wifexited( $studio_status ) ? pcntl_wexitstatus( $studio_status ) : 255;
	fwrite( STDOUT, "\\n$studio_marker $studio_exit\\n" );
	fwrite( STDERR, "\\n$studio_marker\\n" );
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
// The workers each site keeps, for requests that run side by side.
const WORKERS_PER_SITE = 3;

class Worker {
	private readonly marker = `studio-warm-${ randomUUID() }`;
	private readonly child: ChildProcess;
	private stdout = '';
	private stderr = '';
	private current?: {
		resolve: ( output: WarmOutput | 'stale' | 'unsupported' ) => void;
		reject: ( error: Error ) => void;
	};
	private idle?: NodeJS.Timeout;
	exited = false;

	constructor( command: { command: string; args: string[]; cwd: string } ) {
		this.child = spawn( command.command, command.args, {
			cwd: command.cwd,
			env: getPhpChildEnv( { STUDIO_WARM_MARKER: this.marker } ),
			stdio: [ 'pipe', 'pipe', 'pipe' ],
		} );
		this.child.stdout!.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			this.stdout += chunk;
			this.settle();
		} );
		this.child.stderr!.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			this.stderr += chunk;
			this.settle();
		} );
		this.child.stdin!.on( 'error', () => undefined );
		const gone = ( error?: Error ) => {
			this.exited = true;
			clearTimeout( this.idle );
			this.current?.reject( error ?? new Error( 'The WordPress worker exited' ) );
			this.current = undefined;
		};
		this.child.once( 'exit', () => gone() );
		this.child.once( 'error', gone );
	}

	run( code: string ): Promise< WarmOutput | 'stale' | 'unsupported' > {
		clearTimeout( this.idle );
		return new Promise( ( resolve, reject ) => {
			this.current = { resolve, reject };
			this.child.stdin!.write( JSON.stringify( { code } ) + '\n' );
		} );
	}

	private settle() {
		if ( ! this.current ) {
			return;
		}
		const end = new RegExp( `\\n${ this.marker } (\\S+)\\n` ).exec( this.stdout );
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
		if ( end[ 1 ] === 'stale' || end[ 1 ] === 'unsupported' ) {
			resolve( end[ 1 ] );
			return;
		}
		this.idle = setTimeout( () => this.stop(), IDLE_MS ).unref();
		resolve( { exitCode: Number( end[ 1 ] ), stdout, stderr } );
	}

	stop() {
		clearTimeout( this.idle );
		if ( ! this.exited ) {
			this.child.kill( 'SIGKILL' );
		}
	}
}

interface Pool {
	idle: Worker[];
	running: number;
	waiting: Array< () => void >;
}

const pools = new Map< string, Pool >();
let unsupported = false;
// When a site's worker last exited without answering, as one does whose
// WordPress fails to load: its requests run WP-CLI themselves for a while.
const failedAt = new Map< string, number >();
const RETRY_MS = 30_000;

process.once( 'exit', () => {
	for ( const pool of pools.values() ) {
		pool.idle.forEach( ( worker ) => worker.stop() );
	}
} );

/**
 * Runs `code` as `wp eval` with the WP-CLI options `bootArgs` before it, on a
 * WordPress booted once for the site and those options; undefined when this
 * PHP cannot fork, and the caller runs WP-CLI itself.
 */
export async function runWarmEval(
	site: ConfigSite,
	bootArgs: string[],
	code: string
): Promise< WarmOutput | undefined > {
	const key = JSON.stringify( [ site.path, bootArgs ] );
	if ( unsupported || Date.now() - ( failedAt.get( key ) ?? -RETRY_MS ) < RETRY_MS ) {
		return undefined;
	}
	const pool = pools.get( key ) ?? { idle: [], running: 0, waiting: [] };
	pools.set( key, pool );
	while ( pool.running >= WORKERS_PER_SITE ) {
		await new Promise< void >( ( resolve ) => pool.waiting.push( resolve ) );
	}
	pool.running++;
	let worker = pool.idle.pop();
	try {
		// A worker that finds the site changed exits; a new one boots it as it is now.
		for ( let boot = 0; boot < 2; boot++ ) {
			if ( ! worker || worker.exited ) {
				worker = new Worker(
					await prepareWpCliCommand( site, [ ...bootArgs, 'eval-file', workerPath() ] )
				);
			}
			const output = await worker.run( code );
			if ( output === 'unsupported' ) {
				unsupported = true;
				worker.stop();
				return undefined;
			}
			if ( output !== 'stale' ) {
				pool.idle.push( worker );
				return output;
			}
			worker.stop();
			worker = undefined;
		}
		return undefined;
	} catch {
		worker?.stop();
		failedAt.set( key, Date.now() );
		return undefined;
	} finally {
		pool.running--;
		pool.waiting.shift()?.();
	}
}

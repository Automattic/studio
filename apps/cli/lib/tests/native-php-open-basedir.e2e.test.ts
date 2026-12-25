import { type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import nock from 'nock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { spawnPhpProcess } from 'cli/lib/native-php/php-process';
import { writeSiteUrlPrependFile } from 'cli/lib/native-php/site-setup';

const routerPath = path.resolve( import.meta.dirname, '../../php/router.php' );
const phpVersion = resolveSupportedPhpVersion( DEFAULT_PHP_VERSION );

let fixtureDirectory: string;
let siteRoot: string;
let secretPath: string;
let allowlist: string[];
const servers: ChildProcess[] = [];

async function getAvailablePort(): Promise< number > {
	return await new Promise( ( resolve, reject ) => {
		const socket = net.createServer();
		socket.once( 'error', reject );
		socket.listen( 0, '127.0.0.1', () => {
			const address = socket.address();
			if ( ! address || typeof address === 'string' ) {
				socket.close();
				reject( new Error( 'Could not allocate a port for PHP' ) );
				return;
			}
			socket.close( () => resolve( address.port ) );
		} );
	} );
}

// Starts a worker the way php-server-child does, with optional extra `-d` arguments.
async function startWorker( {
	autoPrependFile,
	extraArgs = [],
}: {
	autoPrependFile?: string;
	extraArgs?: string[];
} ): Promise< string > {
	const port = await getAvailablePort();
	const server = spawnPhpProcess( [ ...extraArgs, '-S', `127.0.0.1:${ port }`, routerPath ], {
		phpVersion,
		siteFolder: siteRoot,
		mode: 'no-pipe',
		env: { STUDIO_OPEN_BASEDIR_REQUIRED: '1' },
		disallowRiskyFunctions: true,
		autoPrependFile,
	} );
	servers.push( server );

	const baseUrl = `http://127.0.0.1:${ port }`;
	const deadline = Date.now() + 5000;
	while ( Date.now() < deadline ) {
		try {
			await fetch( baseUrl );
			return baseUrl;
		} catch {
			await new Promise( ( resolve ) => setTimeout( resolve, 25 ) );
		}
	}
	throw new Error( 'PHP server did not start' );
}

describe( 'Site directory open_basedir jail', { tags: [ 'e2e' ] }, () => {
	beforeAll( async () => {
		fixtureDirectory = fs.realpathSync(
			fs.mkdtempSync( path.join( os.tmpdir(), 'studio-open-basedir-' ) )
		);
		await ensurePhpBinaryAvailable( phpVersion );
		nock.enableNetConnect( '127.0.0.1' );
		siteRoot = path.join( fixtureDirectory, 'site' );
		fs.mkdirSync( siteRoot );
		secretPath = path.join( fixtureDirectory, 'secret.txt' );
		fs.writeFileSync( secretPath, 'outside the jail' );
		fs.writeFileSync(
			path.join( siteRoot, 'probe.php' ),
			`<?php echo json_encode( array(
				'open_basedir' => ini_get( 'open_basedir' ),
				'secret' => false !== @file_get_contents( ${ JSON.stringify( secretPath ) } ),
				'realpath_cache' => count( realpath_cache_get() ),
			) );`
		);
		allowlist = [ siteRoot, routerPath ];
	} );

	afterAll( async () => {
		// Windows keeps the fixture files locked until the PHP processes have exited.
		await Promise.all(
			servers.map(
				( server ) =>
					new Promise< void >( ( resolve ) => {
						if ( server.exitCode !== null || server.signalCode !== null ) {
							resolve();
							return;
						}
						server.once( 'exit', () => resolve() );
						server.kill();
					} )
			)
		);
		fs.rmSync( fixtureDirectory, { recursive: true, force: true, maxRetries: 5 } );
	} );

	it( 'jails every request while keeping the realpath cache on', async () => {
		const baseUrl = await startWorker( {
			autoPrependFile: writeSiteUrlPrependFile(
				'open-basedir-e2e',
				'http://localhost',
				undefined,
				allowlist
			),
		} );

		for ( let attempt = 0; attempt < 2; attempt++ ) {
			const response = await fetch( `${ baseUrl }/probe.php` );
			expect( response.status ).toBe( 200 );
			const probe = await response.json();
			expect( probe.open_basedir ).toBe( allowlist.join( path.delimiter ) );
			expect( probe.secret ).toBe( false );
			expect( probe.realpath_cache ).toBeGreaterThan( 0 );
		}
	} );

	it( 'refuses to serve when the prepend did not set the jail', async () => {
		const baseUrl = await startWorker( {} );

		const response = await fetch( `${ baseUrl }/probe.php` );
		expect( response.status ).toBe( 500 );
		expect( await response.text() ).not.toContain( 'realpath_cache' );
	} );

	it( 'refuses to serve when ini_set cannot set the jail', async () => {
		// A startup open_basedir that leaves out the site makes the prepend's ini_set fail,
		// since a running request may only narrow it.
		const autoPrependFile = writeSiteUrlPrependFile(
			'open-basedir-e2e',
			'http://localhost',
			undefined,
			allowlist
		);
		const startupOpenBasedir = [ path.dirname( autoPrependFile ), path.dirname( routerPath ) ];
		const baseUrl = await startWorker( {
			autoPrependFile,
			extraArgs: [ '-d', `open_basedir=${ startupOpenBasedir.join( path.delimiter ) }` ],
		} );

		const response = await fetch( `${ baseUrl }/probe.php` );
		expect( response.status ).toBe( 500 );
		expect( await response.text() ).not.toContain( 'realpath_cache' );
	} );
} );

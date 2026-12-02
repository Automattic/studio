import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { test } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';

const COMMAND_TIMEOUT_MS = 10 * 60_000;
const TEST_TIMEOUT_MS = 15 * 60_000;

// Two small plugins, and four of the largest ones the Library's Blueprints install. Kept short:
// the metrics job runs each of them six times.
const BLUEPRINTS = { Light: 'light.json', Heavy: 'heavy.json' };

/**
 * A Studio of its own, run through the CLI of the packaged app: site creation happens there,
 * and its time doesn't depend on the app's window.
 */
class Studio {
	private root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-metrics-blueprint-' ) );
	// Directly under tmpdir: the daemon's Unix socket path is limited to ~104 characters on macOS.
	private daemonHome = path.join( os.tmpdir(), `sd-${ randomUUID().slice( 0, 8 ) }` );
	private nodeBinary: string;
	private cli: string;

	constructor() {
		const buildPath = findLatestBuild( path.resolve( __dirname, '../../../apps/studio/out' ) );
		const { resourcesDir } = parseElectronApp( buildPath );
		this.nodeBinary = path.join(
			resourcesDir,
			'bin',
			process.platform === 'win32' ? 'node.exe' : 'node'
		);
		this.cli = path.join( resourcesDir, 'cli', 'main.mjs' );
		for ( const directory of [ 'appData', 'home', 'config', 'sites' ] ) {
			fs.mkdirSync( path.join( this.root, directory ) );
		}
		fs.mkdirSync( this.daemonHome );
	}

	private run( args: string[] ) {
		const config = path.join( this.root, 'config' );
		return promisify( execFile )( this.nodeBinary, [ this.cli, ...args, '--avoid-telemetry' ], {
			timeout: COMMAND_TIMEOUT_MS,
			maxBuffer: 64 * 1024 * 1024,
			env: {
				...process.env,
				E2E: 'true',
				E2E_APP_DATA_PATH: path.join( this.root, 'appData' ),
				E2E_HOME_PATH: path.join( this.root, 'home' ),
				DEV_CONFIG_DIR: config,
				// Where the trunk perf job's baseline keeps its config files.
				E2E_CLI_CONFIG_PATH: config,
				E2E_SHARED_CONFIG_PATH: config,
				STUDIO_PROCESS_MANAGER_HOME: this.daemonHome,
			},
		} );
	}

	/** Creates a site and starts it. Resolves to the time that took, in milliseconds. */
	async createSite( name: string, blueprint?: string ): Promise< number > {
		const sitePath = path.join( this.root, 'sites', name );
		const startTime = Date.now();
		await this.run( [
			'site',
			'create',
			'--path',
			sitePath,
			'--name',
			name,
			'--skip-browser',
			...( blueprint ? [ '--blueprint', blueprint ] : [] ),
		] );
		const duration = Date.now() - startTime;
		await this.run( [ 'site', 'stop', '--path', sitePath ] );
		return duration;
	}

	async remove() {
		// Stops the daemon too.
		await this.run( [ 'site', 'stop', '--all' ] ).catch( () => {} );
		for ( const directory of [ this.root, this.daemonHome ] ) {
			fs.rmSync( directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 } );
		}
	}
}

test.describe( 'Blueprint Metrics', () => {
	// eslint-disable-next-line no-empty-pattern
	test( 'measure site creation from a Blueprint', async ( {}, testInfo ) => {
		test.setTimeout( TEST_TIMEOUT_MS );
		const results: Record< string, number > = {};

		// One Studio for both: the Blueprints share no plugin, so each starts with none of its own.
		const studio = new Studio();
		try {
			await test.step( 'Create a site without a Blueprint', async () => {
				// Not measured: the first site also sets up what every site shares.
				await studio.createSite( 'first-site' );
			} );
			for ( const [ weight, file ] of Object.entries( BLUEPRINTS ) ) {
				const blueprint = path.resolve( __dirname, '../blueprints', file );
				await test.step( `${ weight }: create a site, nothing downloaded before`, async () => {
					results[ `blueprint${ weight }Cold` ] = await studio.createSite(
						`${ weight }-cold`,
						blueprint
					);
				} );
				await test.step( `${ weight }: create the same site again`, async () => {
					results[ `blueprint${ weight }Warm` ] = await studio.createSite(
						`${ weight }-warm`,
						blueprint
					);
				} );
			}
		} finally {
			await studio.remove();
		}

		await testInfo.attach( 'results', {
			body: JSON.stringify( results, null, 2 ),
			contentType: 'application/json',
		} );
	} );
} );

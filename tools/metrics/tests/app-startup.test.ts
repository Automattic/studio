import path from 'path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';
import { E2ESession, electron } from '../../../apps/studio/e2e/e2e-helpers';
import AddSite from '../../../apps/studio/e2e/page-objects/add-site';
import Sidebar from '../../../apps/studio/e2e/page-objects/sidebar';
import { median } from '../utils';

const LAUNCHES = Number( process.env.STUDIO_METRICS_LAUNCHES ?? 5 );
const SITE_NAME = 'Startup-Test-Site';

/**
 * Launches the app the way `E2ESession` does, but waits for its window by event rather than by
 * polling, so the time measured is the app's and not the test's.
 */
async function launch( session: E2ESession ): Promise< ElectronApplication > {
	const appInfo = parseElectronApp(
		findLatestBuild( path.resolve( __dirname, '../../../apps/studio/out' ) )
	);
	return electron.launch( {
		args: [ `--user-data-dir=${ session.userDataPath }`, appInfo.main ],
		executablePath: appInfo.executable,
		env: {
			...process.env,
			E2E: 'true',
			E2E_APP_DATA_PATH: session.appDataPath,
			E2E_HOME_PATH: session.homePath,
			DEV_CONFIG_DIR: session.configPath,
			E2E_CLI_CONFIG_PATH: session.configPath,
			E2E_SHARED_CONFIG_PATH: session.configPath,
			STUDIO_PROCESS_MANAGER_HOME: session.daemonHomePath,
		},
		timeout: 60_000,
	} );
}

/** When the sidebar first listed the site, by the page's clock: the app has its sites then. */
async function siteListedAt( app: ElectronApplication ): Promise< number > {
	const isMainWindow = ( page: Page ) =>
		/\/dist\/renderer-ui\/index\.html(?:#|$)/.test( page.url() );
	let window = app.windows().find( isMainWindow );
	while ( ! window ) {
		await new Promise( ( resolve ) => setTimeout( resolve, 10 ) );
		window = app.windows().find( isMainWindow );
	}
	const handle = await window.waitForFunction(
		( siteName ) => {
			const button = Array.from( document.querySelectorAll( 'aside button' ) ).find(
				( candidate ) =>
					( candidate as HTMLElement ).offsetParent &&
					( candidate.getAttribute( 'aria-label' ) ?? candidate.textContent?.trim() ) === siteName
			);
			return button ? Date.now() : false;
		},
		SITE_NAME,
		{ polling: 10, timeout: 60_000 }
	);
	return ( await handle.jsonValue() ) as number;
}

async function quit( app: ElectronApplication ) {
	const exited = new Promise( ( resolve ) => app.process().once( 'exit', resolve ) );
	await app.evaluate( ( { app: electronApp } ) => electronApp.quit() ).catch( () => {} );
	await exited;
	// Lets the daemon and the CLI processes the app stops on quit finish exiting.
	await new Promise( ( resolve ) => setTimeout( resolve, 2000 ) );
}

test.describe( 'App Startup Metrics', () => {
	const session = new E2ESession();

	test.afterAll( async () => {
		await session.cleanup();
	} );

	// eslint-disable-next-line no-empty-pattern
	test( 'measure the time from launch to the site list', async ( {}, testInfo ) => {
		test.setTimeout( 10 * 60_000 );

		// The first launch imports the seeded settings and starts the daemon, like a first run, and
		// adds a stopped site for the launches below to list.
		await session.launch();
		const sidebar = new Sidebar( session.mainWindow );
		await new AddSite( session.mainWindow ).createSite( { siteName: SITE_NAME } );
		await sidebar.expectRunning( SITE_NAME );
		await sidebar.toggleSite( SITE_NAME );
		await expect( sidebar.getStatusButton( SITE_NAME ) ).toHaveAttribute( 'data-state', 'stopped', {
			timeout: 120_000,
		} );
		await session.closeApp();
		// The launches below are this test's own, so cleanup has no app of the session's to close.
		session.electronApp = undefined as unknown as ElectronApplication;

		const durations: number[] = [];
		for ( let run = 0; run < LAUNCHES; run++ ) {
			const startedAt = Date.now();
			const app = await launch( session );
			const readyAt = await siteListedAt( app );
			durations.push( readyAt - startedAt );
			console.log( `Launch ${ run + 1 }/${ LAUNCHES }: ${ readyAt - startedAt } ms` );
			await quit( app );
		}

		await testInfo.attach( 'results', {
			body: JSON.stringify( { appStartup: median( durations ) } ),
			contentType: 'application/json',
		} );
	} );
} );

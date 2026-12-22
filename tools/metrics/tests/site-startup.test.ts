import { test, expect } from '@playwright/test';
import { E2ESession } from '../../../apps/studio/e2e/e2e-helpers';
import AddSite from '../../../apps/studio/e2e/page-objects/add-site';
import Sidebar from '../../../apps/studio/e2e/page-objects/sidebar';
import { getRunningSince, median, recordRunningTimes } from '../utils';

test.describe( 'Startup Metrics', () => {
	const results: Record< string, number[] > = {};
	const session = new E2ESession();
	const siteName = 'Performance-Test-Site';

	test.beforeAll( async () => {
		await session.launch();
		await recordRunningTimes( session.mainWindow );
	} );

	// eslint-disable-next-line no-empty-pattern
	test.afterAll( async ( {}, testInfo ) => {
		const medians = {};

		Object.keys( results ).map( ( metric ) => {
			medians[ metric ] = median( results[ metric ] );
		} );

		await testInfo.attach( 'results', {
			body: JSON.stringify( medians, null, 2 ),
			contentType: 'application/json',
		} );

		await session.cleanup();
		setTimeout( () => process.exit( 0 ), 1000 );
	} );

	test( 'measure site creation and startup performance', async () => {
		const sidebar = new Sidebar( session.mainWindow );
		const statusButton = sidebar.getStatusButton( siteName );

		// Measure site creation time (includes initial startup time)
		await test.step( 'Measure site creation time', async () => {
			const addSite = new AddSite( session.mainWindow );
			await addSite.open();
			const startTime = Date.now();
			await addSite.createSite( { siteName } );
			await sidebar.expectRunning( siteName );
			results.siteCreation = [ ( await getRunningSince( statusButton ) ) - startTime ];
		} );

		await sidebar.ensureOpen();
		const runButton = sidebar
			.getSiteRow( siteName )
			.and( session.mainWindow.locator( ':not([inert] *)' ) )
			.locator( 'button[data-state]' );
		await expect( runButton ).toBeInViewport();

		results.siteStartup = [];
		// Measure server stop/start 5 times
		for ( let i = 0; i < 5; i++ ) {
			await test.step( `Run ${ i + 1 }/5: Stopping and starting site`, async () => {
				await sidebar.toggleSite( siteName );
				await expect( statusButton ).toHaveAttribute( 'data-state', 'stopped', {
					timeout: 120_000,
				} );
				// The button can read `stopped` while the stop is still finishing and
				// the button is disabled; don't count that wait as startup time.
				// Stopping can close the sidebar, which makes the row inert.
				await sidebar.ensureOpen();
				await expect( runButton ).toBeEnabled( { timeout: 120_000 } );

				const startTime = Date.now();
				await runButton.click();
				await expect( statusButton ).toHaveAttribute( 'data-state', 'running', {
					timeout: 120_000,
				} );
				const duration = ( await getRunningSince( statusButton ) ) - startTime;

				console.log( `Run ${ i + 1 }/5: Restart took ${ duration }ms` );
				results.siteStartup.push( duration );

				// Wait a moment before next cycle
				await session.mainWindow.waitForTimeout( 100 );
			} );
		}
	} );
} );

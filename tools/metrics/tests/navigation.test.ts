import { test, expect, type Page } from '@playwright/test';
import { E2ESession } from '../../../apps/studio/e2e/e2e-helpers';
import Sidebar from '../../../apps/studio/e2e/page-objects/sidebar';
import { median } from '../utils';
import { seedWorkspace, type SeededSite } from '../workspace';

const SITE_COUNT = 12;
const CHATS_PER_SITE = 3;
const ROUNDS = 3;
// Sections that every build the comparison runs has, whatever else it lists.
const SETTINGS_SECTIONS = [ 'Appearance', 'Skills', 'Instructions', 'Keyboard', 'General' ];
const SETTINGS_NAVIGATION = '[aria-label="Settings sections"]';
// A bare <aside>; the site preview is the labelled one.
const SIDEBAR = 'aside:not([aria-label])';

type NavigationTimes = { feedback: number; done: number };

/**
 * Clicks the button with that name and returns the milliseconds until its list first rendered
 * a change (`feedback`) and until the app has rendered the button as the current one (`done`),
 * or nothing when it already was. Timed in the page: a round trip through Playwright takes
 * longer than the navigation it would measure.
 */
function timeNavigation(
	page: Page,
	container: string,
	name: string
): Promise< NavigationTimes | null > {
	return page.evaluate(
		( [ containerSelector, buttonName ] ) =>
			new Promise< NavigationTimes | null >( ( resolve, reject ) => {
				const button = [
					...document.querySelectorAll< HTMLElement >( `${ containerSelector } button` ),
				].find(
					( candidate ) =>
						candidate.textContent?.trim() === buttonName &&
						! candidate.closest( '[inert], [aria-hidden="true"]' )
				);
				if ( ! button ) {
					reject( new Error( `No "${ buttonName }" button to navigate with` ) );
					return;
				}
				const isCurrent = () =>
					button.getAttribute( 'aria-current' ) === 'page' ||
					button.getAttribute( 'aria-selected' ) === 'true';
				if ( isCurrent() ) {
					resolve( null );
					return;
				}
				const timeout = setTimeout( () => {
					observer.disconnect();
					reject( new Error( `"${ buttonName }" never became the current one` ) );
				}, 30_000 );
				let feedback: number | undefined;
				const observer = new MutationObserver( () => {
					const elapsed = performance.now() - start;
					feedback ??= elapsed;
					if ( isCurrent() ) {
						observer.disconnect();
						clearTimeout( timeout );
						resolve( { feedback, done: elapsed } );
					}
				} );
				observer.observe( button.closest( containerSelector ) ?? button, {
					subtree: true,
					childList: true,
					attributes: true,
				} );
				const start = performance.now();
				button.click();
			} ),
		[ container, name ]
	);
}

test.describe( 'Navigation Metrics', () => {
	const results: Record< string, number[] > = {
		siteNavigationFeedback: [],
		siteNavigation: [],
		settingsNavigation: [],
	};
	const session = new E2ESession();
	let sites: SeededSite[];

	test.beforeAll( async () => {
		const workspace = seedWorkspace( session, {
			siteCount: SITE_COUNT,
			chatsPerSite: CHATS_PER_SITE,
		} );
		sites = workspace.sites;
		await session.launch(
			{},
			{ appData: { sites, aiSessionPlacements: workspace.aiSessionPlacements } }
		);
	} );

	// eslint-disable-next-line no-empty-pattern
	test.afterAll( async ( {}, testInfo ) => {
		const medians: Record< string, number | undefined > = {};
		for ( const [ metric, values ] of Object.entries( results ) ) {
			medians[ metric ] = Math.round( median( values ) );
		}

		await testInfo.attach( 'results', {
			body: JSON.stringify( medians, null, 2 ),
			contentType: 'application/json',
		} );

		await session.cleanup();
		setTimeout( () => process.exit( 0 ), 1000 );
	} );

	test( 'measure navigation between sites and between settings sections', async () => {
		const page = session.mainWindow;
		const sidebar = new Sidebar( page );
		await sidebar.ensureOpen();
		for ( const site of sites ) {
			await expect( sidebar.getSiteButton( site.name ) ).toBeVisible();
		}

		await test.step( 'Measure switching between sites', async () => {
			// The first visit to a site loads its data; later visits are what switching costs.
			for ( let round = 0; round <= ROUNDS; round++ ) {
				for ( const site of sites ) {
					const times = await timeNavigation( page, SIDEBAR, site.name );
					if ( round > 0 && times ) {
						results.siteNavigationFeedback.push( times.feedback );
						results.siteNavigation.push( times.done );
					}
					await page.waitForTimeout( 150 );
				}
			}
		} );

		await test.step( 'Measure switching between settings sections', async () => {
			// Through the app menu's Settings item, which every build has.
			await session.electronApp.evaluate( ( { BrowserWindow } ) => {
				const window = BrowserWindow.getAllWindows().find( ( candidate ) => candidate.isVisible() );
				window?.webContents.send( 'user-settings', { tabName: 'general' } );
			} );
			await expect( page.locator( SETTINGS_NAVIGATION ) ).toBeVisible();

			for ( let round = 0; round <= ROUNDS; round++ ) {
				for ( const section of SETTINGS_SECTIONS ) {
					const times = await timeNavigation( page, SETTINGS_NAVIGATION, section );
					if ( round > 0 && times ) {
						results.settingsNavigation.push( times.done );
					}
					await page.waitForTimeout( 150 );
				}
			}
		} );
	} );
} );

import path from 'path';
import { test, expect } from '@playwright/test';
import fs from 'fs-extra';
import { E2ESession, launchWithSite, type PersistedSite } from './e2e-helpers';
import Sidebar from './page-objects/sidebar';
import SiteSettings from './page-objects/site-settings';
import { getUrlWithAutoLogin } from './utils';

test.describe( 'Checkpoints', () => {
	const session = new E2ESession();
	let siteName: string;
	let site: PersistedSite;

	test.beforeAll( async () => {
		( { siteName, site } = await launchWithSite( session ) );
	} );

	test.afterEach( async ( { page: _page }, testInfo ) => {
		await session.reportFailure( testInfo );
	} );

	test.afterAll( async () => {
		await session.cleanup();
	} );

	test( 'restores the site’s files and content to a checkpoint saved from the site menu', async ( {
		page,
	} ) => {
		const siteUrl = await session.getSiteUrl( siteName );
		await page.goto( siteUrl );
		const originalTitle = await page.title();

		await new Sidebar( session.mainWindow ).openContextMenuItem( siteName, 'Save checkpoint…' );
		const saveDialog = session.mainWindow.getByRole( 'dialog', {
			name: `Save a checkpoint of ${ siteName }`,
		} );
		await saveDialog.getByLabel( 'Name (optional)' ).fill( 'Before the change' );
		await saveDialog.getByRole( 'button', { name: 'Save checkpoint' } ).click();
		await expect( session.mainWindow.getByText( 'Checkpoint saved' ) ).toBeVisible( {
			timeout: 120_000,
		} );

		const addedFile = path.join( site.path, 'wp-content', 'uploads', 'after-checkpoint.txt' );
		await fs.outputFile( addedFile, 'added after the checkpoint' );
		await page.goto( getUrlWithAutoLogin( `${ siteUrl }/wp-admin/options-general.php` ) );
		const siteTitle = page.getByLabel( 'Site Title' );
		await siteTitle.fill( 'Changed after the checkpoint' );
		await siteTitle.press( 'Enter' );
		await expect( page.locator( '#setting-error-settings_updated' ) ).toBeVisible();

		const settings = new SiteSettings( session.mainWindow );
		await settings.open( siteName );
		await settings.showSection( 'Checkpoints' );
		await session.mainWindow
			.locator( '[data-settings-row]' )
			.filter( { hasText: 'Before the change' } )
			.getByRole( 'button', { name: 'Restore' } )
			.click();
		await session.mainWindow
			.getByRole( 'alertdialog', { name: `Restore ${ siteName } to this checkpoint?` } )
			.getByRole( 'button', { name: 'Restore' } )
			.click();
		await expect( session.mainWindow.getByText( `${ siteName } restored` ) ).toBeVisible( {
			timeout: 120_000,
		} );

		expect( await fs.pathExists( addedFile ) ).toBe( false );
		await new Sidebar( session.mainWindow ).expectRunning( siteName );
		await page.goto( siteUrl );
		expect( await page.title() ).toBe( originalTitle );
	} );
} );

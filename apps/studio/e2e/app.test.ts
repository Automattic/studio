import { test, expect } from '@playwright/test';
import { E2ESession } from './e2e-helpers';

test.describe( 'Electron app', () => {
	const session = new E2ESession();

	test.beforeAll( async () => {
		await session.launch( {}, { firstRun: true } );
	} );

	test.afterEach( async ( { page: _page }, testInfo ) => {
		await session.reportFailure( testInfo );
	} );

	test.afterAll( async () => {
		await session.cleanup();
	} );

	test( 'first launch welcomes, then opens Add site', async () => {
		expect( await session.mainWindow.title() ).toBe( 'WordPress Studio' );
		const welcome = session.mainWindow.getByRole( 'dialog', {
			name: 'Welcome to WordPress Studio',
		} );
		await expect( welcome ).toBeVisible();
		await expect(
			welcome.getByRole( 'button', { name: 'Continue with WordPress.com' } )
		).toHaveCSS( 'height', '44px' );
		await welcome.getByRole( 'button', { name: 'Close', exact: true } ).click();
		await expect(
			session.mainWindow.getByRole( 'dialog', { name: 'Add a WordPress' } )
		).toBeVisible();
		await session.mainWindow.keyboard.press( 'Escape' );
		await expect(
			session.mainWindow.getByRole( 'dialog', { name: 'Add a WordPress' } )
		).toBeHidden();
		await session.restart();
		await expect(
			session.mainWindow.getByRole( 'dialog', { name: 'Add a WordPress' } )
		).toBeVisible();
		await session.mainWindow.keyboard.press( 'Escape' );
		await expect(
			session.mainWindow.getByRole( 'dialog', { name: 'Add a WordPress' } )
		).toBeHidden();
		expect( await session.mainWindow.evaluate( () => window.ipcApi.getOnboardingData() ) ).toBe(
			true
		);
	} );
} );

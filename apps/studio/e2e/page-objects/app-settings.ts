import { type ElectronApplication, type Page, expect } from '@playwright/test';
import Sidebar from './sidebar';

// Studio settings in the settings dialog. Changes save as soon as they're made.
export default class AppSettings {
	constructor( private page: Page ) {}

	get closeButton() {
		return this.page.getByRole( 'button', { name: 'Close settings' } );
	}

	async open() {
		await new Sidebar( this.page ).ensureOpen();
		await this.page
			.getByRole( 'button', { name: 'Account', exact: true } )
			.and( this.page.locator( ':not([inert] *)' ) )
			.click();
		await this.page.getByRole( 'menuitem', { name: /^Settings/ } ).click();
		await expect( this.closeButton ).toBeVisible();
	}

	// Through the app menu's Settings item, which works whatever the UI language.
	async openFromAppMenu( electronApp: ElectronApplication ) {
		await electronApp.evaluate( ( { BrowserWindow } ) => {
			const window = BrowserWindow.getAllWindows().find( ( candidate ) => candidate.isVisible() );
			window?.webContents.send( 'user-settings', { tabName: 'general' } );
		} );
		await expect( this.page.getByRole( 'combobox' ).first() ).toBeVisible();
	}

	// The language change reloads the window, which reopens settings: wait for it first.
	async closeWithEscape() {
		const settings = this.page
			.getByRole( 'dialog' )
			.and( this.page.locator( '[data-layout="settings"]' ) );
		await expect( settings ).toBeVisible();
		await this.page.keyboard.press( 'Escape' );
		await expect( settings ).toBeHidden();
	}

	async close() {
		await this.closeButton.click();
		await expect( this.closeButton ).toBeHidden();
	}

	async showSection( name: string ) {
		await this.page
			.getByRole( 'tablist', { name: 'Settings sections' } )
			.getByRole( 'tab', { name } )
			.click();
	}

	get themeSelect() {
		return this.page.getByRole( 'combobox', { name: 'Interface theme' } );
	}

	get instructionsInput() {
		return this.page.getByRole( 'textbox', { name: 'WordPress Studio instructions' } );
	}

	async selectColorScheme( name: 'System' | 'Light' | 'Dark' ) {
		await this.themeSelect.click();
		await this.page.getByRole( 'option', { name } ).click();
		await expect( this.themeSelect ).toHaveText( name );
	}

	/**
	 * Switches language from `from` to `to` (native names, e.g. "Français"), which reloads the
	 * window. Found by its current value, not its label, which is translated too.
	 */
	async selectLanguage( from: string, to: string, lang: string ) {
		await this.page.getByRole( 'combobox' ).filter( { hasText: from } ).click();
		await this.page.getByRole( 'option', { name: to } ).click();
		await expect( this.page.locator( 'html' ) ).toHaveAttribute(
			'lang',
			new RegExp( `^${ lang }` ),
			{
				timeout: 30_000,
			}
		);
	}
}

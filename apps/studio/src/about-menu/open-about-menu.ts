import { BrowserWindow, app, type BrowserWindowConstructorOptions } from 'electron';
import path from 'path';
import { __ } from '@wordpress/i18n';
import { ABOUT_WINDOW_HEIGHT, ABOUT_WINDOW_WIDTH } from 'src/constants';
import { shellOpenExternalWrapper } from 'src/lib/shell-open-external-wrapper';

let aboutWindow: BrowserWindow | null = null;

function getAboutWindowParent(): BrowserWindow | null {
	const focusedWindow = BrowserWindow.getFocusedWindow();
	if ( focusedWindow && ! focusedWindow.isDestroyed() ) {
		return focusedWindow;
	}

	return BrowserWindow.getAllWindows().find( ( window ) => ! window.isDestroyed() ) ?? null;
}

export function getAboutWindowOptions(
	parentWindow: BrowserWindow | null = null,
	platform: NodeJS.Platform = process.platform
): BrowserWindowConstructorOptions {
	const options: BrowserWindowConstructorOptions = {
		width: ABOUT_WINDOW_WIDTH,
		height: ABOUT_WINDOW_HEIGHT,
		resizable: false,
		minimizable: false,
		maximizable: false,
		modal: true,
		webPreferences: {
			contextIsolation: true,
		},
	};

	// Linux ignores maximizable/minimizable. A parented window is typed as a
	// dialog, so the window manager shows only the close button.
	if ( platform === 'linux' && parentWindow && ! parentWindow.isDestroyed() ) {
		options.parent = parentWindow;
	}

	return options;
}

function getAboutPath(): string {
	if ( process.env.NODE_ENV === 'development' ) {
		return path.join( __dirname, '../../src/about-menu/about-menu.html' );
	}
	return path.join( __dirname, '../renderer-ui/about-menu.html' );
}

export function escapeSingleQuotes( str: string ) {
	return str.replace( /\\/g, '\\\\' ).replace( /'/g, "\\'" );
}

function getPlatformLabel(): string {
	const platform = process.platform;
	const arch = process.arch;

	if ( platform === 'darwin' ) {
		return arch === 'arm64' ? __( 'Mac with Apple Silicon Chip' ) : __( 'Mac with Intel Chip' );
	}
	if ( platform === 'win32' ) {
		return arch === 'arm64' ? __( 'Windows on ARM' ) : __( 'Windows on Intel/AMD' );
	}
	return `${ platform } ${ arch }`;
}

export function openAboutWindow() {
	const aboutPath = getAboutPath();

	if ( aboutWindow ) {
		aboutWindow.focus();
		return;
	}

	aboutWindow = new BrowserWindow( getAboutWindowOptions( getAboutWindowParent() ) );

	// Open external links in the default browser
	aboutWindow.webContents.setWindowOpenHandler( ( { url } ) => {
		void shellOpenExternalWrapper( url );

		return { action: 'deny' };
	} );

	const packageJson = app.getVersion();

	aboutWindow.webContents.on( 'dom-ready', () => {
		if ( aboutWindow ) {
			//When updating these strings, make sure to update the corresponding strings in the about-menu.html file
			const versionText = escapeSingleQuotes( `${ packageJson } (${ getPlatformLabel() })` );
			const studioByWpcomText = escapeSingleQuotes( __( 'WordPress Studio' ) );
			const aboutStudioText = escapeSingleQuotes( __( 'About WordPress Studio' ) );
			const releasesText = escapeSingleQuotes( __( 'Release Notes' ) );

			const script = `
				document.title = '${ aboutStudioText }';
				document.getElementById('studio-by-wpcom').innerText = '${ studioByWpcomText }';
				document.getElementById('version-text').innerText = '${ versionText }';
				document.getElementById('release-notes').innerText = '${ releasesText }';
			`;
			aboutWindow.webContents.executeJavaScript( script ).catch( ( err ) => {
				console.error( 'Error executing JavaScript:', err );
			} );
		}
	} );

	aboutWindow.on( 'closed', () => {
		aboutWindow = null;
	} );

	void aboutWindow.loadFile( aboutPath );
}

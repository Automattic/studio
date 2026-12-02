import { SUPPORTED_EDITORS, supportedEditorConfig } from '@studio/common/lib/user-settings/editor';
import { SUPPORTED_TERMINALS, terminalConfig } from '@studio/common/lib/user-settings/terminal';
import { findOnPath, findWindowsPath } from './app-paths';
import { browserConfig, SUPPORTED_BROWSERS } from './browser';
import { detectDefaultBrowser } from './default-browser';
import { discoverBrowsers, uniqueBrowsers } from './discover-browsers';
import { detectInstalledBrowsers } from './open-browser';
import { readMacApps, type MacApp } from './mac-apps';
import type { InstalledBrowser, SupportedBrowser, SystemBrowser } from './browser';
import type { SupportedEditor } from '@studio/common/lib/user-settings/editor';
import type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';

/** Detect which editors, terminals and browsers are installed on this machine. */

export type AppKey = SupportedEditor | SupportedTerminal;
export type InstalledApps = Record< AppKey | SupportedBrowser, boolean > & {
	defaultBrowser?: SystemBrowser | null;
	// Every browser found, Studio's own and the others the OS knows, by name.
	browsers?: InstalledBrowser[];
};

function isSupportedEditor( key: AppKey ): key is SupportedEditor {
	return ( SUPPORTED_EDITORS as readonly string[] ).includes( key );
}

function macBundleIds( key: AppKey ): string[] {
	if ( isSupportedEditor( key ) ) {
		return supportedEditorConfig[ key ].macOSBundleIds;
	}
	const { macOSBundleId } = terminalConfig[ key ];
	return macOSBundleId ? [ macOSBundleId ] : [];
}

const APP_KEYS = [ ...SUPPORTED_EDITORS, ...SUPPORTED_TERMINALS ] as AppKey[];

// `macApps` are the apps Launch Services found on macOS, wherever they are installed.
function isInstalledOn( key: AppKey, macApps: MacApp[] ): boolean {
	if ( process.platform === 'darwin' ) {
		const ids = macBundleIds( key );
		return macApps.some( ( app ) => ids.includes( app.bundleId ) );
	}
	if ( isSupportedEditor( key ) ) {
		const { winPaths, linuxCommands } = supportedEditorConfig[ key ];
		return process.platform === 'win32'
			? findWindowsPath( winPaths ) !== null
			: linuxCommands.some( ( command ) => findOnPath( command ) !== null );
	}
	const { platforms, winPaths, linuxCommands } = terminalConfig[ key ];
	if ( process.platform === 'win32' ) {
		return platforms.includes( 'win32' ) && !! winPaths && findWindowsPath( winPaths ) !== null;
	}
	return linuxCommands.some( ( command ) => findOnPath( command ) !== null );
}

async function lookUpMacApps( bundleIds: string[] ) {
	if ( process.platform !== 'darwin' ) {
		return { apps: [], browsers: [] };
	}
	return readMacApps( bundleIds ).catch( () => ( { apps: [], browsers: [] } ) );
}

export async function isInstalled( key: AppKey ): Promise< boolean > {
	return isInstalledOn( key, ( await lookUpMacApps( macBundleIds( key ) ) ).apps );
}

// All editors + terminals with their installed state, and every browser found. The
// system terminal is always considered present (macOS Terminal.app, Windows Command
// Prompt, and on Linux whichever terminal the desktop has).
export async function detectInstalledApps(): Promise< InstalledApps > {
	const macApps = await lookUpMacApps( APP_KEYS.flatMap( macBundleIds ) );
	const apps = {} as InstalledApps;
	for ( const key of APP_KEYS ) {
		apps[ key ] = key === 'terminal' ? true : isInstalledOn( key, macApps.apps );
	}
	const known = detectInstalledBrowsers();
	const found = await discoverBrowsers(
		process.platform === 'darwin' ? macApps.browsers : undefined
	);
	// A known browser found on disk but not through the OS still counts.
	const onDisk = SUPPORTED_BROWSERS.filter( ( browser ) => known[ browser ] ).map(
		( browser ): InstalledBrowser => ( { id: browser, name: browserConfig[ browser ].name } )
	);
	const browsers = uniqueBrowsers< InstalledBrowser >( [
		...found.map( ( { id, name } ) => ( { id, name } ) ),
		...onDisk,
	] );
	for ( const { id } of browsers ) {
		if ( id in known ) {
			known[ id as SupportedBrowser ] = true;
		}
	}
	return { ...apps, ...known, browsers };
}

export async function detectInstalledAppsWithDefaultBrowser(): Promise< InstalledApps > {
	const [ apps, defaultBrowser ] = await Promise.all( [
		detectInstalledApps(),
		detectDefaultBrowser(),
	] );
	return { ...apps, defaultBrowser };
}

export const SUPPORTED_BROWSERS = [
	'chrome',
	'safari',
	'firefox',
	'edge',
	'brave',
	'arc',
	'chromium',
	'opera',
	'vivaldi',
	'zen',
	'firefox-developer',
	'librewolf',
	'duckduckgo',
	'dia',
] as const;
export type SupportedBrowser = ( typeof SUPPORTED_BROWSERS )[ number ];

// A browser Studio has no entry for, found through the OS: `app:` and its macOS bundle
// ID, its Windows StartMenuInternet key or its Linux desktop file ID.
export type AppBrowserId = `app:${ string }`;
export type BrowserPreference = SupportedBrowser | AppBrowserId;

const APP_BROWSER_ID = /^app:[\w .()+-]{1,200}$/;

export function isAppBrowserId( value: unknown ): value is AppBrowserId {
	return typeof value === 'string' && APP_BROWSER_ID.test( value );
}

export function isBrowserPreference( value: unknown ): value is BrowserPreference {
	return isAppBrowserId( value ) || ( SUPPORTED_BROWSERS as readonly unknown[] ).includes( value );
}

export interface InstalledBrowser {
	id: BrowserPreference;
	name: string;
}

export interface SystemBrowser {
	name: string;
	browser?: SupportedBrowser;
}

export const browserConfig: Record<
	SupportedBrowser,
	{
		name: string;
		macOSApp: string;
		winPath: string;
		linuxCommands: string[];
	}
> = {
	chrome: {
		name: 'Google Chrome',
		macOSApp: 'Google Chrome.app',
		winPath: 'Google/Chrome/Application/chrome.exe',
		linuxCommands: [ 'google-chrome', 'google-chrome-stable' ],
	},
	safari: {
		name: 'Safari',
		macOSApp: 'Safari.app',
		winPath: '',
		linuxCommands: [],
	},
	firefox: {
		name: 'Firefox',
		macOSApp: 'Firefox.app',
		winPath: 'Mozilla Firefox/firefox.exe',
		linuxCommands: [ 'firefox' ],
	},
	edge: {
		name: 'Microsoft Edge',
		macOSApp: 'Microsoft Edge.app',
		winPath: 'Microsoft/Edge/Application/msedge.exe',
		linuxCommands: [ 'microsoft-edge', 'microsoft-edge-stable' ],
	},
	brave: {
		name: 'Brave',
		macOSApp: 'Brave Browser.app',
		winPath: 'BraveSoftware/Brave-Browser/Application/brave.exe',
		linuxCommands: [ 'brave-browser', 'brave' ],
	},
	arc: {
		name: 'Arc',
		macOSApp: 'Arc.app',
		winPath: '',
		linuxCommands: [],
	},
	chromium: {
		name: 'Chromium',
		macOSApp: 'Chromium.app',
		winPath: 'Chromium/Application/chrome.exe',
		linuxCommands: [ 'chromium', 'chromium-browser' ],
	},
	opera: {
		name: 'Opera',
		macOSApp: 'Opera.app',
		winPath: 'Opera/launcher.exe',
		linuxCommands: [ 'opera', 'opera-stable' ],
	},
	vivaldi: {
		name: 'Vivaldi',
		macOSApp: 'Vivaldi.app',
		winPath: 'Vivaldi/Application/vivaldi.exe',
		linuxCommands: [ 'vivaldi', 'vivaldi-stable' ],
	},
	zen: {
		name: 'Zen',
		macOSApp: 'Zen.app',
		winPath: 'Zen Browser/zen.exe',
		linuxCommands: [ 'zen', 'zen-browser' ],
	},
	'firefox-developer': {
		name: 'Firefox Developer Edition',
		macOSApp: 'Firefox Developer Edition.app',
		winPath: 'Firefox Developer Edition/firefox.exe',
		linuxCommands: [ 'firefox-developer-edition', 'firefox-developer' ],
	},
	librewolf: {
		name: 'LibreWolf',
		macOSApp: 'LibreWolf.app',
		winPath: 'LibreWolf/librewolf.exe',
		linuxCommands: [ 'librewolf' ],
	},
	duckduckgo: {
		name: 'DuckDuckGo',
		macOSApp: 'DuckDuckGo.app',
		winPath: '',
		linuxCommands: [],
	},
	dia: {
		name: 'Dia',
		macOSApp: 'Dia.app',
		winPath: '',
		linuxCommands: [],
	},
};

// A browser's name, from the browsers found when it's among them.
export function getBrowserName(
	browser: BrowserPreference,
	installed: InstalledBrowser[] = []
): string {
	const found = installed.find( ( { id } ) => id === browser );
	if ( found ) {
		return found.name;
	}
	return isAppBrowserId( browser ) ? browser.slice( 'app:'.length ) : browserConfig[ browser ].name;
}

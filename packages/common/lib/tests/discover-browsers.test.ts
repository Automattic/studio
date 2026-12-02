/**
 * @vitest-environment node
 */
import {
	fromMacApps,
	parseDesktopEntry,
	parseWindowsBrowsers,
	splitExec,
} from '../user-settings/discover-browsers';
import { parseMacApps } from '../user-settings/mac-apps';

describe( 'macOS', () => {
	it( 'keeps Studio’s own key for a browser it knows, by app name', () => {
		expect(
			fromMacApps( [
				{
					bundleId: 'com.google.Chrome',
					name: 'Google Chrome',
					path: '/Applications/Google Chrome.app',
				},
				{ bundleId: 'org.example.orbit', name: 'Orbit', path: '/Users/me/Applications/Orbit.app' },
			] )
		).toEqual( [
			{
				id: 'chrome',
				name: 'Google Chrome',
				launch: { file: 'open', args: [ '-b', 'com.google.Chrome' ] },
			},
			{
				id: 'app:org.example.orbit',
				name: 'Orbit',
				launch: { file: 'open', args: [ '-b', 'org.example.orbit' ] },
			},
		] );
	} );

	it( 'drops test browsers kept in caches and apps inside other apps', () => {
		const output = JSON.stringify( {
			apps: [],
			browsers: [
				{ bundleId: 'com.apple.Safari', name: 'Safari', path: '/Applications/Safari.app' },
				{
					bundleId: 'com.google.chrome.for.testing',
					name: 'Google Chrome for Testing',
					path: '/Users/me/Library/Caches/ms-playwright/chromium/Google Chrome for Testing.app',
				},
				{
					bundleId: 'com.example.helper',
					name: 'Helper',
					path: '/Applications/Tool.app/Contents/Helpers/Helper.app',
				},
			],
		} );
		expect( parseMacApps( output ).browsers.map( ( app ) => app.bundleId ) ).toEqual( [
			'com.apple.Safari',
		] );
	} );
} );

describe( 'Windows', () => {
	const output = [
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome',
		'    (Default)    REG_SZ    Google Chrome',
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\shell\\open\\command',
		'    (Default)    REG_SZ    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Orbit.ABC123',
		'    (Standard)    REG_SZ    Orbit Browser',
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Orbit.ABC123\\shell\\open\\command',
		'    (Standard)    REG_SZ    C:\\Users\\Me\\AppData\\Local\\Orbit\\orbit.exe --flag',
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\IEXPLORE.EXE',
		'    (Default)    REG_SZ    @C:\\Windows\\ie.dll,-1',
		'',
		'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\IEXPLORE.EXE\\shell\\open\\command',
		'    (Default)    REG_SZ    "C:\\Program Files\\Internet Explorer\\iexplore.exe"',
	].join( '\r\n' );

	it( 'reads every registered browser, in any display language', () => {
		expect( parseWindowsBrowsers( output ) ).toEqual( [
			{
				id: 'chrome',
				name: 'Google Chrome',
				launch: { file: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: [] },
			},
			{
				id: 'app:Orbit.ABC123',
				name: 'Orbit Browser',
				launch: { file: 'C:\\Users\\Me\\AppData\\Local\\Orbit\\orbit.exe', args: [] },
			},
			{
				id: 'app:IEXPLORE.EXE',
				name: 'IEXPLORE.EXE',
				launch: { file: 'C:\\Program Files\\Internet Explorer\\iexplore.exe', args: [] },
			},
		] );
	} );
} );

describe( 'Linux', () => {
	const resolve = ( command: string ) => `/usr/bin/${ command }`;

	it( 'reads a desktop entry that opens https links', () => {
		const entry = [
			'[Desktop Entry]',
			'Type=Application',
			'Name=Orbit',
			'Exec=orbit --new-window %U',
			'MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;',
			'',
			'[Desktop Action private]',
			'Name=Private window',
		].join( '\n' );
		expect( parseDesktopEntry( 'orbit.desktop', entry, resolve ) ).toEqual( {
			id: 'app:orbit.desktop',
			name: 'Orbit',
			launch: { file: '/usr/bin/orbit', args: [ '--new-window' ] },
		} );
	} );

	it( 'keeps Studio’s own key for a browser it knows', () => {
		const entry = [
			'[Desktop Entry]',
			'Type=Application',
			'Name=Firefox Web Browser',
			'Exec=firefox %u',
			'MimeType=x-scheme-handler/https;',
		].join( '\n' );
		expect( parseDesktopEntry( 'firefox.desktop', entry, resolve )?.id ).toBe( 'firefox' );
	} );

	it( 'skips hidden entries and apps that don’t open https links', () => {
		const hidden =
			'[Desktop Entry]\nType=Application\nName=A\nExec=a\nNoDisplay=true\nMimeType=x-scheme-handler/https;';
		const editor = '[Desktop Entry]\nType=Application\nName=B\nExec=b %F\nMimeType=text/plain;';
		expect( parseDesktopEntry( 'a.desktop', hidden, resolve ) ).toBeNull();
		expect( parseDesktopEntry( 'b.desktop', editor, resolve ) ).toBeNull();
	} );

	it( 'splits quoted Exec arguments and drops field codes', () => {
		expect( splitExec( '"/opt/My Browser/browser" --profile "a b" %u' ) ).toEqual( [
			'/opt/My Browser/browser',
			'--profile',
			'a b',
		] );
	} );
} );

import { expect, it } from 'vitest';
import { appleTerminal } from './apple-terminal';
import {
	bytes,
	ITERM_PREFERENCES,
	TERMINAL_PREFERENCES,
	TERMINAL_UNSET_PREFERENCES,
} from './fixtures';
import { ghostty } from './ghostty';
import { readTerminalLook, type LookSourceHost, type TerminalLookSource } from './index';
import { iterm } from './iterm';
import { kitty } from './kitty';
import { rex } from './rex';
import { windowsTerminal } from './windows-terminal';

const HOME = '/Users/me';

// A computer with only these files and macOS preferences (`domain key`).
function fakeHost( {
	files = {},
	preferences = {},
	platform = 'darwin',
	env = {},
}: {
	files?: Record< string, string | Uint8Array >;
	preferences?: Record< string, string >;
	platform?: NodeJS.Platform;
	env?: Record< string, string >;
} = {} ) {
	const reads: string[] = [];
	const read = ( file: string ) => {
		reads.push( file );
		return files[ file ];
	};
	const host: LookSourceHost = {
		platform,
		home: HOME,
		env,
		readText: async ( file ) => {
			const content = read( file );
			return typeof content === 'string' ? content : undefined;
		},
		readBytes: async ( file ) => {
			const content = read( file );
			return typeof content === 'string' ? new TextEncoder().encode( content ) : content;
		},
		readPreference: async ( domain, key ) => {
			const value = preferences[ `${ domain } ${ key }` ];
			return value === undefined ? undefined : `${ value }\n`;
		},
	};
	return { host, reads };
}

const rexColors = ( background: string ) => ( {
	background,
	foreground: '#e6edf3',
	cursor: '#2f81f7',
	cursorText: '#eff8ff',
	selectionBackground: '#e6edf3',
	selectionForeground: '#0d1117',
	ansi: Array.from( { length: 16 }, ( _, index ) => `#0000${ index.toString( 16 ) }0` ),
} );

const rexThemes = [
	{ id: 'night', source: rexColors( '#0d1117' ) },
	{ id: 'day', source: rexColors( '#ffffff' ) },
	{ id: 'broken', source: { ...rexColors( '#000000' ), foreground: 'rgb(1 2 3)' } },
];

const REX_THEMES_FILE =
	'/Applications/Rex.app/Contents/Resources/SuperUI_SuperDesignTokens.bundle/Contents/Resources/themes.json';

const readRex = ( settings: Record< string, string >, themes?: unknown ) =>
	rex.read(
		fakeHost( {
			preferences: Object.fromEntries(
				Object.entries( settings ).map( ( [ key, value ] ) => [
					`com.superlogical.rex Workspace.${ key }`,
					value,
				] )
			),
			files: themes === undefined ? {} : { [ REX_THEMES_FILE ]: JSON.stringify( themes ) },
		} ).host
	);

it( 'reads the font and the light and dark themes picked in Rex', async () => {
	const look = await readRex(
		{
			terminalFontName: 'JetBrainsMono Nerd Font Mono',
			terminalFontPointSize: '13',
			lightThemeID: 'day',
			darkThemeID: 'night',
		},
		rexThemes
	);

	expect( look ).toMatchObject( {
		source: 'Rex',
		fontFamily: 'JetBrainsMono Nerd Font Mono',
		fontSize: 13,
		light: { background: '#ffffff' },
		dark: { background: '#0d1117', ansi: expect.arrayContaining( [ '#0000f0' ] ) },
	} );
	expect( look?.dark?.ansi ).toHaveLength( 16 );
} );

it( 'keeps what it can read of Rex and leaves out a theme that is not plain colors', async () => {
	const look = await readRex(
		{
			terminalFontName: 'Menlo',
			terminalFontPointSize: '900',
			darkThemeID: 'broken',
			lightThemeID: 'gone',
		},
		rexThemes
	);

	expect( look ).toEqual( {
		source: 'Rex',
		fontFamily: 'Menlo',
		fontSize: undefined,
		light: undefined,
		dark: undefined,
	} );
} );

it( 'has no Rex look where the app is not set up or its files changed shape', async () => {
	expect( await readRex( {}, rexThemes ) ).toBeNull();
	expect( await readRex( { darkThemeID: 'night' } ) ).toBeNull();
	expect( await readRex( { darkThemeID: 'night' }, { themes: rexThemes } ) ).toBeNull();
} );

const GHOSTTY_FOLDER = `${ HOME }/.config/ghostty`;

const ghosttyHost = ( config: string, themes: Record< string, string > = {} ) =>
	fakeHost( {
		files: {
			[ `${ GHOSTTY_FOLDER }/config` ]: config,
			...Object.fromEntries(
				Object.entries( themes ).map( ( [ name, text ] ) => [
					`${ GHOSTTY_FOLDER }/themes/${ name }`,
					text,
				] )
			),
		},
	} );

it( 'reads a Ghostty config: its font, its light and dark themes, and the colors it sets itself', async () => {
	const look = await ghostty.read(
		ghosttyHost(
			[
				'# My config',
				'font-family = "Berkeley Mono"',
				'font-family = Symbols Nerd Font',
				'font-size = 14',
				'theme = light:Paper,dark:Ink',
				'cursor-color = 2F81F7',
				'palette = 1=#ff0000',
				'palette = 200=#123456',
			].join( '\n' ),
			{
				Paper:
					'background = #ffffff\nforeground = #111111\npalette = 0=#000000\npalette = 1=#aa0000',
				Ink: 'background = 0d1117\nforeground = e6edf3',
			}
		).host
	);

	expect( look ).toMatchObject( {
		source: 'Ghostty',
		fontFamily: 'Berkeley Mono',
		fontSize: 14,
		light: { background: '#ffffff', foreground: '#111111', cursor: '#2f81f7' },
		dark: { background: '#0d1117', foreground: '#e6edf3', cursor: '#2f81f7' },
	} );
	expect( look?.light?.ansi.slice( 0, 2 ) ).toEqual( [ '#000000', '#ff0000' ] );
	expect( look?.dark?.ansi ).toEqual( [ undefined, '#ff0000' ] );
} );

it( 'uses one Ghostty theme for both schemes, also one the app ships', async () => {
	const own = await ghostty.read(
		ghosttyHost( 'theme = Ink', { Ink: 'background = #0d1117' } ).host
	);
	expect( own ).toMatchObject( {
		light: { background: '#0d1117' },
		dark: { background: '#0d1117' },
	} );

	const shipped = await ghostty.read(
		fakeHost( {
			files: {
				[ `${ GHOSTTY_FOLDER }/config` ]: 'theme = Dracula',
				'/Applications/Ghostty.app/Contents/Resources/ghostty/themes/Dracula':
					'background = #282a36',
			},
		} ).host
	);
	expect( shipped?.dark ).toMatchObject( { background: '#282a36' } );
} );

it( 'reads no Ghostty theme from a path', async () => {
	const { host, reads } = ghosttyHost( 'theme = ../../etc/passwd\nfont-size = 12' );

	expect( await ghostty.read( host ) ).toEqual( {
		source: 'Ghostty',
		fontFamily: undefined,
		fontSize: 12,
		light: undefined,
		dark: undefined,
	} );
	expect( reads.filter( ( file ) => file.includes( 'passwd' ) ) ).toEqual( [] );
} );

it( 'has no Ghostty look without a config that sets font or colors', async () => {
	expect( await ghostty.read( fakeHost().host ) ).toBeNull();
	expect(
		await ghostty.read( ghosttyHost( 'window-padding-x = 8\nkeybind = ctrl+a=select_all' ).host )
	).toBeNull();
} );

const KITTY_FOLDER = `${ HOME }/.config/kitty`;

const readKitty = ( files: Record< string, string > ) =>
	kitty.read(
		fakeHost( {
			files: Object.fromEntries(
				Object.entries( files ).map( ( [ name, text ] ) => [ `${ KITTY_FOLDER }/${ name }`, text ] )
			),
		} ).host
	);

it( 'reads a kitty config with the files it includes, the last setting winning', async () => {
	const look = await readKitty( {
		'kitty.conf': [
			'# My config',
			'font_family      family="Fira Code"',
			'font_size 12.5',
			'background #000000',
			'include themes/mine.conf',
			'color1 #f00',
			'cursor none',
			'map ctrl+a select_all',
		].join( '\n' ),
		'themes/mine.conf': 'background #1E1E2E\nforeground #cdd6f4\ncolor1 #aa0000\ncolor4 #89b4fa',
	} );

	expect( look ).toMatchObject( {
		source: 'kitty',
		fontFamily: 'Fira Code',
		fontSize: 12.5,
		dark: { background: '#1e1e2e', foreground: '#cdd6f4' },
		light: { background: '#1e1e2e', foreground: '#cdd6f4' },
	} );
	expect( look?.dark?.cursor ).toBeUndefined();
	expect( look?.dark?.ansi[ 1 ] ).toBe( '#ff0000' );
	expect( look?.dark?.ansi[ 4 ] ).toBe( '#89b4fa' );
} );

it( "puts kitty's theme for each scheme over the config's colors", async () => {
	const look = await readKitty( {
		'kitty.conf': 'font_family monospace\nbackground #222222\nforeground #dddddd',
		'dark-theme.auto.conf': 'background #000000',
		'light-theme.auto.conf': 'background #ffffff\nforeground #111111',
	} );

	expect( look?.fontFamily ).toBeUndefined();
	expect( look?.dark ).toMatchObject( { background: '#000000', foreground: '#dddddd' } );
	expect( look?.light ).toMatchObject( { background: '#ffffff', foreground: '#111111' } );
} );

it( 'reads the kitty folder its environment names, and an included file under the home folder', async () => {
	const look = await kitty.read(
		fakeHost( {
			platform: 'linux',
			env: { KITTY_CONFIG_DIRECTORY: '/etc/my-kitty' },
			files: {
				'/etc/my-kitty/kitty.conf': 'include ~/themes/night.conf',
				[ `${ HOME }/themes/night.conf` ]: 'background #101010',
				[ `${ KITTY_FOLDER }/kitty.conf` ]: 'background #ffffff',
			},
		} ).host
	);

	expect( look?.dark ).toMatchObject( { background: '#101010' } );
} );

it( 'has no kitty look without a config that sets font or colors, and stops at a config that includes itself', async () => {
	expect( await readKitty( {} ) ).toBeNull();
	expect( await readKitty( { 'kitty.conf': 'map ctrl+alt+p kitten pass.py' } ) ).toBeNull();
	expect( await readKitty( { 'kitty.conf': 'include kitty.conf\nfont_size 11' } ) ).toMatchObject( {
		fontSize: 11,
	} );
} );

const ITERM_FILE = `${ HOME }/Library/Preferences/com.googlecode.iterm2.plist`;
const TERMINAL_FILE = `${ HOME }/Library/Preferences/com.apple.Terminal.plist`;

it( 'reads the default iTerm profile: its font, and its light and dark colors', async () => {
	const look = await iterm.read(
		fakeHost( { files: { [ ITERM_FILE ]: bytes( ITERM_PREFERENCES ) } } ).host
	);

	expect( look ).toMatchObject( {
		source: 'iTerm',
		fontFamily: 'JetBrainsMono-Regular',
		fontSize: 13,
		dark: { background: '#000000', foreground: '#cccccc', cursor: '#0080ff' },
		light: { background: '#ffffff', foreground: '#333333', cursor: '#0080ff' },
	} );
	expect( look?.dark?.ansi[ 1 ] ).toBe( '#ff6666' );
	expect( look?.light?.ansi[ 1 ] ).toBe( '#990000' );
	expect( look?.dark?.selectionBackground ).toBeUndefined();
} );

it( "reads Terminal.app's default profile: its font and the colors it sets", async () => {
	const look = await appleTerminal.read(
		fakeHost( { files: { [ TERMINAL_FILE ]: bytes( TERMINAL_PREFERENCES ) } } ).host
	);

	expect( look ).toMatchObject( {
		source: 'Terminal',
		fontFamily: 'Menlo-Regular',
		fontSize: 14,
		dark: { background: '#0080ff', foreground: '#ffffff', selectionBackground: '#336699' },
	} );
	expect( look?.light ).toEqual( look?.dark );
	// A color the profile leaves to the system, and one that can't be read.
	expect( look?.dark?.cursor ).toBeUndefined();
	expect( look?.dark?.ansi[ 2 ] ).toBeUndefined();
	expect( look?.dark?.ansi[ 1 ] ).toBe( '#ff0000' );
	expect( look?.dark?.ansi[ 12 ] ).toBe( '#0000ff' );
} );

it( 'has no Terminal.app look for the profile it starts with, whose font nobody chose', async () => {
	expect(
		await appleTerminal.read(
			fakeHost( { files: { [ TERMINAL_FILE ]: bytes( TERMINAL_UNSET_PREFERENCES ) } } ).host
		)
	).toBeNull();
} );

it( 'has no iTerm or Terminal.app look without a settings file it can read', async () => {
	const missing = fakeHost().host;
	const broken = fakeHost( {
		files: { [ ITERM_FILE ]: 'not a property list', [ TERMINAL_FILE ]: 'not a property list' },
	} ).host;

	expect( await iterm.read( missing ) ).toBeNull();
	expect( await iterm.read( broken ) ).toBeNull();
	expect( await appleTerminal.read( missing ) ).toBeNull();
	expect( await appleTerminal.read( broken ) ).toBeNull();
} );

const LOCAL_APP_DATA = 'C:\\Users\\me\\AppData\\Local';
const WINDOWS_TERMINAL_FILE = `${ LOCAL_APP_DATA }/Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState/settings.json`;

const readWindowsTerminal = ( settings: unknown, file = WINDOWS_TERMINAL_FILE ) =>
	windowsTerminal.read(
		fakeHost( {
			platform: 'win32',
			env: { LOCALAPPDATA: LOCAL_APP_DATA },
			files: { [ file ]: typeof settings === 'string' ? settings : JSON.stringify( settings ) },
		} ).host
	);

it( 'reads the default Windows Terminal profile: its font, its scheme for light and dark, and the colors it sets itself', async () => {
	const look = await readWindowsTerminal( `\uFEFF{
		// Comments and a comma after the last item are fine in this file.
		"defaultProfile": "{2222}",
		"profiles": {
			"defaults": { "font": { "face": "Fira Code, Consolas", "size": 11 }, "colorScheme": "Vintage" },
			"list": [
				{ "guid": "{1111}", "name": "Other", "background": "#ff0000" },
				{
					"guid": "{2222}",
					"name": "PowerShell // not a comment",
					"font": { "size": 12 },
					"colorScheme": { "light": "Mine", "dark": "One Half Dark" },
					"cursorColor": "#ABC", /* a short color */
				},
			],
		},
		"schemes": [ { "name": "Mine", "background": "#FFFFFF", "foreground": "#111111", "red": "#AA0000" } ],
	}` );

	expect( look ).toMatchObject( {
		source: 'Windows Terminal',
		fontFamily: 'Fira Code',
		fontSize: 12,
	} );
	expect( look?.light ).toEqual( {
		background: '#ffffff',
		foreground: '#111111',
		cursor: '#aabbcc',
		selectionBackground: undefined,
		ansi: [ undefined, '#aa0000', ...Array.from( { length: 14 }, () => undefined ) ],
	} );
	expect( look?.dark ).toMatchObject( {
		background: '#282c34',
		foreground: '#dcdfe4',
		cursor: '#aabbcc',
	} );
	expect( look?.dark?.ansi ).toHaveLength( 16 );
	expect( look?.dark?.ansi.slice( 0, 2 ) ).toEqual( [ '#282c34', '#e06c75' ] );
} );

it( 'uses one Windows Terminal scheme for both color schemes, also with the font keys of older settings', async () => {
	const look = await readWindowsTerminal( {
		defaultProfile: 'Mine',
		profiles: [ { name: 'Mine', fontFace: 'Consolas', fontSize: 10, colorScheme: 'Campbell' } ],
	} );

	expect( look ).toMatchObject( { fontFamily: 'Consolas', fontSize: 10 } );
	expect( look?.dark ).toMatchObject( { background: '#0c0c0c', foreground: '#cccccc' } );
	expect( look?.dark?.selectionBackground ).toBeUndefined();
	expect( look?.light ).toEqual( look?.dark );
} );

it( 'finds the Windows Terminal settings of each kind of install', async () => {
	const settings = { profiles: { defaults: { colorScheme: 'Tango Light' } } };
	const tango = { light: { background: '#ffffff' } };

	expect(
		await readWindowsTerminal(
			settings,
			`${ LOCAL_APP_DATA }/Packages/Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe/LocalState/settings.json`
		)
	).toMatchObject( tango );
	expect(
		await readWindowsTerminal(
			settings,
			`${ LOCAL_APP_DATA }/Microsoft/Windows Terminal/settings.json`
		)
	).toMatchObject( tango );
	expect(
		await windowsTerminal.read(
			fakeHost( {
				platform: 'win32',
				files: {
					[ `${ HOME }/AppData/Local/Microsoft/Windows Terminal/settings.json` ]:
						JSON.stringify( settings ),
				},
			} ).host
		)
	).toMatchObject( tango );
} );

it( 'has no Windows Terminal look for settings nobody changed, a scheme it does not know, or a file that is not settings', async () => {
	const untouched = {
		defaultProfile: '{61c5}',
		profiles: {
			defaults: {},
			list: [ { guid: '{61c5}', name: 'Windows PowerShell', hidden: false } ],
		},
		schemes: [],
	};

	expect( await readWindowsTerminal( untouched ) ).toBeNull();
	expect(
		await readWindowsTerminal( { profiles: { defaults: { colorScheme: 'Nobody Made This' } } } )
	).toBeNull();
	expect( await readWindowsTerminal( '{ "profiles": ' ) ).toBeNull();
	expect( await readWindowsTerminal( '[ 1, 2 ]' ) ).toBeNull();
	expect( await windowsTerminal.read( fakeHost( { platform: 'win32' } ).host ) ).toBeNull();
} );

it( 'reads the settings of Windows Terminal on Windows only', async () => {
	const { host, reads } = fakeHost( {
		env: { LOCALAPPDATA: LOCAL_APP_DATA },
		files: {
			[ WINDOWS_TERMINAL_FILE ]: JSON.stringify( { profiles: { defaults: { fontSize: 14 } } } ),
		},
	} );

	expect( await windowsTerminal.read( host ) ).toBeNull();
	expect( reads ).toEqual( [] );
} );

it( 'reads the settings of macOS apps on macOS only', async () => {
	const { host } = fakeHost( {
		platform: 'linux',
		preferences: { 'com.superlogical.rex Workspace.terminalFontName': 'Menlo' },
		files: {
			[ ITERM_FILE ]: bytes( ITERM_PREFERENCES ),
			[ TERMINAL_FILE ]: bytes( TERMINAL_PREFERENCES ),
		},
	} );

	expect( await rex.read( host ) ).toBeNull();
	expect( await iterm.read( host ) ).toBeNull();
	expect( await appleTerminal.read( host ) ).toBeNull();
} );

const source = (
	id: string,
	look: { fontFamily: string; fontSize?: number } | null,
	asked: string[] = []
): TerminalLookSource => ( {
	id,
	read: async () => {
		asked.push( id );
		return look && { source: id, ...look };
	},
} );

it( 'takes the look of the first source that has one, the chosen terminal app first', async () => {
	const asked: string[] = [];
	const sources = [
		source( 'one', null, asked ),
		{
			id: 'broken',
			read: async () => {
				throw new Error( 'unreadable' );
			},
		},
		source( 'two', { fontFamily: 'Menlo' }, asked ),
		source( 'three', { fontFamily: 'Monaco' }, asked ),
	];
	const { host } = fakeHost();

	expect( await readTerminalLook( host, undefined, sources ) ).toMatchObject( { source: 'two' } );
	expect( asked ).toEqual( [ 'one', 'two' ] );
	expect( await readTerminalLook( host, 'three', sources ) ).toMatchObject( { source: 'three' } );
	expect( await readTerminalLook( host, 'one', [ sources[ 0 ] ] ) ).toBeNull();
} );

it( "gives a source's font size in pixels: its points on macOS, larger elsewhere", async () => {
	const sources = [ source( 'one', { fontFamily: 'Menlo', fontSize: 12 } ) ];

	expect( await readTerminalLook( fakeHost().host, undefined, sources ) ).toMatchObject( {
		fontSize: 12,
	} );
	expect(
		await readTerminalLook( fakeHost( { platform: 'linux' } ).host, undefined, sources )
	).toMatchObject( { fontSize: 16 } );
} );

it( 'knows no terminal app outside its sources: nothing set up gives no look', async () => {
	expect( await readTerminalLook( fakeHost().host ) ).toBeNull();
	expect( await readTerminalLook( fakeHost( { platform: 'win32' } ).host, 'rex' ) ).toBeNull();
} );

import { fontSizeOf, hasColors, isRecord, join, lookOrNull, toHex } from './shared';
import type { LookSourceHost, TerminalLookSource } from './source';
import type { TerminalColors } from '../types';

const NAMED_COLORS = {
	background: 'background',
	foreground: 'foreground',
	cursorColor: 'cursor',
	selectionBackground: 'selectionBackground',
} as const;

const ANSI_COLORS = [
	'black',
	'red',
	'green',
	'yellow',
	'blue',
	'purple',
	'cyan',
	'white',
	'brightBlack',
	'brightRed',
	'brightGreen',
	'brightYellow',
	'brightBlue',
	'brightPurple',
	'brightCyan',
	'brightWhite',
];

const SCHEME_KEYS = [ ...Object.keys( NAMED_COLORS ), ...ANSI_COLORS ];

// The schemes the app ships, which a settings file names but doesn't hold: the colors of
// `SCHEME_KEYS` in order, from the `defaults.json` of Windows Terminal 1.25.
const SHIPPED_SCHEMES: Record< string, string > = {
	Campbell:
		'0c0c0c cccccc ffffff - 0c0c0c c50f1f 13a10e c19c00 0037da 881798 3a96dd cccccc 767676 e74856 16c60c f9f1a5 3b78ff b4009e 61d6d6 f2f2f2',
	'Campbell Powershell':
		'012456 cccccc ffffff - 0c0c0c c50f1f 13a10e c19c00 0037da 881798 3a96dd cccccc 767676 e74856 16c60c f9f1a5 3b78ff b4009e 61d6d6 f2f2f2',
	CGA: '000000 aaaaaa 00aa00 ffffff 000000 aa0000 00aa00 aa5500 0000aa aa00aa 00aaaa aaaaaa 555555 ff5555 55ff55 ffff55 5555ff ff55ff 55ffff ffffff',
	'Dark+':
		'1e1e1e cccccc 808080 ffffff 000000 cd3131 0dbc79 e5e510 2472c8 bc3fbc 11a8cd e5e5e5 666666 f14c4c 23d18b f5f543 3b8eea d670d6 29b8db e5e5e5',
	Dimidium:
		'141414 bab7b6 37e57b 8db8e5 000000 cf494c 60b442 db9c11 0575d8 af5ed2 1db6bb bab7b6 817e7e ff643b 37e57b fccd1a 688dfd ed6fe9 32e0fb dee3e4',
	'IBM 5153':
		'000000 aaaaaa 00aa00 ffffff 000000 aa0000 00aa00 c47e00 0000aa aa00aa 00aaaa aaaaaa 555555 ff5555 55ff55 ffff55 5555ff ff55ff 55ffff ffffff',
	'One Half Dark':
		'282c34 dcdfe4 ffffff - 282c34 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 dcdfe4 5a6374 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 dcdfe4',
	'One Half Light':
		'fafafa 383a42 4f525d 383a42 383a42 e45649 50a14f c18301 0184bc a626a4 0997b3 fafafa 4f525d df6c75 98c379 e4c07a 61afef c577dd 56b5c1 ffffff',
	Ottosson:
		'000000 bebebe ffffff 92a4fd 000000 be2c21 3fae3a be9a4a 204dbe bb54be 00a7b2 bebebe 808080 ff3e30 58ea51 ffc944 2f6aff fc74ff 00e1f0 ffffff',
	'Solarized Dark':
		'002b36 839496 ffffff - 002b36 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 073642 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3',
	'Solarized Light':
		'fdf6e3 657b83 002b36 2c4d57 002b36 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 073642 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3',
	'Tango Dark':
		'000000 d3d7cf ffffff - 000000 cc0000 4e9a06 c4a000 3465a4 75507b 06989a d3d7cf 555753 ef2929 8ae234 fce94f 729fcf ad7fa8 34e2e2 eeeeec',
	'Tango Light':
		'ffffff 555753 000000 141414 000000 cc0000 4e9a06 c4a000 3465a4 75507b 06989a d3d7cf 555753 ef2929 8ae234 fce94f 729fcf ad7fa8 34e2e2 eeeeec',
	Vintage:
		'000000 c0c0c0 ffffff - 000000 800000 008000 808000 000080 800080 008080 c0c0c0 808080 ff0000 00ff00 ffff00 0000ff ff00ff 00ffff ffffff',
	'VSCode Dark Modern':
		'1f1f1f cccccc ffffff 264f78 000000 cd3131 0dbc79 e5e510 2472c8 bc3fbc 11a8cd e5e5e5 666666 f14c4c 23d18b f5f543 3b8eea d670d6 29b8db e5e5e5',
	'VSCode Light Modern':
		'ffffff 3b3b3b 000000 add6ff 000000 cd3131 00bc00 949800 0451a5 bc05bc 0598bc 555555 666666 cd3131 14ce14 b5ba00 0451a5 bc05bc 0598bc a5a5a5',
};

type Settings = Record< string, unknown >;

const recordOf = ( value: unknown ): Settings => ( isRecord( value ) ? value : {} );

const colorOf = ( value: unknown ) => ( typeof value === 'string' ? toHex( value ) : undefined );

// The settings file is JSON that also takes comments and a comma after the last item.
function parseSettings( text: string ): Settings {
	const keepText = ( match: string ) => ( match.startsWith( '"' ) ? match : '' );
	try {
		return recordOf(
			JSON.parse(
				text
					.replace( /^\uFEFF/, '' )
					.replace( /"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, keepText )
					.replace( /"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, keepText )
			)
		);
	} catch {
		return {};
	}
}

// The profile a new tab opens with, over the defaults that all profiles share.
function defaultProfile( settings: Settings ): Settings {
	const { profiles, defaultProfile: chosen } = settings;
	const list = Array.isArray( profiles ) ? profiles : recordOf( profiles ).list;
	const defaults = recordOf( recordOf( profiles ).defaults );
	const profile = recordOf(
		( Array.isArray( list ) ? list : [] )
			.filter( isRecord )
			.find( ( entry ) => chosen && ( entry.guid === chosen || entry.name === chosen ) )
	);
	return {
		...defaults,
		...profile,
		font: { ...recordOf( defaults.font ), ...recordOf( profile.font ) },
	};
}

function schemeNamed( settings: Settings, name: unknown ): Settings {
	if ( typeof name !== 'string' ) {
		return {};
	}
	const own = ( Array.isArray( settings.schemes ) ? settings.schemes : [] )
		.filter( isRecord )
		.find( ( scheme ) => scheme.name === name );
	const shipped = SHIPPED_SCHEMES[ name ]?.split( ' ' ) ?? [];
	return (
		own ?? Object.fromEntries( SCHEME_KEYS.map( ( key, index ) => [ key, shipped[ index ] ] ) )
	);
}

const settingsFiles = ( host: LookSourceHost ) =>
	[
		'Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState',
		'Packages/Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe/LocalState',
		'Microsoft/Windows Terminal',
	].map( ( folder ) =>
		join( host.env.LOCALAPPDATA || join( host.home, 'AppData/Local' ), folder, 'settings.json' )
	);

/**
 * Windows Terminal: the font and color scheme of the default profile in `settings.json`, with the
 * colors the profile sets over its scheme. A scheme can differ between light and dark.
 */
export const windowsTerminal: TerminalLookSource = {
	// The system's terminal app, which is what "Terminal" means in the setting on each platform.
	id: 'terminal',
	async read( host ) {
		if ( host.platform !== 'win32' ) {
			return null;
		}
		const files = await Promise.all(
			settingsFiles( host ).map( ( file ) => host.readText( file ) )
		);
		const text = files.find( ( file ) => file !== undefined );
		if ( text === undefined ) {
			return null;
		}
		const settings = parseSettings( text );
		const profile = defaultProfile( settings );
		const font = recordOf( profile.font );
		const colorsOf = ( scheme: 'light' | 'dark' ) => {
			const chosen = profile.colorScheme;
			const values = schemeNamed( settings, isRecord( chosen ) ? chosen[ scheme ] : chosen );
			const colors: TerminalColors = {
				ansi: ANSI_COLORS.map( ( key ) => colorOf( values[ key ] ) ),
			};
			for ( const [ key, name ] of Object.entries( NAMED_COLORS ) ) {
				colors[ name ] = colorOf( profile[ key ] ) ?? colorOf( values[ key ] );
			}
			return hasColors( colors ) ? colors : undefined;
		};
		const face = font.face ?? profile.fontFace;
		return lookOrNull( {
			source: 'Windows Terminal',
			// A face can be a list, where the app takes the first font it finds.
			fontFamily: ( typeof face === 'string' && face.split( ',' )[ 0 ].trim() ) || undefined,
			fontSize: fontSizeOf( font.size ?? profile.fontSize ),
			light: colorsOf( 'light' ),
			dark: colorsOf( 'dark' ),
		} );
	},
};

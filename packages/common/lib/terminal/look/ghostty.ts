import { applicationFolders, fontSizeOf, hasColors, join, lookOrNull, toHex } from './shared';
import type { LookSourceHost, TerminalLookSource } from './source';
import type { TerminalColors, TerminalLook } from '../types';

const GHOSTTY_COLORS = {
	background: 'background',
	foreground: 'foreground',
	'cursor-color': 'cursor',
	'cursor-text': 'cursorText',
	'selection-background': 'selectionBackground',
	'selection-foreground': 'selectionForeground',
} as const;

// Ghostty's config and theme files: `key = value` lines, where a key can come more than once.
function parseGhosttyConfig( text: string ): [ string, string ][] {
	return text.split( /\r?\n/ ).flatMap( ( line ): [ string, string ][] => {
		const match = /^\s*([a-z0-9-]+)\s*=\s*(.*?)\s*$/.exec( line );
		return match ? [ [ match[ 1 ], match[ 2 ].replace( /^"(.*)"$/, '$1' ) ] ] : [];
	} );
}

function applyGhosttyColors( colors: TerminalColors, entries: [ string, string ][] ) {
	for ( const [ key, value ] of entries ) {
		if ( key === 'palette' ) {
			const [ index, color ] = value.split( '=' );
			const hex = toHex( color?.trim() ?? '' );
			if ( hex && /^\d+$/.test( index.trim() ) && Number( index ) < 16 ) {
				colors.ansi[ Number( index ) ] = hex;
			}
		} else if ( key in GHOSTTY_COLORS ) {
			const hex = toHex( value );
			if ( hex ) {
				colors[ GHOSTTY_COLORS[ key as keyof typeof GHOSTTY_COLORS ] ] = hex;
			}
		}
	}
}

// The app reads its config from both places, the macOS one last.
const configFolders = ( host: LookSourceHost ) => [
	join( host.env.XDG_CONFIG_HOME || join( host.home, '.config' ), 'ghostty' ),
	...( host.platform === 'darwin'
		? [ join( host.home, 'Library/Application Support/com.mitchellh.ghostty' ) ]
		: [] ),
];

// A theme by name: the person's own, then the ones the app ships.
async function readTheme( host: LookSourceHost, name: string ) {
	for ( const folder of [
		...configFolders( host ).map( ( folder ) => join( folder, 'themes' ) ),
		...applicationFolders( host ).map( ( apps ) =>
			join( apps, 'Ghostty.app/Contents/Resources/ghostty/themes' )
		),
		'/usr/share/ghostty/themes',
	] ) {
		const text = await host.readText( join( folder, name ) );
		if ( text ) {
			return text;
		}
	}
	return undefined;
}

/**
 * Ghostty: the font and colors of its config, with the theme it names (one, or `light:…,dark:…`)
 * under the colors it sets itself.
 */
export const ghostty: TerminalLookSource = {
	id: 'ghostty',
	async read( host ) {
		const files = await Promise.all(
			configFolders( host ).flatMap( ( folder ) =>
				[ 'config', 'config.ghostty' ].map( ( name ) => host.readText( join( folder, name ) ) )
			)
		);
		const text = files.filter( Boolean ).join( '\n' );
		if ( ! text ) {
			return null;
		}
		const entries = parseGhosttyConfig( text );
		const last = ( key: string ) => entries.filter( ( [ name ] ) => name === key ).at( -1 )?.[ 1 ];
		const theme = last( 'theme' );
		const themes = Object.fromEntries(
			( theme ?? '' ).split( ',' ).map( ( part ) => {
				const [ scheme, ...name ] = part.split( ':' );
				return name.length ? [ scheme.trim(), name.join( ':' ).trim() ] : [ 'both', scheme.trim() ];
			} )
		);
		const colorsOf = async ( scheme: 'light' | 'dark' ) => {
			const colors: TerminalColors = { ansi: [] };
			const name = themes[ scheme ] ?? themes.both;
			// A theme is a name, never a path.
			if ( name && ! /[\\/]|^\.+$/.test( name ) ) {
				applyGhosttyColors( colors, parseGhosttyConfig( ( await readTheme( host, name ) ) ?? '' ) );
			}
			applyGhosttyColors( colors, entries );
			return hasColors( colors ) ? colors : undefined;
		};
		const look: TerminalLook = {
			source: 'Ghostty',
			fontFamily: entries.find( ( [ name, value ] ) => name === 'font-family' && value )?.[ 1 ],
			fontSize: fontSizeOf( last( 'font-size' ) ),
			light: await colorsOf( 'light' ),
			dark: await colorsOf( 'dark' ),
		};
		return lookOrNull( look );
	},
};

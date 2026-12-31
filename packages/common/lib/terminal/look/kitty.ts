import path from 'node:path';
import { fontSizeOf, hasColors, join, lookOrNull, toHex } from './shared';
import type { LookSourceHost, TerminalLookSource } from './source';
import type { TerminalColors } from '../types';

const KITTY_COLORS = {
	background: 'background',
	foreground: 'foreground',
	cursor: 'cursor',
	cursor_text_color: 'cursorText',
	selection_background: 'selectionBackground',
	selection_foreground: 'selectionForeground',
} as const;

// The app's own names for no font choice.
const KITTY_DEFAULT_FONTS = [ 'monospace', 'auto', 'system' ];

type ReadText = ( name: string ) => Promise< string | undefined >;

// A kitty config file as `key value` pairs, with the files it includes in their place.
async function readKittyFile( readFile: ReadText, name: string, depth = 0 ) {
	const entries: [ string, string ][] = [];
	const text = depth > 5 ? undefined : await readFile( name ).catch( () => undefined );
	for ( const line of text?.split( /\r?\n/ ) ?? [] ) {
		const match = /^\s*([a-z0-9_]+)\s+(.*?)\s*$/.exec( line );
		if ( match?.[ 1 ] === 'include' ) {
			entries.push( ...( await readKittyFile( readFile, match[ 2 ], depth + 1 ) ) );
		} else if ( match ) {
			entries.push( [ match[ 1 ], match[ 2 ] ] );
		}
	}
	return entries;
}

function applyKittyColors( colors: TerminalColors, entries: [ string, string ][] ) {
	for ( const [ key, value ] of entries ) {
		// kitty also takes color names and `none`, which give no color here.
		const hex = toHex( value );
		const index = /^color(\d+)$/.exec( key )?.[ 1 ];
		if ( hex && index && Number( index ) < 16 ) {
			colors.ansi[ Number( index ) ] = hex;
		} else if ( hex && key in KITTY_COLORS ) {
			colors[ KITTY_COLORS[ key as keyof typeof KITTY_COLORS ] ] = hex;
		}
	}
}

const configFolders = ( host: LookSourceHost ) =>
	[
		host.env.KITTY_CONFIG_DIRECTORY,
		join( host.env.XDG_CONFIG_HOME || join( host.home, '.config' ), 'kitty' ),
		...( host.platform === 'darwin' ? [ join( host.home, 'Library/Preferences/kitty' ) ] : [] ),
	].filter( ( folder ): folder is string => !! folder );

/**
 * kitty: the font and colors of `kitty.conf` with the files it includes, and over its colors the
 * theme the app switches to in each scheme (`dark-theme.auto.conf`, `light-theme.auto.conf`).
 */
export const kitty: TerminalLookSource = {
	id: 'kitty',
	async read( host ) {
		const folders = configFolders( host );
		const found = await Promise.all(
			folders.map( ( folder ) => host.readText( join( folder, 'kitty.conf' ) ) )
		);
		const folder = folders[ found.findIndex( ( text ) => text !== undefined ) ];
		if ( ! folder ) {
			return null;
		}
		// An included file is relative to the config's folder, or under the home folder.
		const readFile: ReadText = ( name ) =>
			host.readText( path.posix.resolve( folder, name.replace( /^~(?=\/|$)/, host.home ) ) );
		const entries = await readKittyFile( readFile, 'kitty.conf' );
		const last = ( key: string ) => entries.filter( ( [ name ] ) => name === key ).at( -1 )?.[ 1 ];
		const colorsOf = async ( scheme: 'light' | 'dark' ) => {
			const colors: TerminalColors = { ansi: [] };
			applyKittyColors( colors, entries );
			applyKittyColors( colors, await readKittyFile( readFile, `${ scheme }-theme.auto.conf` ) );
			return hasColors( colors ) ? colors : undefined;
		};
		const font = last( 'font_family' ) ?? '';
		const family = ( /family=(?:"([^"]+)"|(\S+))/.exec( font )?.slice( 1 ).find( Boolean ) ?? font )
			.replace( /^"(.*)"$/, '$1' )
			.trim();
		return lookOrNull( {
			source: 'kitty',
			fontFamily: family && ! KITTY_DEFAULT_FONTS.includes( family ) ? family : undefined,
			fontSize: fontSizeOf( last( 'font_size' ) ),
			light: await colorsOf( 'light' ),
			dark: await colorsOf( 'dark' ),
		} );
	},
};

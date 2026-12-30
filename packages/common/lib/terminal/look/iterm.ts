import { fontSizeOf, hasColors, isRecord, join, lookOrNull, readPlist, rgbToHex } from './shared';
import type { TerminalLookSource } from './source';
import type { TerminalColors } from '../types';

const PREFERENCES = 'Library/Preferences/com.googlecode.iterm2.plist';

const ITERM_COLORS = {
	'Background Color': 'background',
	'Foreground Color': 'foreground',
	'Cursor Color': 'cursor',
	'Cursor Text Color': 'cursorText',
	'Selection Color': 'selectionBackground',
	'Selected Text Color': 'selectionForeground',
} as const;

// A profile's colors, each a dictionary of components from 0 to 1. `suffix` picks the light or
// dark set of a profile that has both.
function readITermColors( profile: Record< string, unknown >, suffix: string ) {
	const color = ( key: string ) => {
		const value = profile[ key + suffix ] ?? profile[ key ];
		return isRecord( value )
			? rgbToHex( [ 'Red', 'Green', 'Blue' ].map( ( name ) => value[ `${ name } Component` ] ) )
			: undefined;
	};
	const colors: TerminalColors = {
		ansi: Array.from( { length: 16 }, ( _, index ) => color( `Ansi ${ index } Color` ) ),
	};
	for ( const [ key, name ] of Object.entries( ITERM_COLORS ) ) {
		colors[ name ] = color( key );
	}
	return hasColors( colors ) ? colors : undefined;
}

/**
 * iTerm: the font and colors of its default profile. A font is named as macOS names it
 * (`JetBrainsMono-Regular`).
 */
export const iterm: TerminalLookSource = {
	id: 'iterm',
	async read( host ) {
		if ( host.platform !== 'darwin' ) {
			return null;
		}
		const preferences = await readPlist( host, join( host.home, PREFERENCES ) );
		const profiles = (
			Array.isArray( preferences?.[ 'New Bookmarks' ] ) ? preferences[ 'New Bookmarks' ] : []
		).filter( isRecord );
		const profile =
			profiles.find( ( { Guid } ) => Guid && Guid === preferences?.[ 'Default Bookmark Guid' ] ) ??
			profiles[ 0 ];
		if ( ! profile ) {
			return null;
		}
		const font = /^(.*\S)\s+([\d.]+)$/.exec( String( profile[ 'Normal Font' ] ?? '' ) );
		const both = profile[ 'Use Separate Colors for Light and Dark Mode' ] === true;
		return lookOrNull( {
			source: 'iTerm',
			fontFamily: font?.[ 1 ],
			fontSize: fontSizeOf( font?.[ 2 ] ),
			light: readITermColors( profile, both ? ' (Light)' : '' ),
			dark: readITermColors( profile, both ? ' (Dark)' : '' ),
		} );
	},
};

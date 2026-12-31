import { tryUnarchive } from './binary-plist';
import { fontSizeOf, hasColors, isRecord, join, lookOrNull, readPlist, rgbToHex } from './shared';
import type { TerminalLookSource } from './source';
import type { TerminalColors } from '../types';

const PREFERENCES = 'Library/Preferences/com.apple.Terminal.plist';

// An archived `NSColor`: its components as text, `r g b` or one white level, from 0 to 1.
function readArchivedColor( data: unknown ) {
	const color = tryUnarchive( data );
	const numbers = ( value: unknown ) =>
		value instanceof Uint8Array
			? String.fromCharCode( ...value )
					.replace( /\0/g, '' )
					.trim()
					.split( /\s+/ )
					.map( Number )
			: [];
	const rgb = numbers( color?.NSRGB );
	if ( rgb.length >= 3 ) {
		return rgbToHex( rgb.slice( 0, 3 ) );
	}
	const [ white ] = numbers( color?.NSWhite );
	return white === undefined ? undefined : rgbToHex( [ white, white, white ] );
}

const SHIPPED_FONT = { name: 'SFMono-Regular', size: 11 };
const ANSI_NAMES = [ 'Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White' ];

/**
 * Terminal.app: the font and colors of its default profile, each an archived object. The same
 * colors serve both schemes. The profile the app starts with gives no look.
 */
export const appleTerminal: TerminalLookSource = {
	id: 'terminal',
	async read( host ) {
		if ( host.platform !== 'darwin' ) {
			return null;
		}
		const preferences = await readPlist( host, join( host.home, PREFERENCES ) );
		const profiles = preferences?.[ 'Window Settings' ];
		const profile = isRecord( profiles )
			? profiles[ String( preferences?.[ 'Default Window Settings' ] ) ]
			: undefined;
		if ( ! isRecord( profile ) ) {
			return null;
		}
		const color = ( key: string ) => readArchivedColor( profile[ key ] );
		const colors: TerminalColors = {
			background: color( 'BackgroundColor' ),
			foreground: color( 'TextColor' ),
			cursor: color( 'CursorColor' ),
			selectionBackground: color( 'SelectionColor' ),
			ansi: [ '', 'Bright' ].flatMap( ( tone ) =>
				ANSI_NAMES.map( ( name ) => color( `ANSI${ tone }${ name }Color` ) )
			),
		};
		const archived = tryUnarchive( profile.Font );
		// The app stores the font it ships with too, which nobody chose.
		const font =
			archived?.NSName === SHIPPED_FONT.name && archived.NSSize === SHIPPED_FONT.size
				? undefined
				: archived;
		const shown = hasColors( colors ) ? colors : undefined;
		return lookOrNull( {
			source: 'Terminal',
			fontFamily: typeof font?.NSName === 'string' ? font.NSName : undefined,
			fontSize: fontSizeOf( font?.NSSize ),
			light: shown,
			dark: shown,
		} );
	},
};

import { applicationFolders, fontSizeOf, HEX, isRecord, join } from './shared';
import type { LookSourceHost, TerminalLookSource } from './source';
import type { TerminalColors, TerminalLook } from '../types';

const DOMAIN = 'com.superlogical.rex';
const THEMES =
	'Rex.app/Contents/Resources/SuperUI_SuperDesignTokens.bundle/Contents/Resources/themes.json';

// A theme's colors, which the tab takes only as a whole.
function readColors( source: unknown ): TerminalColors | undefined {
	if ( ! isRecord( source ) ) {
		return undefined;
	}
	const { background, foreground, cursor, cursorText, selectionBackground, selectionForeground } =
		source;
	const colors = [
		background,
		foreground,
		cursor,
		cursorText,
		selectionBackground,
		selectionForeground,
	];
	const ansi = source.ansi;
	if (
		! colors.every(
			( color ): color is string => typeof color === 'string' && HEX.test( color )
		) ||
		! Array.isArray( ansi ) ||
		ansi.length < 16 ||
		! ansi.every( ( color ): color is string => typeof color === 'string' && HEX.test( color ) )
	) {
		return undefined;
	}
	const [ bg, fg, caret, caretText, selection, selectionText ] = colors;
	return {
		background: bg,
		foreground: fg,
		cursor: caret,
		cursorText: caretText,
		selectionBackground: selection,
		selectionForeground: selectionText,
		ansi: ansi.slice( 0, 16 ),
	};
}

// The themes the app ships, from its bundle.
async function readThemes( host: LookSourceHost ): Promise< unknown > {
	for ( const apps of applicationFolders( host ) ) {
		const text = await host.readText( join( apps, THEMES ) );
		if ( text ) {
			try {
				return JSON.parse( text );
			} catch {
				return undefined;
			}
		}
	}
	return undefined;
}

/** Rex: the font and the light and dark themes picked in its settings. */
export const rex: TerminalLookSource = {
	id: 'rex',
	async read( host ) {
		if ( host.platform !== 'darwin' ) {
			return null;
		}
		const [ fontFamily, fontSize, lightId, darkId ] = await Promise.all(
			[
				'Workspace.terminalFontName',
				'Workspace.terminalFontPointSize',
				'Workspace.lightThemeID',
				'Workspace.darkThemeID',
			].map( ( key ) => host.readPreference( DOMAIN, key ) )
		);
		const themes = await readThemes( host );
		const colorsOf = ( id: string | undefined ) => {
			const theme = Array.isArray( themes )
				? themes.find( ( entry ) => isRecord( entry ) && entry.id === id )
				: undefined;
			return id && isRecord( theme ) ? readColors( theme.source ) : undefined;
		};
		const look: TerminalLook = {
			source: 'Rex',
			fontFamily: fontFamily?.trim() || undefined,
			fontSize: fontSizeOf( fontSize ),
			light: colorsOf( lightId?.trim() ),
			dark: colorsOf( darkId?.trim() ),
		};
		return look.fontFamily || look.light || look.dark ? look : null;
	},
};

import path from 'node:path';
import { parseBinaryPlist } from './binary-plist';
import type { LookSourceHost } from './source';
import type { TerminalColors, TerminalLook } from '../types';

// Paths are the same on every platform, so a source's files read the same in tests.
export const join = path.posix.join;

export const isRecord = ( value: unknown ): value is Record< string, unknown > =>
	typeof value === 'object' && value !== null;

export const HEX = /^#[0-9a-f]{6}$/i;

// `rrggbb` or `rgb`, with or without `#`.
export const toHex = ( value: string ) => {
	const digits = value.replace( /^#/, '' );
	const color = `#${ digits.length === 3 ? digits.replace( /./g, '$&$&' ) : digits }`;
	return HEX.test( color ) ? color.toLowerCase() : undefined;
};

const channel = ( value: number ) =>
	Math.round( Math.min( 1, Math.max( 0, value ) ) * 255 )
		.toString( 16 )
		.padStart( 2, '0' );

export const rgbToHex = ( channels: unknown[] ) =>
	channels.length === 3 &&
	channels.every( ( value ) => typeof value === 'number' && isFinite( value ) )
		? `#${ ( channels as number[] ).map( channel ).join( '' ) }`
		: undefined;

export const hasColors = ( colors: TerminalColors ) =>
	Object.values( colors ).some( ( color ) => typeof color === 'string' ) ||
	colors.ansi.some( Boolean );

export const fontSizeOf = ( value: unknown ) => {
	const size = Number( value );
	return size >= 6 && size <= 72 ? size : undefined;
};

// A look, or null when the app sets no font and no color.
export const lookOrNull = ( look: TerminalLook ) =>
	look.fontFamily || look.fontSize || look.light || look.dark ? look : null;

// Where apps are installed on macOS.
export const applicationFolders = ( host: LookSourceHost ) => [
	'/Applications',
	join( host.home, 'Applications' ),
];

// A macOS preferences file as an object. Undefined when it isn't there or isn't one.
export async function readPlist( host: LookSourceHost, file: string ) {
	const bytes = await host.readBytes( file );
	try {
		const plist = bytes && parseBinaryPlist( bytes );
		return isRecord( plist ) ? plist : undefined;
	} catch {
		return undefined;
	}
}

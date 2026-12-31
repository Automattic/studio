import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useTerminalAppLook } from '@/data/terminals';
import type { TerminalColors } from '@studio/common/lib/terminal/types';
import type { ITheme } from 'ghostty-web';

// The terminal draws on a canvas, which takes plain colors. Each comes from a custom property the
// view's stylesheet sets from the theme tokens.
const COLORS: Record< keyof ITheme, string > = {
	background: '--terminal-background',
	foreground: '--terminal-foreground',
	cursor: '--terminal-foreground',
	cursorAccent: '--terminal-background',
	selectionBackground: '--terminal-selection',
	selectionForeground: '--terminal-foreground',
	black: '--terminal-dim',
	red: '--terminal-red',
	green: '--terminal-green',
	yellow: '--terminal-yellow',
	blue: '--terminal-blue',
	magenta: '--terminal-magenta',
	cyan: '--terminal-cyan',
	white: '--terminal-foreground',
	brightBlack: '--terminal-dim',
	brightRed: '--terminal-red',
	brightGreen: '--terminal-green',
	brightYellow: '--terminal-yellow',
	brightBlue: '--terminal-blue',
	brightMagenta: '--terminal-magenta',
	brightCyan: '--terminal-cyan',
	brightWhite: '--terminal-foreground',
};

export interface TerminalViewLook {
	theme: ITheme;
	fontFamily: string;
	fontSize: number;
}

function readLook( root: HTMLElement ): TerminalViewLook {
	const probe = document.createElement( 'span' );
	root.append( probe );
	const context = document.createElement( 'canvas' ).getContext( '2d', {
		willReadFrequently: true,
	} );
	const theme: ITheme = {};
	for ( const [ name, property ] of Object.entries( COLORS ) as [ keyof ITheme, string ][] ) {
		probe.style.color = `var( ${ property } )`;
		if ( ! context ) continue;
		context.clearRect( 0, 0, 1, 1 );
		context.fillStyle = getComputedStyle( probe ).color;
		context.fillRect( 0, 0, 1, 1 );
		const [ red, green, blue ] = context.getImageData( 0, 0, 1, 1 ).data;
		theme[ name ] = `#${ [ red, green, blue ]
			.map( ( channel ) => channel.toString( 16 ).padStart( 2, '0' ) )
			.join( '' ) }`;
	}
	probe.remove();
	const style = getComputedStyle( root );
	return { theme, fontFamily: style.fontFamily, fontSize: parseFloat( style.fontSize ) || 13 };
}

const ANSI = [
	'black',
	'red',
	'green',
	'yellow',
	'blue',
	'magenta',
	'cyan',
	'white',
	'brightBlack',
	'brightRed',
	'brightGreen',
	'brightYellow',
	'brightBlue',
	'brightMagenta',
	'brightCyan',
	'brightWhite',
] as const;

// The terminal app's colors over the app theme's, which fill what its config leaves out.
function toTheme( colors: TerminalColors, own: ITheme ): ITheme {
	const theme: ITheme = {
		...own,
		background: colors.background ?? own.background,
		foreground: colors.foreground ?? own.foreground,
		cursor: colors.cursor ?? colors.foreground ?? own.cursor,
		cursorAccent: colors.cursorText ?? colors.background ?? own.cursorAccent,
		selectionBackground: colors.selectionBackground ?? own.selectionBackground,
		selectionForeground: colors.selectionForeground ?? colors.foreground ?? own.selectionForeground,
	};
	ANSI.forEach( ( name, index ) => {
		theme[ name ] = colors.ansi[ index ] ?? own[ name ];
	} );
	return theme;
}

function isDark( color: string | undefined ): boolean {
	const [ red, green, blue ] = [ 1, 3, 5 ].map( ( at ) =>
		parseInt( color?.slice( at, at + 2 ) ?? 'ff', 16 )
	);
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
}

/**
 * How the terminal is drawn: the font and colors of the person's own terminal app where the host
 * knows them, with its light or dark theme as the app's color scheme has it, and the app's theme
 * otherwise. Null until both are known, so the terminal is built once.
 */
export function useTerminalLook( root: RefObject< HTMLElement | null > ): TerminalViewLook | null {
	const own = useThemeLook( root );
	const { data: app, isLoading } = useTerminalAppLook();
	return useMemo( () => {
		if ( ! own || isLoading ) {
			return null;
		}
		const colors = isDark( own.theme.background ) ? app?.dark : app?.light;
		return {
			theme: colors ? toTheme( colors, own.theme ) : own.theme,
			fontFamily: app?.fontFamily
				? `${ JSON.stringify( app.fontFamily ) }, ${ own.fontFamily }`
				: own.fontFamily,
			fontSize: app?.fontSize ?? own.fontSize,
		};
	}, [ own, app, isLoading ] );
}

// The app theme's colors and font, read again when the color scheme or the Appearance settings change.
function useThemeLook( root: RefObject< HTMLElement | null > ): TerminalViewLook | null {
	const [ look, setLook ] = useState< TerminalViewLook | null >( null );
	useEffect( () => {
		const element = root.current;
		if ( ! element ) return;
		const read = () => {
			const next = readLook( element );
			setLook( ( current ) =>
				JSON.stringify( current ) === JSON.stringify( next ) ? current : next
			);
		};
		read();
		const observer = new MutationObserver( read );
		for ( let node: HTMLElement | null = element; node; node = node.parentElement ) {
			observer.observe( node, {
				attributes: true,
				attributeFilter: [ 'style', 'class', 'data-color-scheme' ],
			} );
		}
		const scheme = window.matchMedia( '(prefers-color-scheme: dark)' );
		scheme.addEventListener( 'change', read );
		return () => {
			observer.disconnect();
			scheme.removeEventListener( 'change', read );
		};
	}, [ root ] );
	return look;
}

/**
 * The cell a font's own line metrics give, as terminal apps size it. The engine measures the
 * letter M instead, which packs lines tighter than the same font in a terminal app.
 */
export function measureCell( { fontFamily, fontSize }: TerminalViewLook ) {
	const context = document.createElement( 'canvas' ).getContext( '2d' );
	if ( ! context ) {
		return null;
	}
	context.font = `${ fontSize }px ${ fontFamily }`;
	const {
		width,
		fontBoundingBoxAscent: ascent,
		fontBoundingBoxDescent: descent,
	} = context.measureText( 'M' );
	if ( ! ascent || ! descent ) {
		return null;
	}
	return {
		width: Math.ceil( width ),
		height: Math.round( ascent + descent ),
		baseline: Math.round( ascent ),
	};
}

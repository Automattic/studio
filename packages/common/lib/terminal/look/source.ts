import type { TerminalLook } from '../types';

/**
 * What a look source may reach on the computer. The host gives it, so a source uses no file or
 * process API of its own.
 */
export interface LookSourceHost {
	platform: NodeJS.Platform;
	home: string;
	env: Record< string, string | undefined >;
	// A file by its absolute path. Undefined when it can't be read.
	readText( file: string ): Promise< string | undefined >;
	readBytes( file: string ): Promise< Uint8Array | undefined >;
	// A value of a macOS preferences domain, as text. Undefined when it isn't set.
	readPreference( domain: string, key: string ): Promise< string | undefined >;
}

/**
 * One terminal app whose settings give the terminal tab its look. Everything that knows the app
 * (its files, their format, its defaults) is in the source's own file; the rest of WordPress
 * Studio sees only this.
 */
export interface TerminalLookSource {
	// The app's id in the preferred-terminal setting, where it has one.
	id: string;
	// The app's font and colors, with a font size in points. Null when it isn't set up here.
	read( host: LookSourceHost ): Promise< TerminalLook | null >;
}

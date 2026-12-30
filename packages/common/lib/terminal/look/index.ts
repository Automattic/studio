import { appleTerminal } from './apple-terminal';
import { ghostty } from './ghostty';
import { iterm } from './iterm';
import { kitty } from './kitty';
import { rex } from './rex';
import { windowsTerminal } from './windows-terminal';
import type { LookSourceHost, TerminalLookSource } from './source';
import type { TerminalLook } from '../types';

export type { LookSourceHost, TerminalLookSource } from './source';

// The only list of terminal apps: to support another one, add its source here. A system's own
// terminal app is last, because its settings are on every computer that has it.
const SOURCES: TerminalLookSource[] = [
	rex,
	ghostty,
	iterm,
	kitty,
	appleTerminal,
	windowsTerminal,
];

/**
 * The look of the person's own terminal app, for the terminal tab to match: the first source that
 * has one, starting with the app chosen in Settings. The font size is in CSS pixels.
 */
export async function readTerminalLook(
	host: LookSourceHost,
	preferred?: string,
	sources: TerminalLookSource[] = SOURCES
): Promise< TerminalLook | null > {
	const ordered = [ ...sources ].sort(
		( a, b ) => Number( b.id === preferred ) - Number( a.id === preferred )
	);
	for ( const source of ordered ) {
		const look = await source.read( host ).catch( () => null );
		if ( look ) {
			// Terminal apps size a font in points, which are pixels on macOS only.
			return look.fontSize && host.platform !== 'darwin'
				? { ...look, fontSize: Math.round( ( look.fontSize * 96 ) / 72 ) }
				: look;
		}
	}
	return null;
}

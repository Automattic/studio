import { readConfig, updateConfig } from '@studio/common/lib/config/store';

// Terminals that show OSC 9 as a desktop notification. Others ignore it or use it for something
// else: Windows Terminal and ConEmu read it as a progress bar, so they stay out.
const NOTIFYING_TERM_PROGRAMS = new Set( [ 'WarpTerminal', 'iTerm.app', 'WezTerm', 'ghostty' ] );
// Kitty sets only TERM, and TERM survives SSH where TERM_PROGRAM does not.
const NOTIFYING_TERMS = new Set( [ 'xterm-ghostty', 'xterm-kitty' ] );

export type TerminalNotificationsSetting = 'on' | 'off' | 'auto';

export function terminalShowsNotifications( env: NodeJS.ProcessEnv = process.env ): boolean {
	return (
		NOTIFYING_TERM_PROGRAMS.has( env.TERM_PROGRAM ?? '' ) || NOTIFYING_TERMS.has( env.TERM ?? '' )
	);
}

export async function readTerminalNotificationsSetting(): Promise< TerminalNotificationsSetting > {
	const { terminalNotifications } = ( await readConfig() ).cli;
	if ( terminalNotifications === undefined ) {
		return 'auto';
	}
	return terminalNotifications ? 'on' : 'off';
}

export async function saveTerminalNotificationsSetting(
	setting: TerminalNotificationsSetting
): Promise< void > {
	await updateConfig( ( { cli } ) => {
		if ( setting === 'auto' ) {
			delete cli.terminalNotifications;
		} else {
			cli.terminalNotifications = setting === 'on';
		}
	} );
}

async function areTerminalNotificationsOn(): Promise< boolean > {
	const setting = await readTerminalNotificationsSetting();
	return setting === 'auto' ? terminalShowsNotifications() : setting === 'on';
}

// Asks the terminal to show a desktop notification. No bare BEL: where OSC 9 means nothing it is
// ignored, while a BEL would beep after every turn.
export async function notifyTerminal( message: string ): Promise< void > {
	// stdout is the TUI's screen; stderr reaches the same terminal without disturbing it.
	if ( typeof process.send === 'function' || ! process.stderr.isTTY ) {
		return;
	}
	try {
		if ( await areTerminalNotificationsOn() ) {
			// eslint-disable-next-line no-control-regex
			process.stderr.write( `\x1b]9;${ message.replace( /[\x00-\x1f\x7f]/g, ' ' ) }\x07` );
		}
	} catch {
		// A notification is never worth breaking the chat for.
	}
}

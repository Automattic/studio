/**
 * Harness for CLI flows that need a real terminal: prompts, spinners and anything else that only
 * draws when stdout is a TTY. Runs the built CLI in a pseudo-terminal and renders its output in a
 * headless xterm, so tests assert on what a user would see on screen.
 */
import path from 'path';
import { pathToFileURL } from 'url';
import { spawn } from '@lydell/node-pty';
import { Terminal } from '@xterm/headless';
import { CLI_MAIN, getCliProcessEnv, type CliEnv } from './cli-e2e';

const TERMINAL_STUBS = pathToFileURL(
	path.resolve( import.meta.dirname, 'terminal-stubs.mjs' )
).href;

export interface CliTerminal {
	/** The visible lines of the screen, without trailing spaces. */
	screen(): Promise< string[] >;
	waitForText( text: string, timeoutMs?: number ): Promise< void >;
	type( text: string ): void;
	/** Resolves with the exit code. */
	exited: Promise< number >;
	kill(): void;
}

export function runCliInTerminal(
	args: string[],
	env: CliEnv,
	{ cols = 100, rows = 30 }: { cols?: number; rows?: number } = {}
): CliTerminal {
	const terminal = new Terminal( { cols, rows, allowProposedApi: true } );
	// The CLI prints plain lines when CI is set, as it does without a terminal.
	const { CI: _ci, ...processEnv } = getCliProcessEnv( env );
	const pty = spawn( process.execPath, [ '--import', TERMINAL_STUBS, CLI_MAIN, ...args ], {
		name: 'xterm-256color',
		cols,
		rows,
		cwd: env.root,
		env: processEnv,
	} );
	pty.onData( ( data ) => terminal.write( data ) );

	let hasExited = false;
	const exited = new Promise< number >( ( resolve ) =>
		pty.onExit( ( { exitCode } ) => {
			hasExited = true;
			resolve( exitCode );
		} )
	);

	async function screen() {
		await new Promise< void >( ( resolve ) => terminal.write( '', resolve ) );
		const buffer = terminal.buffer.active;
		return Array.from(
			{ length: rows },
			( _, row ) => buffer.getLine( buffer.viewportY + row )?.translateToString( true ) ?? ''
		);
	}

	async function waitForText( text: string, timeoutMs = 15_000 ) {
		const deadline = Date.now() + timeoutMs;
		for (;;) {
			const lines = await screen();
			if ( lines.some( ( line ) => line.includes( text ) ) ) {
				return;
			}
			if ( hasExited || Date.now() > deadline ) {
				throw new Error(
					`"${ text }" did not appear on screen${
						hasExited ? ' before the CLI exited' : ''
					}:\n${ lines.join( '\n' ) }`
				);
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
		}
	}

	return {
		screen,
		waitForText,
		type: ( text ) => pty.write( text ),
		exited,
		kill: () => {
			if ( ! hasExited ) {
				pty.kill();
			}
		},
	};
}

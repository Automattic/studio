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
	/** Waits until `text` is on screen and the screen stops changing, as it does at a prompt. */
	waitForPrompt( text: string, timeoutMs?: number ): Promise< void >;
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
	const { CI: _ci, ...processEnv } = getCliProcessEnv( env, { offline: true } );
	const pty = spawn( process.execPath, [ '--import', TERMINAL_STUBS, CLI_MAIN, ...args ], {
		name: 'xterm-256color',
		cols,
		rows,
		cwd: env.root,
		env: { ...processEnv, TERM: 'xterm-256color' },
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

	async function waitForScreen( text: string, timeoutMs: number, settleMs: number ) {
		const deadline = Date.now() + timeoutMs;
		let last = '';
		let changedAt = Date.now();
		for (;;) {
			const lines = await screen();
			const snapshot = lines.join( '\n' );
			if ( snapshot !== last ) {
				last = snapshot;
				changedAt = Date.now();
			}
			const isShown = snapshot.includes( text );
			if ( isShown && Date.now() - changedAt >= settleMs ) {
				return;
			}
			if ( hasExited || Date.now() > deadline ) {
				const problem = isShown
					? 'kept changing'
					: `did not appear${ hasExited ? ' before the CLI exited' : '' }`;
				throw new Error( `"${ text }" ${ problem } on screen:\n${ snapshot }` );
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
		}
	}

	return {
		screen,
		waitForText: ( text, timeoutMs = 15_000 ) => waitForScreen( text, timeoutMs, 0 ),
		waitForPrompt: ( text, timeoutMs = 15_000 ) => waitForScreen( text, timeoutMs, 500 ),
		type: ( text ) => pty.write( text ),
		exited,
		kill: () => {
			if ( ! hasExited ) {
				pty.kill();
			}
		},
	};
}

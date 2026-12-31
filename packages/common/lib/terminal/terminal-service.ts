import { Terminal } from '@xterm/headless';
import { encodeInput } from './keys';
import { parseProgramStatus, parsePromptMark } from './program-status';
import type {
	AgentTerminals,
	TerminalEvent,
	TerminalInfo,
	TerminalScreen,
	TerminalSnapshot,
	TerminalStatus,
	TerminalWaitOptions,
	TerminalWaitResult,
} from './types';

/**
 * The terminals of a Studio app. The app's host process owns them: each is a pseudo-terminal with a
 * headless copy of its screen, so a pane can draw it and an agent can read it as text. The pane
 * and the agent are both clients, through `emit` and the methods here.
 *
 * The pseudo-terminal library is native, so the host passes its `spawn` in.
 */

export interface PtyProcess {
	onData( listener: ( data: string ) => void ): unknown;
	onExit( listener: ( event: { exitCode: number } ) => void ): unknown;
	write( data: string ): void;
	resize( cols: number, rows: number ): void;
	kill( signal?: string ): void;
}

type SpawnPty = (
	file: string,
	args: string[],
	options: { name: string; cwd: string; env: Record< string, string >; cols: number; rows: number }
) => PtyProcess;

export interface TerminalShell {
	file: string;
	interactive: string[];
	// The arguments that run one command line and exit with its status.
	command( line: string ): string[];
}

export function resolveShell(
	platform: NodeJS.Platform,
	env: Record< string, string | undefined >
): TerminalShell {
	if ( platform === 'win32' ) {
		return {
			file: 'powershell.exe',
			interactive: [ '-NoLogo' ],
			// PowerShell ends with 1 for every failure, so the line ends with the status of its last command.
			command: ( line ) => [
				'-NoLogo',
				'-Command',
				`${ line }; if ( -not $? ) { if ( $LASTEXITCODE ) { exit $LASTEXITCODE }; exit 1 }`,
			],
		};
	}
	return {
		file: env.SHELL || ( platform === 'darwin' ? '/bin/zsh' : '/bin/bash' ),
		interactive: [ '-l' ],
		// Login and interactive, so the command gets the PATH the user's own terminal has.
		command: ( line ) => [ '-l', '-i', '-c', line ],
	};
}

interface TerminalServiceConfig {
	spawn: SpawnPty;
	shell: TerminalShell;
	env: Record< string, string | undefined >;
	emit( event: TerminalEvent ): void;
	createId(): string;
}

interface OpenTerminalOptions {
	siteId: string;
	cwd: string;
	title?: string;
	// Runs this command line instead of an interactive shell: the terminal ends with its status.
	command?: string;
	openedBy: 'user' | 'agent';
	cols?: number;
	rows?: number;
	// A pane is about to show this shell: it starts once the pane gives its size, so its first
	// prompt is drawn for that width. Without a pane it starts after a short wait.
	awaitSize?: boolean;
}

interface TerminalEntry {
	id: string;
	siteId: string;
	cwd: string;
	title: string;
	command?: string;
	openedBy: 'user' | 'agent';
	exitCode: number | null;
	reported: TerminalStatus | null;
	// Null until the process starts.
	pty: PtyProcess | null;
	startTimer?: ReturnType< typeof setTimeout >;
	startWaiters: Array< () => void >;
	screen: Terminal;
	output: string;
	// How much the process has printed in all, which `output` holds the last part of.
	printed: number;
	lastOutputAt: number;
	pendingData: string;
	flushTimer?: ReturnType< typeof setTimeout >;
	watchers: Set< () => void >;
	closed: boolean;
}

export const MAX_TERMINALS = 12;
const MAX_OUTPUT_LENGTH = 512 * 1024;
const MAX_TITLE_LENGTH = 60;

// A Windows console is titled with the full path of the program in it.
const PROGRAM_PATH = /^[a-z]:\\(?:.*\\)?([^\\]+)\.exe$/i;

function shownTitle( title: string ): string {
	const text = title.trim();
	return ( PROGRAM_PATH.exec( text )?.[ 1 ] ?? text ).slice( 0, MAX_TITLE_LENGTH );
}
const MAX_READ_LINES = 400;
const SCROLLBACK_LINES = 2000;
const DATA_BATCH_MS = 8;
// Output that has not changed for this long counts as settled.
const QUIET_MS = 1000;
const MAX_WAIT_MS = 10 * 60 * 1000;
// How long a shell waits for a pane's size before it starts at its own.
const START_WAIT_MS = 1500;

const clampSize = ( value: number | undefined, fallback: number ) =>
	Math.min( 500, Math.max( 2, Math.floor( value ?? fallback ) || fallback ) );

export type TerminalService = ReturnType< typeof createTerminalService >;

export function createTerminalService( config: TerminalServiceConfig ) {
	const entries = new Map< string, TerminalEntry >();

	function describe( entry: TerminalEntry ): TerminalInfo {
		let status: TerminalStatus = entry.reported ?? ( entry.command ? 'working' : 'idle' );
		if ( entry.exitCode !== null ) {
			status = entry.exitCode === 0 ? 'done' : 'error';
		}
		return {
			id: entry.id,
			siteId: entry.siteId,
			title: entry.title,
			cwd: entry.cwd,
			...( entry.command ? { command: entry.command } : {} ),
			openedBy: entry.openedBy,
			status,
			exitCode: entry.exitCode,
			cols: entry.screen.cols,
			rows: entry.screen.rows,
		};
	}

	function find( id: string, siteId?: string ): TerminalEntry {
		const entry = entries.get( id );
		if ( ! entry || ( siteId !== undefined && entry.siteId !== siteId ) ) {
			throw new Error( `There is no terminal "${ id }" for this site.` );
		}
		return entry;
	}

	function changed( entry: TerminalEntry ) {
		if ( ! entry.closed ) {
			config.emit( { type: 'updated', terminal: describe( entry ) } );
		}
		for ( const watcher of [ ...entry.watchers ] ) watcher();
	}

	function flushData( entry: TerminalEntry ) {
		clearTimeout( entry.flushTimer );
		entry.flushTimer = undefined;
		if ( entry.pendingData && ! entry.closed ) {
			config.emit( {
				type: 'data',
				id: entry.id,
				data: entry.pendingData,
				offset: entry.printed - entry.pendingData.length,
			} );
		}
		entry.pendingData = '';
	}

	function report( entry: TerminalEntry, status: TerminalStatus | null | undefined ) {
		if ( status === undefined || status === entry.reported ) return;
		entry.reported = status;
		changed( entry );
	}

	// Starts the process at the screen's size. Later calls do nothing.
	function start( entry: TerminalEntry ) {
		if ( entry.pty || entry.closed ) return;
		clearTimeout( entry.startTimer );
		const env: Record< string, string > = { TERM: 'xterm-256color', COLORTERM: 'truecolor' };
		for ( const [ key, value ] of Object.entries( config.env ) ) {
			if ( value !== undefined && ! ( key in env ) ) env[ key ] = value;
		}
		const { screen } = entry;
		const pty = config.spawn(
			config.shell.file,
			entry.command ? config.shell.command( entry.command ) : config.shell.interactive,
			{ name: 'xterm-256color', cwd: entry.cwd, env, cols: screen.cols, rows: screen.rows }
		);
		entry.pty = pty;
		pty.onData( ( data ) => {
			if ( entry.closed ) return;
			entry.output += data;
			entry.printed += data.length;
			if ( entry.output.length > MAX_OUTPUT_LENGTH ) {
				const cut = entry.output.indexOf( '\n', entry.output.length - MAX_OUTPUT_LENGTH );
				entry.output = entry.output.slice( cut === -1 ? -MAX_OUTPUT_LENGTH : cut + 1 );
			}
			entry.lastOutputAt = Date.now();
			screen.write( data );
			entry.pendingData += data;
			entry.flushTimer ??= setTimeout( () => flushData( entry ), DATA_BATCH_MS );
			for ( const watcher of [ ...entry.watchers ] ) watcher();
		} );
		pty.onExit( ( { exitCode } ) => {
			if ( entry.closed ) return;
			flushData( entry );
			entry.exitCode = exitCode;
			entry.reported = null;
			changed( entry );
		} );
		for ( const resolve of entry.startWaiters.splice( 0 ) ) resolve();
	}

	// A shell that waited for a pane starts outside `open`, where nothing takes its error.
	function startLate( entry: TerminalEntry ) {
		try {
			start( entry );
		} catch ( error ) {
			console.error( 'Failed to start the terminal:', error );
			close( entry.id );
		}
	}

	function open( options: OpenTerminalOptions ): TerminalInfo {
		if ( entries.size >= MAX_TERMINALS ) {
			throw new Error( 'Too many terminals are open. Close one first.' );
		}
		const cols = clampSize( options.cols, 100 );
		const rows = clampSize( options.rows, 30 );
		const screen = new Terminal( {
			cols,
			rows,
			scrollback: SCROLLBACK_LINES,
			allowProposedApi: true,
		} );
		const named = options.title?.trim() || options.command?.trim();
		const entry: TerminalEntry = {
			id: config.createId(),
			siteId: options.siteId,
			cwd: options.cwd,
			title: ( named || 'Terminal' ).slice( 0, MAX_TITLE_LENGTH ),
			command: options.command,
			openedBy: options.openedBy,
			exitCode: null,
			reported: null,
			pty: null,
			startWaiters: [],
			screen,
			output: '',
			printed: 0,
			lastOutputAt: Date.now(),
			pendingData: '',
			watchers: new Set(),
			closed: false,
		};
		screen.parser.registerOscHandler( 7501, ( payload ) => {
			report( entry, parseProgramStatus( payload ) );
			return true;
		} );
		screen.parser.registerOscHandler( 133, ( payload ) => {
			report( entry, parsePromptMark( payload, entry.reported ) );
			return true;
		} );
		// A shell names its own tab, as it does in any terminal app.
		if ( ! named ) {
			screen.onTitleChange( ( title ) => {
				const next = shownTitle( title );
				if ( next && next !== entry.title ) {
					entry.title = next;
					changed( entry );
				}
			} );
		}

		if ( options.awaitSize && ! options.command ) {
			entry.startTimer = setTimeout( () => startLate( entry ), START_WAIT_MS );
		} else {
			try {
				start( entry );
			} catch ( error ) {
				screen.dispose();
				throw error;
			}
		}
		entries.set( entry.id, entry );

		const terminal = describe( entry );
		config.emit( { type: 'opened', terminal } );
		return terminal;
	}

	// The last `lines` lines on screen, scrollback included, with wrapped rows joined.
	async function screenText( entry: TerminalEntry, lines: number ): Promise< string > {
		await new Promise< void >( ( resolve ) => entry.screen.write( '', resolve ) );
		const limit = Math.min( MAX_READ_LINES, Math.max( 1, Math.floor( lines ) || 1 ) );
		const buffer = entry.screen.buffer.active;
		const text: string[] = [];
		for (
			let y = Math.max( 0, buffer.length - limit - entry.screen.rows );
			y < buffer.length;
			y++
		) {
			const line = buffer.getLine( y );
			if ( ! line ) continue;
			const content = line.translateToString( true );
			if ( line.isWrapped && text.length ) {
				text[ text.length - 1 ] += content;
			} else {
				text.push( content );
			}
		}
		while ( text.length && ! text[ text.length - 1 ] ) text.pop();
		return text.slice( -limit ).join( '\n' );
	}

	async function read( id: string, lines?: number, siteId?: string ): Promise< TerminalScreen > {
		const entry = find( id, siteId );
		// Read first: the screen reports a program's status as it parses the output.
		const text = await screenText( entry, lines ?? entry.screen.rows );
		return { terminal: describe( entry ), text };
	}

	function write( id: string, data: string, siteId?: string ): TerminalInfo {
		const entry = find( id, siteId );
		if ( entry.exitCode !== null ) {
			throw new Error( 'The process in this terminal has ended.' );
		}
		startLate( entry );
		entry.pty?.write( data );
		return describe( entry );
	}

	function resize( id: string, cols: number, rows: number ) {
		const entry = entries.get( id );
		if ( ! entry ) return;
		const next = {
			cols: clampSize( cols, entry.screen.cols ),
			rows: clampSize( rows, entry.screen.rows ),
		};
		const same = next.cols === entry.screen.cols && next.rows === entry.screen.rows;
		if ( ! same ) entry.screen.resize( next.cols, next.rows );
		if ( ! entry.pty ) {
			startLate( entry );
		} else if ( ! same && entry.exitCode === null ) {
			entry.pty.resize( next.cols, next.rows );
		}
	}

	async function wait(
		id: string,
		{ until, text, timeoutMs }: TerminalWaitOptions,
		siteId?: string
	): Promise< TerminalWaitResult > {
		const entry = find( id, siteId );
		const deadline = Date.now() + Math.min( MAX_WAIT_MS, Math.max( 0, timeoutMs ) );
		const reason = await new Promise< TerminalWaitResult[ 'reason' ] >( ( resolve ) => {
			let timer: ReturnType< typeof setTimeout > | undefined;
			let checking = false;
			let again = false;
			let settled = false;
			const finish = ( result: TerminalWaitResult[ 'reason' ] ) => {
				settled = true;
				clearTimeout( timer );
				entry.watchers.delete( check );
				resolve( result );
			};
			const check = () => {
				if ( settled ) return;
				if ( checking ) {
					again = true;
					return;
				}
				checking = true;
				void ( async () => {
					do {
						again = false;
						clearTimeout( timer );
						if ( entry.closed ) return finish( 'closed' );
						if ( text && ( await screenText( entry, MAX_READ_LINES ) ).includes( text ) ) {
							return finish( 'text' );
						}
						if ( entry.closed ) return finish( 'closed' );
						if ( entry.exitCode !== null ) return finish( 'exit' );
						const now = Date.now();
						const quietLeft =
							until === 'output' ? QUIET_MS - ( now - entry.lastOutputAt ) : Infinity;
						if ( quietLeft <= 0 ) return finish( 'output' );
						if ( now >= deadline ) return finish( 'timeout' );
						timer = setTimeout( check, Math.min( quietLeft, deadline - now ) );
					} while ( again );
				} )().finally( () => {
					checking = false;
					// A change that arrived after the last pass still gets its look.
					if ( again ) check();
				} );
			};
			entry.watchers.add( check );
			check();
		} );
		const screen = entry.closed ? '' : await screenText( entry, entry.screen.rows );
		return { reason, terminal: describe( entry ), text: screen };
	}

	function close( id: string ) {
		const entry = entries.get( id );
		if ( ! entry ) return;
		clearTimeout( entry.flushTimer );
		clearTimeout( entry.startTimer );
		entry.closed = true;
		entries.delete( id );
		for ( const resolve of entry.startWaiters.splice( 0 ) ) resolve();
		if ( entry.exitCode === null ) {
			try {
				entry.pty?.kill();
			} catch {
				// The process ended between the check and the signal.
			}
		}
		config.emit( { type: 'closed', id } );
		for ( const watcher of [ ...entry.watchers ] ) watcher();
		entry.screen.dispose();
	}

	return {
		open,
		read,
		write,
		resize,
		wait,
		close,
		list( siteId?: string ): TerminalInfo[] {
			return [ ...entries.values() ]
				.filter( ( entry ) => siteId === undefined || entry.siteId === siteId )
				.map( describe );
		},
		snapshot( id: string ): TerminalSnapshot | null {
			const entry = entries.get( id );
			return entry
				? { terminal: describe( entry ), output: entry.output, end: entry.printed }
				: null;
		},
		// Settles once the terminal's process has started, or the terminal is gone.
		started( id: string ): Promise< void > {
			const entry = entries.get( id );
			return ! entry || entry.pty
				? Promise.resolve()
				: new Promise( ( resolve ) => entry.startWaiters.push( resolve ) );
		},
		// Ctrl-C, as a person presses it.
		interrupt( id: string, siteId?: string ): TerminalInfo {
			const entry = find( id, siteId );
			if ( entry.exitCode === null ) entry.pty?.write( '\x03' );
			return describe( entry );
		},
		dispose() {
			for ( const id of [ ...entries.keys() ] ) close( id );
		},
	};
}

/**
 * The service as an agent uses it: every call names a site, starts its terminals in that site's
 * folder, and reaches no terminal of another site.
 */
export function createAgentTerminals(
	service: TerminalService,
	resolveSitePath: ( siteId: string ) => Promise< string >
): AgentTerminals {
	return {
		// The agent's shell gets a tab too, and the agent types only once it has started.
		open: async ( { siteId, title } ) => {
			const terminal = service.open( {
				siteId,
				cwd: await resolveSitePath( siteId ),
				title,
				openedBy: 'agent',
				awaitSize: true,
			} );
			await service.started( terminal.id );
			return service.snapshot( terminal.id )?.terminal ?? terminal;
		},
		run: async ( { siteId, command, title } ) =>
			service.open( {
				siteId,
				cwd: await resolveSitePath( siteId ),
				title,
				command,
				openedBy: 'agent',
			} ),
		list: async ( siteId ) => service.list( siteId ),
		sendKeys: async ( { siteId, id, text, keys } ) =>
			service.write( id, encodeInput( { text, keys } ), siteId ),
		read: ( { siteId, id, lines } ) => service.read( id, lines, siteId ),
		wait: ( { siteId, id, ...options } ) => service.wait( id, options, siteId ),
		stop: async ( { siteId, id, close } ) => {
			const terminal = service.interrupt( id, siteId );
			if ( ! close ) return terminal;
			service.close( id );
			return null;
		},
	};
}

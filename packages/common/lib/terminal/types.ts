// What a program in a terminal is doing, as the tab shows it. A program reports it with the Program
// Status Protocol (OSC 7501) or the shell's prompt marks (OSC 133); without a report, a terminal
// that runs one command is `working` until it exits, and a shell is `idle`.
export type TerminalStatus = 'idle' | 'working' | 'done' | 'blocked' | 'error';

export interface TerminalInfo {
	id: string;
	siteId: string;
	title: string;
	cwd: string;
	// The command line the terminal was started for. A shell has none.
	command?: string;
	openedBy: 'user' | 'agent';
	status: TerminalStatus;
	// Null while the process runs.
	exitCode: number | null;
	cols: number;
	rows: number;
}

export type TerminalEvent =
	| { type: 'opened'; terminal: TerminalInfo }
	| { type: 'updated'; terminal: TerminalInfo }
	// `offset` is where `data` starts in the terminal's whole output.
	| { type: 'data'; id: string; data: string; offset: number }
	| { type: 'closed'; id: string };

export interface TerminalSnapshot {
	terminal: TerminalInfo;
	// The last of the output so far, to replay into a pane that opens late.
	output: string;
	// Where `output` ends in the terminal's whole output: a pane skips the data events before it.
	end: number;
}

export interface TerminalScreen {
	terminal: TerminalInfo;
	// The last lines on screen, as plain text.
	text: string;
}

export interface TerminalWaitOptions {
	// `exit`: the process ends. `output`: the output stops changing.
	until: 'exit' | 'output';
	// Also stops as soon as this text is on screen.
	text?: string;
	timeoutMs: number;
}

export interface TerminalWaitResult extends TerminalScreen {
	reason: 'exit' | 'output' | 'text' | 'timeout' | 'closed';
}

// What an agent's host offers it: the verbs of the Studio app's terminals. Every call names the
// site the chat works on, and reaches only that site's terminals.
export interface AgentTerminals {
	open( options: { siteId: string; title?: string } ): Promise< TerminalInfo >;
	run( options: { siteId: string; command: string; title?: string } ): Promise< TerminalInfo >;
	list( siteId: string ): Promise< TerminalInfo[] >;
	sendKeys( options: {
		siteId: string;
		id: string;
		text?: string;
		keys?: string[];
	} ): Promise< TerminalInfo >;
	read( options: { siteId: string; id: string; lines?: number } ): Promise< TerminalScreen >;
	wait(
		options: { siteId: string; id: string } & TerminalWaitOptions
	): Promise< TerminalWaitResult >;
	stop( options: { siteId: string; id: string; close?: boolean } ): Promise< TerminalInfo | null >;
}

export type AgentTerminalMethod = keyof AgentTerminals;

// A terminal app's colors, `#rrggbb`. What its config leaves out is absent, and the terminal tab
// keeps its own color there.
export interface TerminalColors {
	background?: string;
	foreground?: string;
	cursor?: string;
	cursorText?: string;
	selectionBackground?: string;
	selectionForeground?: string;
	// The 16 ANSI colors by number, black to bright white.
	ansi: ( string | undefined )[];
}

/** How the person's own terminal app looks, for the terminal tab to match. */
export interface TerminalLook {
	// The app it comes from.
	source: string;
	fontFamily?: string;
	// In CSS pixels.
	fontSize?: number;
	light?: TerminalColors;
	dark?: TerminalColors;
}

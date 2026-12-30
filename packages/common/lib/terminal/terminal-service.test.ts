import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	MAX_TERMINALS,
	createAgentTerminals,
	createTerminalService,
	resolveShell,
	type PtyProcess,
} from './terminal-service';
import type { TerminalEvent } from './types';

function createFakePty() {
	const dataListeners: Array< ( data: string ) => void > = [];
	const exitListeners: Array< ( event: { exitCode: number } ) => void > = [];
	const pty = {
		written: [] as string[],
		killed: false,
		size: null as { cols: number; rows: number } | null,
		onData: ( listener: ( data: string ) => void ) => dataListeners.push( listener ),
		onExit: ( listener: ( event: { exitCode: number } ) => void ) => exitListeners.push( listener ),
		write: ( data: string ) => pty.written.push( data ),
		resize: ( cols: number, rows: number ) => {
			pty.size = { cols, rows };
		},
		kill: () => {
			pty.killed = true;
		},
		print: ( data: string ) => dataListeners.forEach( ( listener ) => listener( data ) ),
		exit: ( exitCode: number ) => exitListeners.forEach( ( listener ) => listener( { exitCode } ) ),
	};
	return pty satisfies PtyProcess;
}

function setup() {
	const events: TerminalEvent[] = [];
	const ptys: Array< ReturnType< typeof createFakePty > > = [];
	const spawned: Array< { file: string; args: string[]; cwd: string } > = [];
	const sizes: Array< { cols: number; rows: number } > = [];
	let nextId = 0;
	const service = createTerminalService( {
		spawn: ( file, args, options ) => {
			spawned.push( { file, args, cwd: options.cwd } );
			sizes.push( { cols: options.cols, rows: options.rows } );
			const pty = createFakePty();
			ptys.push( pty );
			return pty;
		},
		shell: resolveShell( 'darwin', { SHELL: '/bin/zsh' } ),
		env: { PATH: '/usr/bin', TERM: 'dumb' },
		emit: ( event ) => events.push( event ),
		createId: () => `t${ ++nextId }`,
	} );
	return { service, events, ptys, spawned, sizes };
}

// The headless screen parses on a timer, so a read settles only once timers run.
async function settled< T >( promise: Promise< T >, ms = 50 ): Promise< T > {
	await vi.advanceTimersByTimeAsync( ms );
	return promise;
}

describe( 'terminal service', () => {
	beforeEach( () => {
		vi.useFakeTimers();
	} );
	afterEach( () => {
		vi.useRealTimers();
	} );

	it( 'opens a shell in the site folder and tells its clients', () => {
		const { service, events, spawned } = setup();

		const terminal = service.open( { siteId: 'site-1', cwd: '/sites/one', openedBy: 'user' } );

		expect( spawned ).toEqual( [ { file: '/bin/zsh', args: [ '-l' ], cwd: '/sites/one' } ] );
		expect( terminal ).toMatchObject( { siteId: 'site-1', status: 'idle', exitCode: null } );
		expect( events ).toEqual( [ { type: 'opened', terminal } ] );
	} );

	it( 'runs a command line and ends with its exit status', async () => {
		const { service, ptys, spawned } = setup();

		const terminal = service.open( {
			siteId: 'site-1',
			cwd: '/sites/one',
			command: 'npm test',
			openedBy: 'agent',
		} );
		expect( spawned[ 0 ].args ).toEqual( [ '-l', '-i', '-c', 'npm test' ] );
		expect( terminal ).toMatchObject( { status: 'working', title: 'npm test' } );

		const waiting = service.wait( terminal.id, { until: 'exit', timeoutMs: 60_000 } );
		ptys[ 0 ].print( '2 failed\r\n' );
		ptys[ 0 ].exit( 3 );

		const result = await settled( waiting );
		expect( result.reason ).toBe( 'exit' );
		expect( result.terminal ).toMatchObject( { status: 'error', exitCode: 3 } );
		expect( result.text ).toBe( '2 failed' );
	} );

	it( 'reads the screen as plain text, without escape codes', async () => {
		const { service, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );

		ptys[ 0 ].print( '\x1b[31mhello\x1b[0m\r\nworld\r\n' );

		expect( ( await settled( service.read( id ) ) ).text ).toBe( 'hello\nworld' );
	} );

	it( 'sends output to the pane in batches and keeps it for a pane that opens late', async () => {
		const { service, events, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );

		ptys[ 0 ].print( 'one ' );
		ptys[ 0 ].print( 'two' );
		await vi.advanceTimersByTimeAsync( 50 );

		expect( events.filter( ( event ) => event.type === 'data' ) ).toEqual( [
			{ type: 'data', id, data: 'one two', offset: 0 },
		] );
		expect( service.snapshot( id ) ).toMatchObject( { output: 'one two', end: 7 } );

		ptys[ 0 ].print( '!' );
		await vi.advanceTimersByTimeAsync( 50 );
		expect( events.at( -1 ) ).toEqual( { type: 'data', id, data: '!', offset: 7 } );
	} );

	it( 'shows the status a program reports, until the process ends', async () => {
		const { service, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );
		const status = async () => ( await settled( service.read( id ) ) ).terminal.status;

		ptys[ 0 ].print( '\x1b]7501;state=blocked:kind=permission\x07' );
		expect( await status() ).toBe( 'blocked' );

		ptys[ 0 ].print( '\x1b]7501;state=clear\x07' );
		expect( await status() ).toBe( 'idle' );

		ptys[ 0 ].print( '\x1b]7501;state=working\x07' );
		expect( await status() ).toBe( 'working' );

		ptys[ 0 ].exit( 0 );
		expect( await status() ).toBe( 'done' );
	} );

	it( 'takes the title a shell gives its tab, as a program name when it is a program path', async () => {
		const { service, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/sites/one', openedBy: 'user' } );
		const title = () => service.list( 'site-1' ).find( ( terminal ) => terminal.id === id )?.title;

		ptys[ 0 ].print( '\x1b]0;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\x07' );
		await vi.advanceTimersByTimeAsync( 50 );
		expect( title() ).toBe( 'powershell' );

		ptys[ 0 ].print( '\x1b]0;~/sites/one\x07' );
		await vi.advanceTimersByTimeAsync( 50 );
		expect( title() ).toBe( '~/sites/one' );
	} );

	it( 'follows the prompt marks of a shell', async () => {
		const { service, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );
		const status = async () => ( await settled( service.read( id ) ) ).terminal.status;

		ptys[ 0 ].print( '\x1b]133;C\x07' );
		expect( await status() ).toBe( 'working' );

		ptys[ 0 ].print( '\x1b]133;D;1\x07' );
		expect( await status() ).toBe( 'error' );

		ptys[ 0 ].print( '\x1b]133;C\x07\x1b]133;A\x07' );
		expect( await status() ).toBe( 'idle' );
	} );

	it( 'waits for text, for quiet output, and gives up at the time limit', async () => {
		const { service, ptys } = setup();
		const { id } = service.open( {
			siteId: 'site-1',
			cwd: '/',
			command: 'dev',
			openedBy: 'agent',
		} );

		const forText = service.wait( id, { until: 'exit', text: 'ready', timeoutMs: 60_000 } );
		ptys[ 0 ].print( 'server ready on :8881\r\n' );
		expect( ( await settled( forText ) ).reason ).toBe( 'text' );

		const forQuiet = service.wait( id, { until: 'output', timeoutMs: 60_000 } );
		expect( ( await settled( forQuiet, 2000 ) ).reason ).toBe( 'output' );

		const forExit = service.wait( id, { until: 'exit', timeoutMs: 5000 } );
		expect( ( await settled( forExit, 6000 ) ).reason ).toBe( 'timeout' );
	} );

	it( 'closes a terminal: the process is killed and waiters stop', async () => {
		const { service, events, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );
		const waiting = service.wait( id, { until: 'exit', timeoutMs: 60_000 } );

		service.close( id );

		expect( ptys[ 0 ].killed ).toBe( true );
		expect( events.at( -1 ) ).toEqual( { type: 'closed', id } );
		expect( service.list() ).toEqual( [] );
		expect( ( await settled( waiting ) ).reason ).toBe( 'closed' );
	} );

	it( 'resizes the process and the screen together', () => {
		const { service, ptys } = setup();
		const { id } = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user' } );

		service.resize( id, 120, 40 );

		expect( ptys[ 0 ].size ).toEqual( { cols: 120, rows: 40 } );
		expect( service.list()[ 0 ] ).toMatchObject( { cols: 120, rows: 40 } );
	} );

	it( 'starts a shell that waits for its pane at the size the pane gives', async () => {
		const { service, sizes, ptys, events } = setup();
		const { id } = service.open( {
			siteId: 'site-1',
			cwd: '/',
			openedBy: 'user',
			awaitSize: true,
		} );

		expect( sizes ).toEqual( [] );
		expect( events ).toMatchObject( [ { type: 'opened' } ] );

		service.resize( id, 72, 20 );

		expect( sizes ).toEqual( [ { cols: 72, rows: 20 } ] );
		expect( ptys[ 0 ].size ).toBeNull();
		await vi.advanceTimersByTimeAsync( 5000 );
		expect( sizes ).toHaveLength( 1 );
	} );

	it( 'starts a waiting shell when the pane gives the size it already has', () => {
		const { service, sizes } = setup();
		const { id, cols, rows } = service.open( {
			siteId: 'site-1',
			cwd: '/',
			openedBy: 'user',
			awaitSize: true,
		} );

		service.resize( id, cols, rows );

		expect( sizes ).toEqual( [ { cols, rows } ] );
	} );

	it( 'starts a waiting shell without a pane: after a short wait, or at once when typed to', async () => {
		const { service, sizes, ptys } = setup();
		service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user', awaitSize: true } );
		const typed = service.open( { siteId: 'site-1', cwd: '/', openedBy: 'user', awaitSize: true } );

		service.write( typed.id, 'ls\r' );

		expect( sizes ).toHaveLength( 1 );
		expect( ptys[ 0 ].written ).toEqual( [ 'ls\r' ] );

		await vi.advanceTimersByTimeAsync( 2000 );

		expect( sizes ).toHaveLength( 2 );
	} );

	it( 'starts no process for a waiting shell that is closed first', async () => {
		const { service, sizes, events } = setup();
		const { id } = service.open( {
			siteId: 'site-1',
			cwd: '/',
			openedBy: 'user',
			awaitSize: true,
		} );
		const started = service.started( id );

		service.close( id );
		await vi.advanceTimersByTimeAsync( 5000 );

		await expect( started ).resolves.toBeUndefined();
		expect( sizes ).toEqual( [] );
		expect( events.at( -1 ) ).toEqual( { type: 'closed', id } );
	} );

	it( 'refuses more terminals than its limit', () => {
		const { service } = setup();
		for ( let count = 0; count < MAX_TERMINALS; count++ ) {
			service.open( { siteId: 'site-1', cwd: '/', openedBy: 'agent' } );
		}

		expect( () => service.open( { siteId: 'site-1', cwd: '/', openedBy: 'agent' } ) ).toThrow(
			'Too many terminals'
		);
	} );
} );

describe( 'shell', () => {
	it( "runs a command line in the user's shell, as a login shell", () => {
		const shell = resolveShell( 'darwin', { SHELL: '/bin/fish' } );

		expect( shell.file ).toBe( '/bin/fish' );
		expect( shell.command( 'npm test' ) ).toEqual( [ '-l', '-i', '-c', 'npm test' ] );
	} );

	it( 'runs a command line in PowerShell on Windows and keeps its exit status', () => {
		const shell = resolveShell( 'win32', {} );

		expect( shell.file ).toBe( 'powershell.exe' );
		expect( shell.command( 'npm test' ).at( -1 ) ).toBe(
			'npm test; if ( -not $? ) { if ( $LASTEXITCODE ) { exit $LASTEXITCODE }; exit 1 }'
		);
	} );
} );

describe( 'agent terminals', () => {
	beforeEach( () => {
		vi.useFakeTimers();
	} );
	afterEach( () => {
		vi.useRealTimers();
	} );

	function setupAgent() {
		const context = setup();
		const agent = createAgentTerminals( context.service, async ( siteId ) => `/sites/${ siteId }` );
		return { ...context, agent };
	}

	it( 'starts terminals in the folder of the site it names', async () => {
		const { agent, spawned } = setupAgent();

		const terminal = await agent.run( { siteId: 'one', command: 'ls' } );

		expect( spawned[ 0 ].cwd ).toBe( '/sites/one' );
		expect( terminal ).toMatchObject( { siteId: 'one', openedBy: 'agent', command: 'ls' } );
	} );

	it( 'types text and then presses the named keys', async () => {
		const { agent, ptys } = setupAgent();
		const { id } = await settled( agent.open( { siteId: 'one' } ), 2000 );

		await agent.sendKeys( { siteId: 'one', id, text: 'y', keys: [ 'enter', 'ctrl+c' ] } );

		expect( ptys[ 0 ].written ).toEqual( [ 'y\r\x03' ] );
		await expect( agent.sendKeys( { siteId: 'one', id, keys: [ 'entr' ] } ) ).rejects.toThrow(
			'Unknown key'
		);
	} );

	it( "opens a shell once it has started, at its pane's size when a pane shows it", async () => {
		const { agent, service, sizes } = setupAgent();
		let opened = false;
		const open = agent.open( { siteId: 'one' } ).then( ( terminal ) => {
			opened = true;
			return terminal;
		} );
		await vi.advanceTimersByTimeAsync( 100 );

		expect( opened ).toBe( false );
		expect( sizes ).toEqual( [] );

		service.resize( service.list( 'one' )[ 0 ].id, 64, 18 );

		expect( await settled( open, 0 ) ).toMatchObject( { cols: 64, rows: 18, openedBy: 'agent' } );
		expect( sizes ).toEqual( [ { cols: 64, rows: 18 } ] );
	} );

	it( 'reaches no terminal of another site', async () => {
		const { agent, service, ptys } = setupAgent();
		const other = service.open( { siteId: 'two', cwd: '/sites/two', openedBy: 'user' } );

		expect( await agent.list( 'one' ) ).toEqual( [] );
		await expect( agent.read( { siteId: 'one', id: other.id } ) ).rejects.toThrow( 'no terminal' );
		await expect( agent.sendKeys( { siteId: 'one', id: other.id, text: 'rm' } ) ).rejects.toThrow(
			'no terminal'
		);
		await expect( agent.stop( { siteId: 'one', id: other.id, close: true } ) ).rejects.toThrow(
			'no terminal'
		);
		expect( ptys[ 0 ].written ).toEqual( [] );
		expect( service.list( 'two' ) ).toHaveLength( 1 );
	} );

	it( 'stops with Ctrl-C, and closes when asked to', async () => {
		const { agent, service, ptys } = setupAgent();
		const { id } = await agent.run( { siteId: 'one', command: 'npm run dev' } );

		expect( await agent.stop( { siteId: 'one', id } ) ).toMatchObject( { id } );
		expect( ptys[ 0 ].written ).toEqual( [ '\x03' ] );

		expect( await agent.stop( { siteId: 'one', id, close: true } ) ).toBeNull();
		expect( service.list() ).toEqual( [] );
	} );
} );

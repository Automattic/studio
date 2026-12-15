/**
 * @vitest-environment node
 */
import path from 'node:path';
import { vi } from 'vitest';
import { openMacosTerminal } from '../user-settings/open-macos-terminal';

const { execFileMock, existsSyncMock } = vi.hoisted( () => ( {
	execFileMock: vi.fn(),
	existsSyncMock: vi.fn(),
} ) );

vi.mock( 'node:child_process', () => ( { execFile: execFileMock } ) );
vi.mock( 'node:fs', () => ( { default: { existsSync: existsSyncMock } } ) );
vi.mock( 'node:os', () => ( { default: { homedir: () => '/Users/example' } } ) );

const SITE = '/Users/example/Studio/my site';
// Joined as the launcher joins it, so the tests also pass where the separator is a backslash.
const HERDR = path.join( '/Applications', 'Herdr.app', 'Contents', 'MacOS', 'Herdr' );

type ExecCallback = ( error: Error | null, stdout: string ) => void;

// Answers each `execFile` call with the next stdout, or fails it when given an Error.
function answerWith( ...answers: ( string | Error )[] ) {
	execFileMock.mockImplementation( ( _file: string, _args: string[], callback: ExecCallback ) => {
		const answer = answers.length > 1 ? answers.shift() : answers[ 0 ];
		if ( answer instanceof Error ) {
			callback( answer, '' );
		} else {
			callback( null, answer ?? '' );
		}
	} );
}

describe( 'openMacosTerminal', () => {
	beforeEach( () => {
		vi.useFakeTimers();
		execFileMock.mockReset();
		existsSyncMock.mockImplementation( ( file: string ) => file === HERDR );
	} );

	afterEach( () => {
		vi.useRealTimers();
	} );

	it.each( [
		[ 'cmux', 'com.cmuxterm.app' ],
		[ 'rex', 'com.superlogical.rex' ],
	] as const )( 'hands the folder to %s by bundle ID', async ( terminal, bundleId ) => {
		answerWith( '' );

		await openMacosTerminal( terminal, SITE );

		expect( execFileMock ).toHaveBeenCalledTimes( 1 );
		expect( execFileMock ).toHaveBeenCalledWith(
			'open',
			[ '-b', bundleId, SITE ],
			expect.any( Function )
		);
	} );

	it( 'starts Herdr, then opens the folder as a new space', async () => {
		answerWith( '', '{ "space": "sp1" }' );

		await openMacosTerminal( 'herdr', SITE );

		expect( execFileMock ).toHaveBeenNthCalledWith(
			1,
			'open',
			[ '-b', 'dev.herdr.app' ],
			expect.any( Function )
		);
		expect( execFileMock ).toHaveBeenNthCalledWith(
			2,
			HERDR,
			[ 'do', 'space.new', '--folder', SITE ],
			expect.any( Function )
		);
	} );

	it( 'retries while a Herdr that has just started refuses commands', async () => {
		answerWith(
			'',
			new Error( 'no Herdr window' ),
			'{ "error": "the window did not answer" }',
			'{ "space": "sp1" }'
		);

		const opening = openMacosTerminal( 'herdr', SITE );
		await vi.runAllTimersAsync();
		await opening;

		expect( execFileMock ).toHaveBeenCalledTimes( 4 );
	} );

	it( 'fails with the reason Herdr gave when it never opens the folder', async () => {
		answerWith( '', '{ "error": "the window did not answer" }' );

		const opening = openMacosTerminal( 'herdr', SITE );
		const failure = expect( opening ).rejects.toThrow( 'the window did not answer' );
		await vi.runAllTimersAsync();
		await failure;
	} );

	it( 'only starts Herdr when its command line is not where expected', async () => {
		existsSyncMock.mockReturnValue( false );
		answerWith( '' );

		await openMacosTerminal( 'herdr', SITE );

		expect( execFileMock ).toHaveBeenCalledTimes( 1 );
	} );
} );

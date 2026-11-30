import { execFile } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { openInTerminal, openPath, openUrl } from './open-in-os';

vi.mock( 'node:child_process', () => ( {
	execFile: vi.fn(
		(
			_command: string,
			_args: string[],
			optionsOrCallback: unknown,
			callback?: ( error: Error | null, stdout: string, stderr: string ) => void
		) => {
			if ( typeof optionsOrCallback === 'function' ) optionsOrCallback( null, '', '' );
			else callback?.( null, '', '' );
		}
	),
} ) );

afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
} );

it( 'launches Windows openers and terminals from the system directory', async () => {
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
	vi.stubEnv( 'SystemRoot', 'C:\\Windows' );
	await openUrl( 'https://example.com' );
	await openPath( 'C:\\site' );
	await openInTerminal( 'terminal', 'C:\\site' );
	expect( vi.mocked( execFile ).mock.calls.map( ( call ) => call[ 0 ] ) ).toEqual( [
		'C:\\Windows\\System32\\rundll32.exe',
		'C:\\Windows\\explorer.exe',
		'C:\\Windows\\System32\\cmd.exe',
	] );
	expect( execFile ).toHaveBeenLastCalledWith(
		'C:\\Windows\\System32\\cmd.exe',
		[ '/c', 'start', 'Command Prompt', 'C:\\Windows\\System32\\cmd.exe' ],
		{ cwd: 'C:\\site' },
		expect.any( Function )
	);
} );

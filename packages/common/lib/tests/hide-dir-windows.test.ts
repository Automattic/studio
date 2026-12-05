import { execFile } from 'child_process';
import path from 'path';
import { afterEach, expect, it, vi } from 'vitest';
import { hideDirectoryOnWindows, isDirectoryHiddenOnWindows } from '../hide-dir-windows';

vi.mock( 'child_process', () => ( { execFile: vi.fn() } ) );

afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
} );

it( 'checks and hides directories using the Windows system executable', async () => {
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
	vi.stubEnv( 'SystemRoot', 'D:\\Windows' );
	const directory = path.resolve( 'site' );
	vi.mocked( execFile ).mockImplementation( ( (
		_command: string,
		_args: string[],
		callback: ( error: Error | null, stdout: string, stderr: string ) => void
	) => {
		callback( null, `     H  ${ directory }`, '' );
	} ) as typeof execFile );

	expect( await isDirectoryHiddenOnWindows( directory ) ).toBe( true );
	await hideDirectoryOnWindows( directory );
	expect( execFile ).toHaveBeenNthCalledWith(
		1,
		'D:\\Windows\\System32\\attrib.exe',
		[ directory ],
		expect.any( Function )
	);
	expect( execFile ).toHaveBeenNthCalledWith(
		2,
		'D:\\Windows\\System32\\attrib.exe',
		[ '+H', directory ],
		expect.any( Function )
	);
} );

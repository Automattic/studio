import { afterEach, expect, it, vi } from 'vitest';
import { getWindowsSystemExecutable } from '../windows-system-executable';

afterEach( () => vi.unstubAllEnvs() );

it.each( [
	[ 'attrib.exe', 'System32\\attrib.exe' ],
	[ 'cmd.exe', 'System32\\cmd.exe' ],
	[ 'explorer.exe', 'explorer.exe' ],
	[ 'powershell.exe', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe' ],
	[ 'reg.exe', 'System32\\reg.exe' ],
	[ 'rundll32.exe', 'System32\\rundll32.exe' ],
	[ 'taskkill.exe', 'System32\\taskkill.exe' ],
] as const )( 'resolves %s under the Windows installation', ( executable, relativePath ) => {
	vi.stubEnv( 'SystemRoot', 'D:\\Windows' );
	expect( getWindowsSystemExecutable( executable ) ).toBe( `D:\\Windows\\${ relativePath }` );
} );

it( 'uses the default Windows installation if SystemRoot is unset', () => {
	vi.stubEnv( 'SystemRoot', undefined );
	expect( getWindowsSystemExecutable( 'attrib.exe' ) ).toBe( 'C:\\Windows\\System32\\attrib.exe' );
} );

it.each( [ '.', 'Windows', '\\Windows', 'C:Windows' ] )(
	'rejects a SystemRoot that depends on the working directory: %s',
	( systemRoot ) => {
		vi.stubEnv( 'SystemRoot', systemRoot );
		expect( () => getWindowsSystemExecutable( 'attrib.exe' ) ).toThrow();
	}
);

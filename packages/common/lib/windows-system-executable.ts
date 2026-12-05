import path from 'node:path';

type WindowsSystemExecutable =
	| 'attrib.exe'
	| 'cmd.exe'
	| 'explorer.exe'
	| 'powershell.exe'
	| 'reg.exe'
	| 'rundll32.exe'
	| 'taskkill.exe';

export function getWindowsSystemExecutable( executable: WindowsSystemExecutable ): string {
	const systemRoot = process.env.SystemRoot || 'C:\\Windows';
	if ( ! path.win32.isAbsolute( systemRoot ) || path.win32.parse( systemRoot ).root === '\\' ) {
		throw new Error( 'SystemRoot must be an absolute Windows path' );
	}
	if ( executable === 'explorer.exe' ) {
		return path.win32.join( systemRoot, executable );
	}
	if ( executable === 'powershell.exe' ) {
		return path.win32.join( systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', executable );
	}
	return path.win32.join( systemRoot, 'System32', executable );
}

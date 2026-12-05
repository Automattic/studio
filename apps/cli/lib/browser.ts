import { spawn } from 'child_process';
import { getWindowsSystemExecutable } from '@studio/common/lib/windows-system-executable';

export async function openBrowser( url: string ): Promise< void > {
	const platform = process.platform;
	let cmd: string;
	let args: string[];

	switch ( platform ) {
		case 'darwin':
			cmd = 'open';
			args = [ url ];
			break;
		case 'win32':
			cmd = getWindowsSystemExecutable( 'powershell.exe' );
			args = [
				'-NoProfile',
				'-NonInteractive',
				'-ExecutionPolicy',
				'Bypass',
				'-Command',
				'Start',
				`"${ url }"`,
			];
			break;
		case 'linux':
			cmd = 'xdg-open';
			args = [ url ];
			break;
		default:
			return Promise.reject( new Error( 'Unsupported platform' ) );
	}

	return new Promise( ( resolve, reject ) => {
		const child = spawn( cmd, args );

		child.on( 'error', reject );

		child.on( 'exit', ( code ) => {
			if ( code === 0 ) {
				resolve();
			} else {
				reject( new Error( 'Failed to open browser' ) );
			}
		} );
	} );
}

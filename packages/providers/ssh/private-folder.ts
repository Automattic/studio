import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify( execFile );

// One of Windows' own programs, which an app's PATH doesn't always include, or has another program
// of the same name before, such as Git's `whoami`.
export function windowsExecutable( ...segments: string[] ): string | undefined {
	// A worker's copy of the environment is case-sensitive, and Git Bash names it SYSTEMROOT.
	const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
	const file =
		process.platform === 'win32' && root ? path.join( root, 'System32', ...segments ) : undefined;
	return file && existsSync( file ) ? file : undefined;
}

const SYSTEM = 'S-1-5-18';
const ADMINISTRATORS = 'S-1-5-32-544';

/**
 * Leaves a folder on Windows, and what is then created in it, to this user, the system and
 * administrators, the only ones OpenSSH accepts on a private key. Windows ignores POSIX modes: a
 * folder otherwise takes the access its parent gives, and a temporary folder can give it to others.
 * Resolves to whether it could.
 */
export async function restrictWindowsFolder( folder: string ): Promise< boolean > {
	try {
		const { stdout } = await run(
			windowsExecutable( 'whoami.exe' ) ?? 'whoami',
			[ '/user', '/fo', 'csv', '/nh' ],
			{ windowsHide: true }
		);
		const user = /"(S-[\d-]+)"\s*$/.exec( stdout )?.[ 1 ];
		if ( ! user ) {
			return false;
		}
		await run(
			windowsExecutable( 'icacls.exe' ) ?? 'icacls',
			[
				folder,
				'/inheritance:r',
				'/grant:r',
				...[ user, SYSTEM, ADMINISTRATORS ].map( ( sid ) => `*${ sid }:(OI)(CI)F` ),
			],
			{ windowsHide: true }
		);
		return true;
	} catch {
		return false;
	}
}

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
	findEditorExecutable,
	findWindowsPath,
	openInMacApp,
	spawnDetached,
} from '@studio/common/lib/user-settings/app-paths';
import { SUPPORTED_EDITORS, supportedEditorConfig } from '@studio/common/lib/user-settings/editor';
import { openLinuxTerminal } from '@studio/common/lib/user-settings/open-linux-terminal';
import { openMacosTerminal } from '@studio/common/lib/user-settings/open-macos-terminal';
import {
	getWindowsTerminalLaunch,
	SUPPORTED_TERMINALS,
} from '@studio/common/lib/user-settings/terminal';
import type { SupportedEditor } from '@studio/common/lib/user-settings/editor';
import type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';

/**
 * The browser can't touch the filesystem, but the local server runs on the
 * user's own machine, so "open in Finder / editor / terminal" still works — the
 * server just delegates to the OS instead of Electron's `shell`. The launch
 * targets (bundle IDs, $PATH commands, Windows paths) come from the same shared
 * `@studio/common/lib/user-settings` config the desktop uses; only the syscall
 * differs (Electron `shell.openPath` → `child_process`), the same runtime seam
 * as IPC-vs-HTTP. App DETECTION is shared (`installed-apps.ts`); this file is
 * only the launch side. macOS is exercised by `studio ui`; the Windows/Linux
 * branches mirror the desktop handlers but aren't covered here.
 */

const execFileAsync = promisify( execFile );

export function isEditor( key: string ): key is SupportedEditor {
	return ( SUPPORTED_EDITORS as readonly string[] ).includes( key );
}

export function isTerminal( key: string ): key is SupportedTerminal {
	return ( SUPPORTED_TERMINALS as readonly string[] ).includes( key );
}

export async function openUrl( url: string ): Promise< void > {
	if ( process.platform === 'darwin' ) {
		await execFileAsync( 'open', [ url ] );
	} else if ( process.platform === 'win32' ) {
		await execFileAsync( 'rundll32.exe', [ 'url.dll,FileProtocolHandler', url ] );
	} else {
		await execFileAsync( 'xdg-open', [ url ] );
	}
}

// Open a path in the OS file manager (the desktop's Electron `shell.openPath`).
export async function openPath( target: string ): Promise< void > {
	if ( process.platform === 'darwin' ) {
		await execFileAsync( 'open', [ target ] );
		return;
	}
	if ( process.platform === 'win32' ) {
		// explorer.exe returns a non-zero exit code even on success.
		await execFileAsync( 'explorer', [ target ] ).catch( () => undefined );
		return;
	}
	await execFileAsync( 'xdg-open', [ target ] );
}

export async function openInEditor( editor: SupportedEditor, target: string ): Promise< void > {
	const config = supportedEditorConfig[ editor ];
	if ( process.platform === 'darwin' ) {
		await openInMacApp( config.macOSBundleIds, [ target ] );
		return;
	}
	const executable = findEditorExecutable( editor );
	if ( executable ) {
		await execFileAsync( executable, [ target ] );
		return;
	}
	// Fall back to the editor's URL scheme via the OS opener.
	await openUrl( config.url( target ) );
}

export async function openInTerminal(
	terminal: SupportedTerminal,
	target: string
): Promise< void > {
	if ( process.platform === 'darwin' ) {
		await openMacosTerminal( terminal, target );
		return;
	}
	if ( process.platform === 'win32' ) {
		const launch = getWindowsTerminalLaunch( terminal, target, findWindowsPath );
		if ( launch ) {
			await spawnDetached( launch.file, launch.args, { cwd: launch.cwd } );
			return;
		}
		await execFileAsync(
			'cmd',
			[ '/c', 'start', 'Command Prompt', process.env.ComSpec || 'cmd.exe' ],
			{
				cwd: target,
			}
		);
		return;
	}
	await openLinuxTerminal( terminal, target );
}

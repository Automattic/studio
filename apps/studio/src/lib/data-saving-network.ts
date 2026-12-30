import { app } from 'electron';
import { execFile } from 'child_process';
import path from 'path';

const POWERSHELL_TIMEOUT_MS = 10_000;

// Prints the cost type of the connection Windows routes internet traffic through.
const WINDOWS_CONNECTION_COST_SCRIPT = [
	'[void][Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]',
	'[Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile().GetConnectionCost().NetworkCostType',
].join( '; ' );

function isWindowsConnectionMetered(): Promise< boolean > {
	return new Promise( ( resolve ) => {
		execFile(
			'powershell.exe',
			[ '-NoProfile', '-NonInteractive', '-Command', WINDOWS_CONNECTION_COST_SCRIPT ],
			{ timeout: POWERSHELL_TIMEOUT_MS, windowsHide: true },
			( error, stdout ) => resolve( ! error && /^(Fixed|Variable)$/.test( stdout.trim() ) )
		);
	} );
}

async function isMacConnectionInLowDataMode(): Promise< boolean > {
	try {
		// Built into packaged apps only (see forge.config.ts), so a development run finds none.
		const bridge = require( path.join( app.getAppPath(), 'native', 'network-path.node' ) ) as {
			isConstrained(): Promise< boolean >;
		};
		return await bridge.isConstrained();
	} catch {
		return false;
	}
}

/**
 * Whether the user asked the system to spare data on the current connection: Low Data Mode on
 * macOS, a metered connection on Windows. False when it can't be told, so updates keep
 * downloading by default.
 */
export async function isDataSavingNetwork(): Promise< boolean > {
	if ( process.platform === 'darwin' ) {
		return isMacConnectionInLowDataMode();
	}
	if ( process.platform === 'win32' ) {
		return isWindowsConnectionMetered();
	}
	return false;
}

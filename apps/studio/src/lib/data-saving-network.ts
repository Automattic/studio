import { app } from 'electron';
import path from 'path';

/**
 * Whether the user asked the system to spare data on the current connection (Low Data Mode on
 * macOS). False when it can't be told, so updates keep downloading by default.
 */
export async function isDataSavingNetwork(): Promise< boolean > {
	if ( process.platform !== 'darwin' ) {
		return false;
	}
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIpcConnector } from './ipc';

describe( 'import connector contracts', () => {
	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'calls the Electron import IPC with positional arguments and starts the site', async () => {
		const importSite = vi.fn( async () => undefined );
		Object.assign( window, {
			ipcApi: { importSite },
			ipcListener: {},
		} );
		const connector = createIpcConnector();

		await connector.importSiteFromBackup( 'site-1', '/tmp/backup.sql', {
			suppressTracksEvent: true,
		} );

		expect( importSite ).toHaveBeenCalledWith( 'site-1', '/tmp/backup.sql', {
			alwaysStartServer: true,
			showErrorModal: false,
			showNotification: false,
			suppressTracksEvent: true,
		} );
	} );
} );

import { app } from 'electron';
import { updateConfig } from '@studio/common/lib/config/store';
import { vi } from 'vitest';
import { recordDesktopCli } from 'src/modules/cli/lib/unix-installation-manager';
import type { Config } from '@studio/common/lib/config/schema';

vi.mock( '@studio/common/lib/config/store', () => ( { updateConfig: vi.fn() } ) );

async function recordedFor( installed: boolean, externallyManaged: boolean ) {
	const config = { install: { desktopCli: { version: '1.0.0', launcherPath: 'old' } } };
	vi.mocked( updateConfig ).mockImplementationOnce( async ( update ) => {
		await update( config as Config );
	} );
	await recordDesktopCli( {
		isCliInstalled: async () => installed,
		isCliExternallyManaged: async () => externallyManaged,
		installCliWithConfirmation: vi.fn(),
		uninstallCliWithConfirmation: vi.fn(),
	} );
	return config.install.desktopCli;
}

describe( 'recordDesktopCli', () => {
	beforeEach( () => {
		vi.mocked( app.getVersion ).mockReturnValue( '2.6.0' );
	} );

	it( "records the app's version when studio runs the app's CLI", async () => {
		expect( await recordedFor( true, false ) ).toEqual( {
			version: '2.6.0',
			launcherPath: expect.stringMatching( /studio-cli\.(sh|bat)$/ ),
		} );
	} );

	it.each( [
		[ 'is not installed', false, false ],
		[ 'is a standalone install', true, true ],
	] )( 'clears the record when studio %s', async ( _, installed, externallyManaged ) => {
		expect( await recordedFor( installed, externallyManaged ) ).toBeUndefined();
	} );
} );

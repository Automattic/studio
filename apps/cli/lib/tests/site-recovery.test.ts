import { RECOVERY_HEADER } from '@studio/common/lib/php-error-recovery';
import { updateConfig } from '@studio/common/lib/config/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitCliEvent, isProcessRunning, stopProcess } from 'cli/lib/daemon-client';
import {
	getSiteRuntimeState,
	stopSiteRecovery,
	reconcileSiteRecovery,
} from 'cli/lib/site-recovery';
import type { ConfigSite } from '@studio/common/lib/config/schema';
vi.mock( 'cli/lib/daemon-client' );
vi.mock( '@studio/common/lib/config/store' );

const site: ConfigSite = {
	id: 'site-one',
	name: 'Site',
	path: '/site',
	phpVersion: '8.4',
	port: 8881,
	recoveryOwner: 'desktop',
	recoveryError: 'PHP Fatal error',
};
afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.clearAllMocks();
} );
describe( 'recovery ownership', () => {
	it( 'ignores a stale desktop record when a different listener took the port', async () => {
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValue(
					new Response( null, { headers: { [ RECOVERY_HEADER ]: 'another-site' } } )
				)
		);
		expect( await getSiteRuntimeState( site ) ).toEqual( { state: 'offline', running: false } );
		expect( updateConfig ).not.toHaveBeenCalled();
		expect( await stopSiteRecovery( site ) ).toBe( false );
		expect( stopProcess ).not.toHaveBeenCalled();
		expect( emitCliEvent ).not.toHaveBeenCalledWith(
			expect.objectContaining( { event: 'site-recovery-stop' } )
		);
	} );
	it( 'requests a desktop stop only for the identified site and waits for release', async () => {
		const listener = new Response( null, { headers: { [ RECOVERY_HEADER ]: site.id } } );
		const probe = vi
			.fn()
			.mockResolvedValueOnce( listener )
			.mockResolvedValueOnce( listener )
			.mockRejectedValue( new Error( 'closed' ) );
		vi.stubGlobal( 'fetch', probe );
		expect( await getSiteRuntimeState( site ) ).toMatchObject( {
			state: 'recovery',
			running: true,
		} );
		expect( await stopSiteRecovery( site ) ).toBe( true );
		expect( emitCliEvent ).toHaveBeenCalledWith( {
			event: 'site-recovery-stop',
			data: { siteId: site.id },
		} );
		expect( probe ).toHaveBeenCalledTimes( 3 );
	} );
	it( 'rejects a queued watcher retry after a stop or replacement', async () => {
		vi.stubEnv( 'STUDIO_RECOVERY_RETRY_PID', '123' );
		vi.mocked( isProcessRunning ).mockResolvedValueOnce( {
			name: 'studio-recovery-site-one',
			pmId: 1,
			status: 'online',
			pid: 456,
		} );
		await expect( reconcileSiteRecovery( site ) ).rejects.toThrow( /session has ended/ );
		expect( stopProcess ).not.toHaveBeenCalled();
	} );
} );

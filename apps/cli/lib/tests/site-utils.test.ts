import { readConfig } from '@studio/common/lib/config/store';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { vi, type Mock } from 'vitest';
import { openBrowser } from 'cli/lib/browser';
import {
	isProxyProcessRunning,
	listProcesses,
	startProxyProcess,
	stopProxyProcess,
} from 'cli/lib/daemon-client';
import {
	getSitesRunningStatus,
	openSiteInBrowser,
	setupCustomDomain,
	shouldOpenSiteInBrowser,
	stopProxyIfNoSitesNeedIt,
} from 'cli/lib/site-utils';
import { sudoExec } from 'cli/lib/sudo-exec';
import { getCliInstallKind } from 'cli/lib/update-notifier';
import { subscribeForReadyOrExit } from 'cli/lib/wordpress-server-manager';
import { Logger } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( '@studio/common/lib/config/store' );
vi.mock( 'cli/lib/browser' );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/sudo-exec' );
vi.mock( 'cli/lib/update-notifier' );
vi.mock( 'cli/lib/wordpress-server-manager' );

const site: ConfigSite = {
	id: 'site-1',
	name: 'Site',
	path: '/sites/site',
	port: 8881,
	phpVersion: '8.4',
};
const logger = {
	reportStart: vi.fn(),
	reportSuccess: vi.fn(),
} as unknown as Logger< LoggerAction >;

describe( 'setupCustomDomain on Linux', () => {
	const platform = process.platform;

	beforeEach( () => {
		Object.defineProperty( process, 'platform', { value: 'linux' } );
		( isProxyProcessRunning as Mock ).mockResolvedValue( undefined );
		( startProxyProcess as Mock ).mockResolvedValue( { pmId: 1 } );
		const waitFor = vi
			.fn()
			.mockRejectedValueOnce( new Error( 'listen EACCES: permission denied 127.0.0.1:80' ) )
			.mockResolvedValue( undefined );
		( subscribeForReadyOrExit as Mock ).mockResolvedValue( { waitFor, dispose: vi.fn() } );
	} );

	afterEach( () => {
		Object.defineProperty( process, 'platform', { value: platform } );
	} );

	it( 'grants the standalone Node ports 80 and 443 when Linux refuses them, then retries', async () => {
		( getCliInstallKind as Mock ).mockReturnValue( 'standalone' );
		( sudoExec as Mock ).mockResolvedValue( undefined );

		await setupCustomDomain( { ...site, customDomain: 'site.local' }, logger, {
			skipHostsUpdate: true,
		} );

		expect( sudoExec ).toHaveBeenCalledWith(
			`setcap 'cap_net_bind_service=+ep' '${ process.execPath }'`,
			expect.anything()
		);
		expect( startProxyProcess ).toHaveBeenCalledTimes( 2 );
	} );

	it( "keeps the proxy's error when the grant fails", async () => {
		( getCliInstallKind as Mock ).mockReturnValue( 'standalone' );
		( sudoExec as Mock ).mockRejectedValue( new Error( 'No authentication agent found.' ) );

		await expect(
			setupCustomDomain( { ...site, customDomain: 'site.local' }, logger, {
				skipHostsUpdate: true,
			} )
		).rejects.toThrow( 'listen EACCES: permission denied 127.0.0.1:80' );
		expect( startProxyProcess ).toHaveBeenCalledTimes( 1 );
	} );

	it( "leaves a Node that Studio doesn't own alone", async () => {
		( getCliInstallKind as Mock ).mockReturnValue( 'npm' );

		await expect(
			setupCustomDomain( { ...site, customDomain: 'site.local' }, logger, {
				skipHostsUpdate: true,
			} )
		).rejects.toThrow( 'Failed to start HTTP proxy server' );
		expect( sudoExec ).not.toHaveBeenCalled();
	} );
} );

describe( 'stopProxyIfNoSitesNeedIt', () => {
	beforeEach( () => {
		( isProxyProcessRunning as Mock ).mockResolvedValue( { name: 'studio-proxy', pmId: 0 } );
		( readConfig as Mock ).mockResolvedValue( {
			sites: [
				{ ...site, id: 'stopped', customDomain: 'stopped.local' },
				{ ...site, id: 'no-domain' },
				{ ...site, id: 'first', customDomain: 'first.local' },
				{ ...site, id: 'last', customDomain: 'last.local' },
			],
		} );
	} );

	it( 'stops the proxy when no other running site has a custom domain', async () => {
		( listProcesses as Mock ).mockResolvedValue( [
			{ name: 'studio-site-stopped', status: 'online' },
			{ name: 'studio-site-no-domain', status: 'online' },
			{ name: 'studio-site-first', status: 'stopped' },
		] );
		await stopProxyIfNoSitesNeedIt( 'stopped', logger );

		expect( stopProxyProcess ).toHaveBeenCalled();
	} );

	it( 'checks all remaining domains once and keeps the proxy for an online site without a saved PID', async () => {
		( listProcesses as Mock ).mockResolvedValue( [
			{ name: 'studio-site-last', status: 'online', pid: 100 },
		] );
		await stopProxyIfNoSitesNeedIt( 'stopped', logger );

		expect( listProcesses ).toHaveBeenCalledTimes( 1 );
		expect( stopProxyProcess ).not.toHaveBeenCalled();
	} );

	it( 'leaves the proxy running when the status check fails', async () => {
		( listProcesses as Mock ).mockRejectedValue( new Error( 'Connection closed' ) );

		await stopProxyIfNoSitesNeedIt( 'stopped', logger );

		expect( listProcesses ).toHaveBeenCalledTimes( 1 );
		expect( stopProxyProcess ).not.toHaveBeenCalled();
	} );

	it( 'stops without a second process list when all domain sites were stopped', async () => {
		await stopProxyIfNoSitesNeedIt( [ 'stopped', 'first', 'last' ], logger );

		expect( listProcesses ).not.toHaveBeenCalled();
		expect( stopProxyProcess ).toHaveBeenCalled();
	} );

	it( 'skips the site check when the proxy is offline', async () => {
		( isProxyProcessRunning as Mock ).mockResolvedValue( undefined );

		await stopProxyIfNoSitesNeedIt( 'stopped', logger );

		expect( readConfig ).not.toHaveBeenCalled();
		expect( listProcesses ).not.toHaveBeenCalled();
		expect( stopProxyProcess ).not.toHaveBeenCalled();
	} );
} );

describe( 'shouldOpenSiteInBrowser', () => {
	const originalIsTTY = Object.getOwnPropertyDescriptor( process.stdout, 'isTTY' );

	beforeEach( () => {
		Object.defineProperty( process.stdout, 'isTTY', { configurable: true, value: true } );
		vi.stubEnv( 'STUDIO_SKIP_BROWSER', undefined );
		vi.stubEnv( 'CI', undefined );
	} );

	afterEach( () => {
		if ( originalIsTTY ) {
			Object.defineProperty( process.stdout, 'isTTY', originalIsTTY );
		} else {
			Reflect.deleteProperty( process.stdout, 'isTTY' );
		}
		vi.unstubAllEnvs();
	} );

	it( 'allows opening the site in an interactive terminal by default', () => {
		expect( shouldOpenSiteInBrowser( false ) ).toBe( true );
	} );

	it.each( [ false, undefined ] )( 'skips when stdout.isTTY is %s', ( isTTY ) => {
		Object.defineProperty( process.stdout, 'isTTY', { value: isTTY } );

		expect( shouldOpenSiteInBrowser( false ) ).toBe( false );
	} );

	it( 'honors an explicit skip', () => {
		expect( shouldOpenSiteInBrowser( true ) ).toBe( false );
	} );

	it.each( [ '1', 'true', 'TrUe' ] )( 'skips when STUDIO_SKIP_BROWSER is %s', ( value ) => {
		vi.stubEnv( 'STUDIO_SKIP_BROWSER', value );

		expect( shouldOpenSiteInBrowser( false ) ).toBe( false );
	} );

	it.each( [ '', '0', 'false' ] )( 'does not skip for STUDIO_SKIP_BROWSER=%j', ( value ) => {
		vi.stubEnv( 'STUDIO_SKIP_BROWSER', value );

		expect( shouldOpenSiteInBrowser( false ) ).toBe( true );
	} );

	it( 'skips when CI is set to a nonempty value', () => {
		vi.stubEnv( 'CI', 'yes' );

		expect( shouldOpenSiteInBrowser( false ) ).toBe( false );
	} );
} );

describe( 'openSiteInBrowser', () => {
	it( 'opens the front page when the site has no landing page', async () => {
		await openSiteInBrowser( site );

		expect( openBrowser ).toHaveBeenCalledWith( 'http://localhost:8881/' );
	} );

	it( 'opens the Blueprint landing page through auto-login', async () => {
		await openSiteInBrowser( { ...site, landingPage: '/wp-admin/edit.php' } );

		expect( openBrowser ).toHaveBeenCalledWith(
			'http://localhost:8881/studio-auto-login?redirect_to=' +
				encodeURIComponent( 'http://localhost:8881/wp-admin/edit.php' )
		);
	} );
} );

describe( 'getSitesRunningStatus', () => {
	it( 'counts a saved site as running when its online process has the pid saved for it', async () => {
		( listProcesses as Mock ).mockResolvedValue( [
			{ name: 'studio-site-current', pmId: 0, status: 'online', pid: 200 },
			{ name: 'studio-site-stale', pmId: 1, status: 'online', pid: 300 },
		] );
		( readConfig as Mock ).mockResolvedValue( {
			sites: [
				{ ...site, id: 'current', latestCliPid: 200 },
				{ ...site, id: 'stale', latestCliPid: 299 },
				{ ...site, id: 'stopped' },
			],
		} );

		expect( await getSitesRunningStatus() ).toEqual(
			new Map( [
				[ 'current', true ],
				[ 'stale', false ],
				[ 'stopped', false ],
			] )
		);
	} );
} );

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wpcomSites } from '..';
import { RemoteSiteError } from '../../../errors';
import { openLiveSite } from '../../../ssh/live';
import { openSiteSsh } from '../../ssh-key';
import type { LiveSiteAccess } from '../../../types';
import type { SyncSite } from '../site';

vi.mock( '../../ssh-key' );
vi.mock( '../../../ssh/live' );

const site = { id: 42, url: 'https://acme.blog', hostingFeatures: true } as SyncSite;
const open = () => wpcomSites.openLive!( { token: 'token' }, site );

function fakeConnection() {
	const connection = {
		destination: 'acme.wordpress.com-studio@ssh.wp.com',
		[ Symbol.asyncDispose ]: vi.fn( async () => undefined ),
	};
	vi.mocked( openSiteSsh ).mockResolvedValue( connection as never );
	return connection;
}

function fakeServer() {
	const server = {
		path: '/srv/htdocs',
		url: site.url,
		drafts: '/srv/htdocs/.studio-sync/drafts',
		wpCli: vi.fn( async () => ( { exitCode: 0, stdout: '', stderr: '' } ) ),
		files: { write: vi.fn( async () => undefined ) },
		close: vi.fn( async () => undefined ),
	};
	vi.mocked( openLiveSite ).mockResolvedValue( server as unknown as LiveSiteAccess );
	return server;
}

beforeEach( () => {
	vi.resetAllMocks();
} );

describe( 'wpcomSites.openLive', () => {
	it( 'opens the site over SSH with the key its turns share, and purges the edge cache once a turn changed it', async () => {
		const connection = fakeConnection();
		const server = fakeServer();

		const live = ( await open() )!;
		await live.files.write( '/srv/htdocs/wp-content/themes/acme/style.css', 'body {}' );
		await live.close();

		expect( openSiteSsh ).toHaveBeenCalledWith( 'token', 42 );
		expect( openLiveSite ).toHaveBeenCalledWith( connection, site.url, undefined );
		expect( server.wpCli ).toHaveBeenCalledWith( [ 'edge-cache', 'purge', '--domain', '--yes' ] );
		expect( server.close ).toHaveBeenCalled();
		expect( connection[ Symbol.asyncDispose ] ).toHaveBeenCalled();
	} );

	it( 'leaves the cache alone after a turn that changed nothing', async () => {
		const connection = fakeConnection();
		const server = fakeServer();

		await ( await open() )!.close();

		expect( server.wpCli ).not.toHaveBeenCalled();
		expect( connection[ Symbol.asyncDispose ] ).toHaveBeenCalled();
	} );

	it( 'connects once more when the connection drops as it opens', async () => {
		fakeConnection();
		const server = fakeServer();
		const dropped = new RemoteSiteError( 'Closed unexpectedly', 'ssh_connect' );
		vi.mocked( openLiveSite ).mockRejectedValueOnce( dropped );

		await expect( open() ).resolves.toMatchObject( { drafts: server.drafts } );

		vi.mocked( openLiveSite ).mockRejectedValue( dropped );
		await expect( open() ).rejects.toThrow( dropped );
		expect( openLiveSite ).toHaveBeenCalledTimes( 4 );
	} );

	it( 'closes the connection when the server can’t be opened', async () => {
		const connection = fakeConnection();
		vi.mocked( openLiveSite ).mockRejectedValue( new Error( 'No PHP' ) );

		await expect( open() ).rejects.toThrow( 'No PHP' );
		expect( connection[ Symbol.asyncDispose ] ).toHaveBeenCalled();
	} );

	it( 'leaves a site whose plan has no SSH to the API', async () => {
		vi.mocked( openSiteSsh ).mockResolvedValue( undefined );

		await expect( open() ).resolves.toBeUndefined();
		expect( openLiveSite ).not.toHaveBeenCalled();
	} );

	it( 'leaves a site without hosting features to the API, without asking for a key', async () => {
		await expect(
			wpcomSites.openLive!( { token: 'token' }, { ...site, hostingFeatures: false } )
		).resolves.toBeUndefined();
		expect( openSiteSsh ).not.toHaveBeenCalled();
	} );
} );

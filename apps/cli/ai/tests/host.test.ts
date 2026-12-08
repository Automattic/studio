import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig } from '@studio/common/lib/config/store';
import { vi } from 'vitest';
import { cliAgentHost } from 'cli/ai/host';
import { runCommand as runCreatePreviewCommand } from 'cli/commands/preview/create';
import {
	Mode as PreviewDeleteMode,
	runCommand as runDeletePreviewCommand,
} from 'cli/commands/preview/delete';
import { runCommand as runUpdatePreviewCommand } from 'cli/commands/preview/update';
import { runCommand as runCreateSiteCommand } from 'cli/commands/site/create';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import {
	readFrontendLogTail,
	startFrontendServer,
	stopFrontendServer,
} from 'cli/lib/frontend/server';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { withTracksProps } from 'cli/lib/tracks';
import { Logger } from 'cli/logger';

vi.mock( '@studio/common/lib/auth-token', () => ( { readAuthToken: vi.fn() } ) );
vi.mock( '@studio/common/lib/config/store', () => ( { readConfig: vi.fn() } ) );
vi.mock( 'cli/lib/snapshots', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/snapshots') >() ),
	getSnapshotsFromConfig: vi.fn(),
} ) );
vi.mock( 'cli/commands/preview/create', () => ( { runCommand: vi.fn() } ) );
vi.mock( import( 'cli/commands/preview/delete' ), async ( importActual ) => ( {
	Mode: ( await importActual() ).Mode,
	runCommand: vi.fn(),
} ) );
vi.mock( 'cli/commands/preview/update', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/site/create', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/lib/cli-config/sites', async () => ( {
	...( await vi.importActual( 'cli/lib/cli-config/sites' ) ),
	getSiteByFolder: vi.fn(),
} ) );
vi.mock( 'cli/lib/daemon-client', () => ( {
	connectToDaemon: vi.fn(),
	disconnectFromDaemon: vi.fn(),
} ) );
vi.mock( 'cli/lib/run-wp-cli-command', () => ( { runWpCliCommand: vi.fn() } ) );
vi.mock( 'cli/lib/frontend/server', () => ( {
	readFrontendLogTail: vi.fn(),
	startFrontendServer: vi.fn(),
	stopFrontendServer: vi.fn(),
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/tracks') >() ),
	withTracksProps: vi.fn(),
} ) );
const wpcomReq = vi.hoisted( () => ( { get: vi.fn() } ) );
vi.mock( '@studio/common/lib/wpcom-factory', () => ( { default: () => ( { req: wpcomReq } ) } ) );

const site = {
	id: 'site-123',
	name: 'My Site',
	path: '/sites/my-site',
	adminPassword: 'password',
	port: 8888,
	phpVersion: '8.4',
};
const hostSite = {
	id: 'site-123',
	name: 'My Site',
	path: '/sites/my-site',
	url: 'http://localhost:8888',
	phpVersion: '8.4',
	adminPassword: 'password',
};
const frontend = {
	path: '/sites/my-site/frontend',
	kind: 'command' as const,
	framework: 'astro' as const,
	port: 3000,
};
const headlessSite = { ...site, path: '/sites/my-site/wordpress', frontend };
const preview = {
	url: 'demo.wp.build',
	atomicSiteId: 12345,
	localSiteId: 'site-123',
	date: 0,
	name: 'My Site Preview 1',
};

beforeEach( () => {
	vi.resetAllMocks();
	vi.mocked( readConfig ).mockResolvedValue( { sites: [ site ] } as never );
	vi.mocked( getSiteByFolder ).mockResolvedValue( site );
	vi.mocked( withTracksProps ).mockImplementation( ( _props, run ) => run() );
} );

describe( 'cliAgentHost', () => {
	it( 'resolves a site by name with its URL', async () => {
		await expect( cliAgentHost.sites.resolve( 'my site' ) ).resolves.toEqual( hostSite );
	} );

	it( 'refuses to guess between sites that share a name', async () => {
		vi.mocked( readConfig ).mockResolvedValue( {
			sites: [ site, { ...site, id: 'site-456', path: '/other/my-site' } ],
		} as never );

		await expect( cliAgentHost.sites.resolve( 'My Site' ) ).rejects.toThrow(
			'/sites/my-site, /other/my-site'
		);
	} );

	it( 'resolves a site by its folder name or path', async () => {
		await expect( cliAgentHost.sites.resolve( 'my-site' ) ).resolves.toEqual( hostSite );
		await expect( cliAgentHost.sites.resolve( '/sites/my-site' ) ).resolves.toEqual( hostSite );
	} );

	it( 'names the available sites when none matches the name or path', async () => {
		await expect( cliAgentHost.sites.resolve( 'Old Name' ) ).rejects.toThrow(
			'No Studio site named "Old Name" and no Studio site at that path. Available sites: "My Site"'
		);
	} );

	it( 'creates a started site on the latest WordPress without opening a browser', async () => {
		await cliAgentHost.sites.create( 'My Site', '/sites/my-site', vi.fn() );

		expect( runCreateSiteCommand ).toHaveBeenCalledWith(
			'/sites/my-site',
			expect.objectContaining( {
				name: 'My Site',
				wpVersion: 'latest',
				noStart: false,
				skipBrowser: true,
			} ),
			expect.any( Logger )
		);
	} );

	it( 'runs the preview commands with the hostname and the site folder', async () => {
		await cliAgentHost.previews.update( hostSite, 'demo.wordpress.com', true, vi.fn() );
		await cliAgentHost.previews.delete( 'demo.wordpress.com', vi.fn() );

		expect( runUpdatePreviewCommand ).toHaveBeenCalledWith(
			'/sites/my-site',
			'demo.wordpress.com',
			true,
			expect.any( Logger )
		);
		expect( runDeletePreviewCommand ).toHaveBeenCalledWith(
			PreviewDeleteMode.DELETE_SINGLE_SNAPSHOT,
			'demo.wordpress.com',
			expect.any( Logger )
		);
	} );

	it( "records each preview command's events for the agent session that ran it", async () => {
		const tracks = { ai_session_id: 'session-1', agent_name: 'pi', client: 'studio-code' as const };
		const scopes: unknown[] = [];
		vi.mocked( withTracksProps ).mockImplementation( ( props, run ) => {
			scopes.push( props );
			return run();
		} );
		vi.mocked( runCreatePreviewCommand ).mockResolvedValue( preview );
		vi.mocked( runUpdatePreviewCommand ).mockResolvedValue( preview );

		await cliAgentHost.previews.create( hostSite, vi.fn(), tracks );
		await cliAgentHost.previews.update( hostSite, 'demo.wp.build', false, vi.fn(), tracks );
		await cliAgentHost.previews.delete( 'demo.wp.build', vi.fn(), tracks );

		expect( scopes ).toEqual( [ tracks, tracks, tracks ] );
		expect( runCreatePreviewCommand ).toHaveBeenCalledOnce();
		expect( runUpdatePreviewCommand ).toHaveBeenCalledOnce();
		expect( runDeletePreviewCommand ).toHaveBeenCalledOnce();
	} );

	it( 'returns the preview a command saved, and forwards its progress', async () => {
		vi.mocked( runCreatePreviewCommand ).mockImplementation( async ( _path, _name, logger ) => {
			logger?.reportStart( 'validate' as never, 'Creating preview…' );
			logger?.reportProgress( 'Uploading… (40%)' );
			return preview;
		} );
		const onProgress = vi.fn();

		await expect( cliAgentHost.previews.create( hostSite, onProgress ) ).resolves.toBe( preview );
		expect( onProgress ).toHaveBeenCalledWith( 'Creating preview…' );
		expect( onProgress ).toHaveBeenCalledWith( 'Uploading… (40%)', true );
	} );

	it( "lists the site's own previews, and refuses without a WordPress.com login", async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( { id: 7 } as never );
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ preview ] );

		await expect( cliAgentHost.previews.list( hostSite ) ).resolves.toEqual( [ preview ] );
		expect( getSnapshotsFromConfig ).toHaveBeenCalledWith( 7, '/sites/my-site' );

		vi.mocked( readAuthToken ).mockResolvedValue( null );
		await expect( cliAgentHost.previews.list( hostSite ) ).rejects.toThrow(
			'Authentication required'
		);
	} );

	it( 'runs WP-CLI through the daemon and returns its output', async () => {
		vi.mocked( runWpCliCommand ).mockResolvedValue( {
			response: {
				exitCode: Promise.resolve( 1 ),
				stdoutText: Promise.resolve( 'out' ),
				stderrText: Promise.resolve( 'err' ),
			},
			[ Symbol.asyncDispose ]: async () => {},
		} as never );

		await expect( cliAgentHost.sites.wpCli( hostSite, [ 'option', 'get' ] ) ).resolves.toEqual( {
			exitCode: 1,
			stdout: 'out',
			stderr: 'err',
		} );
		expect( runWpCliCommand ).toHaveBeenCalledWith( site, [ 'option', 'get' ] );
		expect( connectToDaemon ).toHaveBeenCalled();
		expect( disconnectFromDaemon ).toHaveBeenCalled();
	} );

	it( 'stops a WP-CLI command when its caller cancels it', async () => {
		let exit: ( code: number ) => void = () => {};
		const exitCode = new Promise< number >( ( resolve ) => ( exit = resolve ) );
		const dispose = vi.fn( () => exit( 1 ) );
		vi.mocked( runWpCliCommand ).mockResolvedValue( {
			response: {
				exitCode,
				stdoutText: Promise.resolve( '' ),
				stderrText: Promise.resolve( '' ),
			},
			[ Symbol.dispose ]: dispose,
		} as never );
		const caller = new AbortController();

		const output = cliAgentHost.sites.wpCli( hostSite, [ 'search-replace' ], caller.signal );
		await vi.waitFor( () => expect( runWpCliCommand ).toHaveBeenCalled() );
		expect( dispose ).not.toHaveBeenCalled();
		caller.abort();

		await expect( output ).rejects.toThrow( /aborted/i );
		expect( dispose ).toHaveBeenCalled();
	} );

	it( "maps a headless site's frontend", async () => {
		vi.mocked( readConfig ).mockResolvedValue( { sites: [ headlessSite ] } as never );

		await expect( cliAgentHost.sites.resolve( 'My Site' ) ).resolves.toEqual( {
			...hostSite,
			path: '/sites/my-site/wordpress',
			frontend,
		} );
	} );

	it( 'creates a headless site with the frontend the agent picked', async () => {
		await cliAgentHost.sites.create( 'My Site', '/sites/my-site', vi.fn(), {
			frontend: { framework: 'next', api: 'graphql' },
		} );

		expect( runCreateSiteCommand ).toHaveBeenCalledWith(
			'/sites/my-site',
			expect.objectContaining( { frontend: { framework: 'next', api: 'graphql' } } ),
			expect.any( Logger )
		);
	} );

	it( 'restarts the frontend by stopping and starting it through the daemon', async () => {
		vi.mocked( getSiteByFolder ).mockResolvedValue( headlessSite );
		const order: string[] = [];
		vi.mocked( stopFrontendServer ).mockImplementation( async () => void order.push( 'stop' ) );
		vi.mocked( startFrontendServer ).mockImplementation( async () => {
			order.push( 'start' );
			return {} as never;
		} );

		await cliAgentHost.sites.frontendRestart(
			{ ...hostSite, path: headlessSite.path, frontend },
			vi.fn()
		);

		expect( order ).toEqual( [ 'stop', 'start' ] );
		expect( stopFrontendServer ).toHaveBeenCalledWith( 'site-123' );
		expect( startFrontendServer ).toHaveBeenCalledWith( headlessSite, expect.any( Logger ) );
		expect( connectToDaemon ).toHaveBeenCalled();
		expect( disconnectFromDaemon ).toHaveBeenCalled();
	} );

	it( 'refuses to restart the frontend of a classic site', async () => {
		await expect( cliAgentHost.sites.frontendRestart( hostSite, vi.fn() ) ).rejects.toThrow(
			'not a headless site'
		);
		expect( startFrontendServer ).not.toHaveBeenCalled();
	} );

	it( "reads the tail of a headless site's frontend output", async () => {
		vi.mocked( getSiteByFolder ).mockResolvedValue( headlessSite );
		vi.mocked( readFrontendLogTail ).mockReturnValue( [ 'ready', 'fetch failed' ] );

		await expect( cliAgentHost.sites.frontendLogs( { ...hostSite, frontend }, 2 ) ).resolves.toBe(
			'ready\nfetch failed'
		);
		expect( readFrontendLogTail ).toHaveBeenCalledWith( 'site-123', 2 );
	} );

	it( 'asks the user to log in before sending feedback while signed out', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( null );

		await expect(
			cliAgentHost.sendFeedback!( { type: 'bug', message: 'Something broke.' } )
		).rejects.toThrow( /studio auth login.*github\.com\/Automattic\/studio\/issues/ );
	} );

	it( 'sends WordPress.com DELETE requests as HTTP DELETE with their query', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'token' } as never );
		wpcomReq.get.mockResolvedValue( { deleted: true } );

		await cliAgentHost.wpcom.request( 'DELETE', '/sites/123/pages/67', {
			force: true,
			apiNamespace: 'wp/v2',
		} );

		expect( wpcomReq.get ).toHaveBeenCalledWith(
			{ path: '/sites/123/pages/67', method: 'DELETE' },
			{ force: true, apiNamespace: 'wp/v2' }
		);
	} );
} );

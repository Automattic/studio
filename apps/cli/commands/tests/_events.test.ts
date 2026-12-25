import { EventEmitter } from 'events';
import fs from 'fs';
import { Socket } from 'net';
import { SITE_EVENTS, type SiteEvent } from '@studio/common/lib/cli-events';
import { readConfig } from '@studio/common/lib/config/store';
import { isEmptyDir } from '@studio/common/lib/fs-utils';
import { vi } from 'vitest';
import { removeSiteFromConfig } from 'cli/lib/cli-config/sites';
import { type DaemonBus, getDaemonBus, listProcesses } from 'cli/lib/daemon-client';
import { SocketServer } from 'cli/lib/socket';
import { Logger } from 'cli/logger';
import { runCommand } from '../_events';
import type { Config, ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( '@studio/common/lib/config/store' );
vi.mock( '@studio/common/lib/fs-utils' );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/logger' );
vi.mock( 'cli/lib/cli-config/sites', async ( original ) => ( {
	...( await original< typeof import('cli/lib/cli-config/sites') >() ),
	removeSiteFromConfig: vi.fn(),
} ) );

describe( 'Initial site events', () => {
	const site = {
		id: 'a',
		name: 'A',
		path: '/sites/a',
		port: 8881,
		phpVersion: '8.4',
		latestCliPid: 50,
	};
	const mockSites = ( sites: ConfigSite[] ) =>
		vi.mocked( readConfig ).mockResolvedValue( { sites } as Config );
	const online = { name: 'studio-site-a', status: 'online', pmId: 1, pid: 50 } as const;
	let bus: EventEmitter;
	let events: SiteEvent[];

	beforeEach( () => {
		vi.clearAllMocks();
		vi.spyOn( fs, 'unlinkSync' ).mockImplementation( () => {} );
		vi.spyOn( process, 'on' ).mockReturnValue( process );
		vi.spyOn( SocketServer.prototype, 'listen' ).mockResolvedValue();
		bus = new EventEmitter();
		events = [];
		vi.mocked( getDaemonBus ).mockResolvedValue( bus as DaemonBus );
		mockSites( [ site ] );
		vi.mocked( listProcesses ).mockResolvedValue( [ online ] );
		vi.mocked( isEmptyDir ).mockResolvedValue( false );
		vi.mocked( Logger.prototype.reportKeyValuePair ).mockImplementation( ( key, value ) => {
			if ( key === 'site-event' ) {
				events.push( JSON.parse( value ) );
			}
		} );
	} );

	afterEach( () => vi.restoreAllMocks() );

	it( 'checks all sites from one process list and config read, matching only current PIDs', async () => {
		const stale = { ...site, id: 'b', path: '/sites/b', latestCliPid: 51 };
		const missing = { ...site, id: 'c', path: '/sites/c' };
		mockSites( [ site, stale, missing ] );
		vi.mocked( listProcesses ).mockResolvedValue( [
			online,
			{ ...online, name: 'studio-site-b' },
		] );
		vi.mocked( isEmptyDir ).mockImplementation( async ( path ) => path === missing.path );

		await runCommand();

		expect( events ).toMatchObject( [
			{ event: SITE_EVENTS.UPDATED, siteId: 'a', running: true, site: { name: 'A' } },
			{ event: SITE_EVENTS.UPDATED, siteId: 'b', running: false },
			{ event: SITE_EVENTS.DELETED, siteId: 'c', running: false },
		] );
		expect( events[ 2 ].site ).toBeUndefined();
		expect( removeSiteFromConfig ).toHaveBeenCalledExactlyOnceWith( 'c' );
		expect( listProcesses ).toHaveBeenCalledTimes( 1 );
		expect( readConfig ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'propagates a config failure without deleting or reporting any site', async () => {
		vi.mocked( readConfig ).mockRejectedValueOnce( new Error( 'Cannot read config' ) );
		await expect( runCommand() ).rejects.toThrow( 'Cannot read config' );
		expect( removeSiteFromConfig ).not.toHaveBeenCalled();
		expect( events ).toEqual( [] );
	} );

	it( 'rechecks a site after losing the process list connection', async () => {
		vi.mocked( listProcesses ).mockRejectedValueOnce( new Error( 'Disconnected' ) );
		await runCommand();
		expect( events ).toMatchObject( [ { siteId: 'a', running: true } ] );
	} );

	it( 'delivers a restart and daemon shutdown after the in-flight startup status', async () => {
		vi.mocked( isEmptyDir ).mockImplementationOnce( async () => {
			bus.emit( 'process-event', { process: online, event: 'exit' } );
			bus.emit( 'process-message', { process: online, raw: { topic: 'result' } } );
			bus.emit( 'daemon-kill', {} );
			return false;
		} );

		await runCommand();
		await vi.waitFor( () =>
			expect( events.map( ( event ) => event.running ) ).toEqual( [ true, false, true, false ] )
		);
	} );

	it( 'uses fresh config for a deletion arriving during startup', async () => {
		vi.mocked( isEmptyDir ).mockImplementationOnce( async () => {
			mockSites( [] );
			const server = vi.mocked( SocketServer.prototype.listen ).mock.contexts[ 0 ] as SocketServer;
			server.emit( 'message', {
				message: { event: SITE_EVENTS.DELETED, data: { siteId: site.id } },
				socket: new Socket(),
			} );
			return false;
		} );

		await runCommand();
		await vi.waitFor( () =>
			expect( events.map( ( event ) => event.event ) ).toEqual( [
				SITE_EVENTS.UPDATED,
				SITE_EVENTS.DELETED,
			] )
		);
		expect( events[ 1 ].site ).toBeUndefined();
	} );
} );

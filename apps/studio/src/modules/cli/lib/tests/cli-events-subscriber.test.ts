import EventEmitter from 'node:events';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { AUTH_EVENTS, SITE_EVENTS } from '@studio/common/lib/cli-events';
import { vi } from 'vitest';
import { sendIpcEventToRenderer } from 'src/ipc-utils';
import { captureSiteThumbnail } from 'src/lib/capture-site-thumbnail';
import { isInErrorRecovery } from 'src/lib/php-error-recovery';
import { forgetSite, getSites } from 'src/lib/sites';
import { startCliEventsSubscriber } from 'src/modules/cli/lib/cli-events-subscriber';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

vi.mock( '@studio/common/lib/auth-token' );
vi.mock( 'src/ipc-utils' );
vi.mock( 'src/lib/active-sync-operations' );
vi.mock( 'src/lib/capture-site-thumbnail' );
vi.mock( 'src/lib/php-error-recovery' );
vi.mock( 'src/lib/sites' );
vi.mock( 'src/modules/cli/lib/execute-command' );

const cliEvents = new EventEmitter();

function siteDetails( id: string ) {
	return {
		id,
		name: id,
		path: `/sites/${ id }`,
		port: 8881,
		url: 'http://localhost:8881',
		phpVersion: '8.3',
	};
}

async function emitSiteEvent( event: SITE_EVENTS, siteId: string, running: boolean ) {
	const value = JSON.stringify( { event, siteId, site: siteDetails( siteId ), running } );
	cliEvents.emit( 'data', { data: { action: 'keyValuePair', key: 'site-event', value } } );
	await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
}

beforeAll( async () => {
	vi.mocked( executeCliCommand ).mockImplementation( () => {
		setTimeout( () => cliEvents.emit( 'started' ) );
		return [ cliEvents, {} ] as never;
	} );
	vi.mocked( getSites ).mockResolvedValue( [ { id: 'site-a', running: true } ] as never );
	await startCliEventsSubscriber();
} );

beforeEach( () => {
	vi.clearAllMocks();
	vi.mocked( isInErrorRecovery ).mockReturnValue( false );
} );

describe( 'CLI events subscriber', () => {
	it.each( [
		undefined,
		{
			accessToken: 'untrusted-event-token',
			expiresIn: 1000,
			expirationTime: 12345,
			id: 1,
			email: 'untrusted@example.com',
		},
	] )(
		'reads login credentials from shared config, ignoring event credentials %j',
		async ( token ) => {
			const savedToken = {
				accessToken: 'saved-token',
				expiresIn: 1000,
				expirationTime: Date.now() + 1000000,
				id: 42,
				email: 'saved@example.com',
				displayName: 'Saved User',
			};
			vi.mocked( readAuthToken ).mockResolvedValue( savedToken );
			cliEvents.emit( 'data', {
				data: {
					action: 'keyValuePair',
					key: 'auth-event',
					value: JSON.stringify( { event: AUTH_EVENTS.LOGIN, token } ),
				},
			} );
			await vi.waitFor( () => {
				expect( sendIpcEventToRenderer ).toHaveBeenCalledWith( 'auth-updated', {
					token: savedToken,
				} );
			} );
		}
	);

	it( 'reports a login with no saved credentials as signed out', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( null );
		cliEvents.emit( 'data', {
			data: {
				action: 'keyValuePair',
				key: 'auth-event',
				value: JSON.stringify( { event: AUTH_EVENTS.LOGIN } ),
			},
		} );
		await vi.waitFor( () => {
			expect( sendIpcEventToRenderer ).toHaveBeenCalledWith( 'auth-updated', { token: null } );
		} );
	} );

	it( 'keeps a logout after an in-flight login in order', async () => {
		let finishRead!: ( token: null ) => void;
		vi.mocked( readAuthToken ).mockReturnValue(
			new Promise( ( resolve ) => {
				finishRead = resolve;
			} )
		);
		for ( const event of [ AUTH_EVENTS.LOGIN, AUTH_EVENTS.LOGOUT ] ) {
			cliEvents.emit( 'data', {
				data: { action: 'keyValuePair', key: 'auth-event', value: JSON.stringify( { event } ) },
			} );
		}
		await vi.waitFor( () => expect( readAuthToken ).toHaveBeenCalledOnce() );
		expect( sendIpcEventToRenderer ).not.toHaveBeenCalled();
		finishRead( null );
		await vi.waitFor( () => expect( sendIpcEventToRenderer ).toHaveBeenCalledTimes( 2 ) );
		expect( sendIpcEventToRenderer ).toHaveBeenLastCalledWith( 'auth-updated', { token: null } );
	} );

	it( "captures a site's thumbnail when it starts, starting from the site list", async () => {
		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-a', true );
		expect( sendIpcEventToRenderer ).toHaveBeenCalledWith(
			'site-event',
			expect.objectContaining( { siteId: 'site-a', running: true } )
		);
		expect( captureSiteThumbnail ).not.toHaveBeenCalled();

		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-a', false );
		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-a', true );
		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-a', true );

		expect( captureSiteThumbnail ).toHaveBeenCalledTimes( 1 );
		expect( captureSiteThumbnail ).toHaveBeenCalledWith( siteDetails( 'site-a' ) );
	} );

	it( 'captures a new site once, whichever of its events lands first', async () => {
		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-new', true );
		await emitSiteEvent( SITE_EVENTS.CREATED, 'site-new', true );

		expect( captureSiteThumbnail ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'reports a site serving the PHP error page as running, without its CLI details', async () => {
		await emitSiteEvent( SITE_EVENTS.CREATED, 'site-b', true );
		vi.mocked( isInErrorRecovery ).mockReturnValue( true );

		await emitSiteEvent( SITE_EVENTS.UPDATED, 'site-b', false );

		expect( sendIpcEventToRenderer ).toHaveBeenLastCalledWith( 'site-event', {
			event: SITE_EVENTS.UPDATED,
			siteId: 'site-b',
			running: true,
		} );
	} );

	it( 'forgets a deleted site', async () => {
		await emitSiteEvent( SITE_EVENTS.DELETED, 'site-c', false );

		expect( forgetSite ).toHaveBeenCalledWith( 'site-c' );
		expect( sendIpcEventToRenderer ).toHaveBeenCalledWith(
			'site-event',
			expect.objectContaining( { event: SITE_EVENTS.DELETED, siteId: 'site-c' } )
		);
	} );
} );

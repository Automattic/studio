import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteSiteError } from '../../../errors';
import { pushOverSsh } from '../../../ssh/push';
import { runSsh } from '../../../ssh/shell';
import { openSiteSsh } from '../../ssh-key';
import { fetchLatestRewindId, initiateBackup, launchSite } from '../api';
import { wpcomSites } from '../index';

vi.mock( '../api' );
vi.mock( '../../ssh-key' );
vi.mock( '../../../ssh/push' );
vi.mock( '../../../ssh/shell' );

const config = { token: 'token' };

// Mirrors the error wpcom-xhr-request builds from a `{ success: false, error }` 500 body.
function wpcomError( body?: { success: boolean; error: string } ) {
	return Object.assign(
		new Error( '500 status code for "POST /sites/42/studio-app/sync/backup"' ),
		{ statusCode: 500, ...body }
	);
}

beforeEach( () => {
	vi.resetAllMocks();
} );

describe( 'pull.backup', () => {
	it( "keeps the server's error text in the cause", async () => {
		vi.mocked( initiateBackup ).mockRejectedValue(
			wpcomError( { success: false, error: 'Site does not exist' } )
		);

		const error = await wpcomSites
			.pull!.backup( config, { id: 42 }, {}, () => {} )
			.catch( ( e: unknown ) => e );

		expect( error ).toBeInstanceOf( RemoteSiteError );
		expect( error ).toMatchObject( {
			message: 'Failed to initiate backup',
			code: 'remote_backup',
		} );
		expect( ( error as RemoteSiteError ).cause ).toMatchObject( {
			message: '500 status code for "POST /sites/42/studio-app/sync/backup" (Site does not exist)',
		} );
	} );

	it( 'keeps the status line alone when the server sends no error text', async () => {
		vi.mocked( initiateBackup ).mockRejectedValue( wpcomError() );

		const error = await wpcomSites
			.pull!.backup( config, { id: 42 }, {}, () => {} )
			.catch( ( e: unknown ) => e );

		expect( ( error as RemoteSiteError ).cause ).toMatchObject( {
			message: '500 status code for "POST /sites/42/studio-app/sync/backup"',
		} );
	} );
} );

describe( 'pull.latestBackupId', () => {
	it.each( [
		Object.assign( new Error( 'Precondition Failed' ), {
			statusCode: 412,
			error: 'rest_forbidden',
		} ),
		new Error( 'No rewind ID available' ),
	] )( 'identifies a missing backup', async ( error ) => {
		vi.mocked( fetchLatestRewindId ).mockRejectedValue( error );
		await expect( wpcomSites.pull!.latestBackupId( config, { id: 1 } ) ).rejects.toMatchObject( {
			code: 'missing_backup',
		} );
	} );

	it.each( [
		new Error( 'Network failure' ),
		Object.assign( new Error( 'Forbidden' ), { statusCode: 403, error: 'rest_forbidden' } ),
	] )( 'preserves other failures', async ( error ) => {
		vi.mocked( fetchLatestRewindId ).mockRejectedValue( error );
		await expect( wpcomSites.pull!.latestBackupId( config, { id: 1 } ) ).rejects.toMatchObject( {
			code: 'remote_backup',
		} );
	} );
} );

describe( 'push', () => {
	const archive = {
		kind: 'archive' as const,
		file: Readable.from( [ 'archive' ] ),
		name: 'push.tar.gz',
		size: 7,
	};
	const dispose = vi.fn();
	const connection = {
		destination: 'live.wordpress.com@ssh.wp.com',
		path: '/srv/htdocs',
		php: 'php',
		contentDir: '/srv/htdocs/wp-content',
		[ Symbol.asyncDispose ]: dispose,
	};

	beforeEach( () => {
		vi.mocked( openSiteSsh ).mockResolvedValue( connection );
	} );

	it( 'pushes over SSH with a key of its own, then purges the edge cache', async () => {
		const onStatus = vi.fn();
		await wpcomSites.push( config, { id: 42, name: 'Live' }, archive, {}, onStatus );

		expect( openSiteSsh ).toHaveBeenCalledWith( 'token', 42 );
		expect( pushOverSsh ).toHaveBeenCalledWith( connection, archive, onStatus, undefined );
		expect( runSsh ).toHaveBeenCalledWith(
			connection,
			expect.stringContaining( 'edge-cache purge' )
		);
		expect( dispose ).toHaveBeenCalled();
	} );

	it.each( [
		{ intent: false, refusal: undefined },
		{ intent: true, refusal: undefined },
		{ intent: true, refusal: 'unauthorized' },
		{ intent: true, refusal: 'email_unverified' },
	] )(
		'launches only after pushing with publish intent: $intent / $refusal',
		async ( { intent, refusal } ) => {
			vi.mocked( launchSite ).mockImplementation( async () => {
				expect( pushOverSsh ).toHaveBeenCalled();
				if ( refusal ) {
					throw Object.assign( new Error( 'Forbidden' ), { statusCode: 403, error: refusal } );
				}
			} );
			const onStatus = vi.fn();
			const result = await wpcomSites.push(
				config,
				{ id: 42, name: 'Live' },
				archive,
				{ launchAfterPush: intent },
				onStatus
			);
			expect( launchSite ).toHaveBeenCalledTimes( intent ? 1 : 0 );
			if ( intent ) {
				expect( onStatus ).toHaveBeenLastCalledWith( { phase: 'launching' } );
			}
			expect( result ).toEqual(
				refusal ? { launchError: expect.stringContaining( 'Changes pushed' ) } : undefined
			);
		}
	);
} );

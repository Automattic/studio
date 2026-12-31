import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteSiteError } from '../../../errors';
import { listSshCheckpoints, restoreSshCheckpoint } from '../../../ssh/checkpoints';
import { fetchLiveChangesOverSsh } from '../../../ssh/live-changes';
import { pushOverSsh } from '../../../ssh/push';
import { runSsh } from '../../../ssh/shell';
import { openSiteSsh } from '../../ssh-key';
import {
	fetchLatestRewindId,
	fetchLiveChangesSince,
	initiateBackup,
	initiateImport,
	lacksJetpackBackup,
	launchSite,
	pollImportStatus,
} from '../api';
import { wpcomSites } from '../index';
import { createTusUpload } from '../upload';
import type { SyncSite } from '../site';

vi.mock( '../api' );
vi.mock( '../../ssh-key' );
vi.mock( '../../../ssh/checkpoints' );
vi.mock( '../../../ssh/live-changes' );
vi.mock( '../../../ssh/push' );
vi.mock( '../../../ssh/shell' );
vi.mock( '../upload' );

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
		expect( pushOverSsh ).toHaveBeenCalledWith( connection, archive, {}, onStatus, undefined );
		expect( runSsh ).toHaveBeenCalledWith(
			connection,
			expect.stringContaining( 'edge-cache purge' )
		);
		expect( dispose ).toHaveBeenCalled();
	} );

	it( 'stops before a Jetpack import when the live site changed during the upload', async () => {
		vi.mocked( lacksJetpackBackup ).mockResolvedValue( false );
		vi.mocked( createTusUpload ).mockReturnValue( {
			promise: Promise.resolve( 'attachment-1' ),
			abort: vi.fn(),
		} as never );
		vi.mocked( fetchLiveChangesSince ).mockResolvedValue( {
			posts: 0,
			comments: 1,
			siteDesign: 0,
		} );
		const unchangedAt = '2026-11-01T00:00:00.000Z';

		await expect(
			wpcomSites.push(
				config,
				{ id: 42, name: 'Live', isPressable: true },
				archive,
				{ unchangedAt },
				vi.fn()
			)
		).rejects.toMatchObject( { code: 'live_changed', changes: { comments: 1 } } );
		expect( fetchLiveChangesSince ).toHaveBeenCalledWith( 'token', 42, unchangedAt );
		expect( initiateImport ).not.toHaveBeenCalled();
	} );

	it( "imports through Jetpack Backup when the site's plan has no SSH", async () => {
		vi.mocked( openSiteSsh ).mockResolvedValue( undefined );
		vi.mocked( lacksJetpackBackup ).mockResolvedValue( true );

		await expect(
			wpcomSites.push( config, { id: 42, name: 'Live' }, archive, {}, vi.fn() )
		).rejects.toMatchObject( { code: 'missing_backup' } );
		expect( pushOverSsh ).not.toHaveBeenCalled();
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

describe( 'push to Pressable', () => {
	const archive = {
		kind: 'archive' as const,
		file: Readable.from( [ 'archive' ] ),
		name: 'push.tar.gz',
		size: 7,
	};
	const push = ( onStatus = vi.fn() ) =>
		wpcomSites.push( config, { id: 42, name: 'Live', isPressable: true }, archive, {}, onStatus );

	beforeEach( () => {
		vi.useFakeTimers();
		vi.mocked( lacksJetpackBackup ).mockResolvedValue( false );
		vi.mocked( createTusUpload ).mockImplementation( ( { onProgress } ) => {
			onProgress?.( 100 );
			return { promise: Promise.resolve( 'attachment-1' ), abort: vi.fn() };
		} );
	} );

	afterEach( () => {
		vi.useRealTimers();
	} );

	it( 'reports the upload, the remote backup and the import, until the import finishes', async () => {
		vi.mocked( pollImportStatus )
			.mockResolvedValueOnce( {
				success: true,
				status: 'initial_backup_started',
				backup_progress: 30,
			} as never )
			.mockResolvedValueOnce( {
				success: true,
				status: 'archive_import_started',
				import_progress: 50,
			} as never )
			.mockResolvedValueOnce( { success: true, status: 'finished' } as never );
		const onStatus = vi.fn();

		const pushed = push( onStatus );
		await vi.runAllTimersAsync();
		await pushed;

		expect( initiateImport ).toHaveBeenCalledWith( 'token', 42, 'attachment-1', {} );
		expect( openSiteSsh ).not.toHaveBeenCalled();
		expect( onStatus.mock.calls.map( ( [ status ] ) => status ) ).toEqual( [
			{ phase: 'uploading', progress: 0 },
			{ phase: 'uploading', progress: 100 },
			{ phase: 'creatingRemoteBackup', progress: 0 },
			{ phase: 'creatingRemoteBackup', progress: 30 },
			{ phase: 'applyingChanges', progress: 50 },
		] );
	} );

	it( 'follows an import whose progress stays flat for hours until the live site ends it', async () => {
		const finishAt = Date.now() + 5 * 60 * 60 * 1000;
		vi.mocked( pollImportStatus ).mockImplementation( async () =>
			Date.now() < finishAt
				? ( { success: true, status: 'archive_import_started', import_progress: 40 } as never )
				: ( { success: true, status: 'finished' } as never )
		);

		const pushed = push();
		await vi.advanceTimersByTimeAsync( 5 * 60 * 60 * 1000 + 3000 );
		await expect( pushed ).resolves.toBeUndefined();
	} );

	it( 'gives up when the live site never ends the import', async () => {
		vi.mocked( pollImportStatus ).mockResolvedValue( {
			success: true,
			status: 'archive_import_started',
			import_progress: 40,
		} as never );

		const pushed = push().catch( ( e: unknown ) => e );
		await vi.advanceTimersByTimeAsync( 7 * 60 * 60 * 1000 );
		expect( await pushed ).toMatchObject( { code: 'timeout' } );
	} );

	it( 'keeps waiting through a network failure while the live site imports', async () => {
		vi.mocked( pollImportStatus )
			.mockRejectedValueOnce(
				Object.assign( new Error( 'getaddrinfo ENOTFOUND public-api.wordpress.com' ), {
					code: 'ENOTFOUND',
				} )
			)
			.mockResolvedValueOnce( { success: true, status: 'finished' } as never );

		const pushed = push();
		await vi.runAllTimersAsync();
		await expect( pushed ).resolves.toBeUndefined();
	} );

	it( 'says the update may still be running when status checks keep failing', async () => {
		vi.mocked( pollImportStatus ).mockRejectedValue(
			Object.assign( new Error( 'socket hang up' ), { code: 'ECONNRESET' } )
		);

		const pushed = push().catch( ( e: unknown ) => e );
		await vi.advanceTimersByTimeAsync( 60 * 1000 );
		expect( await pushed ).toMatchObject( {
			message: expect.stringContaining( 'the update may still be running' ),
			code: 'remote_import',
		} );
	} );

	it.each( [
		Object.assign( new Error( 'Forbidden' ), { statusCode: 403 } ),
		new TypeError( "Cannot read properties of undefined (reading 'status')" ),
	] )( 'stops at once when the status check fails for good: %s', async ( error ) => {
		vi.mocked( pollImportStatus ).mockRejectedValue( error );

		await expect( push() ).rejects.toMatchObject( { code: 'remote_import' } );
		expect( pollImportStatus ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stops before uploading when the site has no Jetpack Backup', async () => {
		vi.mocked( lacksJetpackBackup ).mockResolvedValueOnce( true );

		await expect( push() ).rejects.toMatchObject( {
			message: expect.stringContaining( 'Live needs Jetpack Backup' ),
			code: 'missing_backup',
		} );
		expect( createTusUpload ).not.toHaveBeenCalled();
	} );

	it( 'pushes when the Jetpack Backup check fails', async () => {
		vi.mocked( lacksJetpackBackup ).mockRejectedValueOnce( new Error( 'Bad Gateway' ) );
		vi.mocked( pollImportStatus ).mockResolvedValue( {
			success: true,
			status: 'finished',
		} as never );

		await expect( push() ).resolves.toBeUndefined();
	} );

	it( 'explains a database the live site failed to import', async () => {
		vi.mocked( pollImportStatus ).mockResolvedValue( {
			success: false,
			status: 'failed',
			error: 'Import failed',
			error_data: { vp_restore_message: 'Error importing SQL dump' },
		} as never );

		await expect( push() ).rejects.toMatchObject( {
			message:
				'The database failed to import on the live site. Review your database and try again.',
			code: 'remote_import',
		} );
	} );

	it( "keeps the live site's failure reason in the cause", async () => {
		vi.mocked( pollImportStatus ).mockResolvedValue( {
			success: false,
			status: 'failed',
			error: 'Import failed',
			error_data: { vp_restore_message: "Error: 'wp-config.php' not found." },
		} as never );

		const error = await push().catch( ( e: unknown ) => e );

		expect( error ).toMatchObject( {
			message: 'Something went wrong while updating the live site.',
			cause: { message: "Error: 'wp-config.php' not found." },
		} );
	} );

	it( 'waits for an import already running on the site, then starts its own', async () => {
		vi.mocked( initiateImport )
			.mockRejectedValueOnce( Object.assign( new Error( 'Conflict' ), { statusCode: 409 } ) )
			.mockResolvedValueOnce( undefined );
		vi.mocked( pollImportStatus )
			.mockResolvedValueOnce( {
				success: true,
				status: 'archive_import_started',
				import_progress: 40,
			} as never )
			.mockResolvedValueOnce( {
				success: true,
				status: 'archive_import_started',
				import_progress: 90,
			} as never )
			.mockResolvedValue( { success: true, status: 'finished' } as never );
		const onStatus = vi.fn();

		const pushed = push( onStatus );
		await vi.runAllTimersAsync();
		await pushed;

		expect( createTusUpload ).toHaveBeenCalledTimes( 1 );
		expect( initiateImport ).toHaveBeenCalledTimes( 2 );
		expect( initiateImport ).toHaveBeenLastCalledWith( 'token', 42, 'attachment-1', {} );
		expect( onStatus.mock.calls.map( ( [ status ] ) => status ).slice( 2 ) ).toEqual( [
			{ phase: 'creatingRemoteBackup', progress: 0 },
			{ phase: 'waitingForRemote' },
			{ phase: 'creatingRemoteBackup', progress: 0 },
		] );
	} );

	it( 'says when the site is syncing with its staging site', async () => {
		vi.mocked( initiateImport ).mockRejectedValue(
			Object.assign( new Error( 'Conflict' ), { statusCode: 409 } )
		);
		vi.mocked( pollImportStatus ).mockResolvedValue( {
			success: true,
			status: 'finished',
		} as never );

		await expect( push() ).rejects.toMatchObject( {
			message: expect.stringContaining( 'staging site' ),
			code: 'remote_import',
		} );
		expect( initiateImport ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'liveChanges', () => {
	const since = '2026-11-01T00:00:00.000Z';
	const changes = { posts: 2, comments: 5, siteDesign: 1 };

	it( 'reads the database over SSH, as the push writes it, so a disabled REST API doesn’t matter', async () => {
		const dispose = vi.fn();
		const connection = { [ Symbol.asyncDispose ]: dispose };
		vi.mocked( openSiteSsh ).mockResolvedValue( connection as never );
		vi.mocked( fetchLiveChangesOverSsh ).mockImplementation( async () => {
			await new Promise( ( resolve ) => setTimeout( resolve ) );
			expect( dispose ).not.toHaveBeenCalled();
			return { ...changes, orders: 1 };
		} );

		await expect(
			wpcomSites.liveChanges!( config, { id: 42, name: 'Live' }, since )
		).resolves.toEqual( { ...changes, orders: 1 } );
		expect( fetchLiveChangesOverSsh ).toHaveBeenCalledWith( connection, since );
		expect( fetchLiveChangesSince ).not.toHaveBeenCalled();
		expect( dispose ).toHaveBeenCalled();
	} );

	it.each( [
		[ 'a Pressable site', { id: 42, name: 'Live', isPressable: true } ],
		[ 'a plan without SSH', { id: 42, name: 'Live' } ],
	] )( 'asks the REST API for %s', async ( _kind, site ) => {
		vi.mocked( openSiteSsh ).mockResolvedValue( undefined );
		vi.mocked( fetchLiveChangesSince ).mockResolvedValue( changes );

		await expect( wpcomSites.liveChanges!( config, site, since ) ).resolves.toEqual( changes );
		expect( fetchLiveChangesSince ).toHaveBeenCalledWith( 'token', 42, since );
	} );

	it( 'reports a failed check as a remote site error', async () => {
		vi.mocked( fetchLiveChangesSince ).mockRejectedValue( new Error( '403' ) );

		await expect(
			wpcomSites.liveChanges!( config, { id: 42, name: 'Live' }, since )
		).rejects.toMatchObject( {
			message: 'Failed to check the live site for changes',
			code: 'live_changes',
		} );
	} );
} );

describe( 'checkpoints', () => {
	const site = { id: 42, name: 'Live' } as SyncSite;
	const dispose = vi.fn();
	const connection = { [ Symbol.asyncDispose ]: dispose };

	it( 'keeps the site’s SSH key until a restore ends, then purges the edge cache', async () => {
		vi.mocked( openSiteSsh ).mockResolvedValue( connection as never );
		vi.mocked( restoreSshCheckpoint ).mockImplementation( async () => {
			await new Promise( ( resolve ) => setTimeout( resolve ) );
			expect( dispose ).not.toHaveBeenCalled();
			return 'push-2';
		} );

		await expect( wpcomSites.checkpoints!.restore( config, site, 'push-1' ) ).resolves.toBe(
			'push-2'
		);
		expect( runSsh ).toHaveBeenCalledWith(
			connection,
			expect.stringContaining( 'edge-cache purge' )
		);
		expect( dispose ).toHaveBeenCalled();
	} );

	it( 'points a site pushed through Jetpack Backup to its backups', async () => {
		await expect(
			wpcomSites.checkpoints!.list( config, { ...site, isPressable: true } )
		).rejects.toThrow( 'Jetpack Backup' );
		expect( listSshCheckpoints ).not.toHaveBeenCalled();
	} );
} );

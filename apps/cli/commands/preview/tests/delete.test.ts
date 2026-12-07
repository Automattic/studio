import { readAuthToken } from '@studio/common/lib/auth-token';
import { SNAPSHOT_EVENTS } from '@studio/common/lib/cli-events';
import { forgetRemoteSite } from '@studio/common/lib/remote-sites';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { vi } from 'vitest';
import { deleteAllSnapshotsForUserFromConfig } from 'cli/lib/cli-config/snapshots';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { deleteSnapshotSite } from 'cli/lib/preview-sites';
import {
	getSnapshotsFromConfig,
	deleteSnapshotFromConfig,
	isSnapshotExpired,
} from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { LoggerError } from 'cli/logger';
import {
	mockReportStart,
	mockReportSuccess,
	mockReportError,
	mockReportProgress,
	mockReportWarning,
	mockReportKeyValuePair,
} from 'cli/tests/test-utils';
import { Mode, runCommand } from '../delete';

vi.mock( '@studio/common/lib/auth-token', () => ( { readAuthToken: vi.fn() } ) );
vi.mock( '@studio/common/lib/remote-sites', () => ( { forgetRemoteSite: vi.fn() } ) );
vi.mock( '@studio/common/lib/site-tracks', () => ( { getSiteTracksProps: vi.fn() } ) );
vi.mock( 'cli/lib/preview-sites' );
vi.mock( 'cli/lib/cli-config/snapshots' );
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/snapshots' );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );
vi.mock( 'cli/logger', async () => ( {
	Logger: class {
		reportStart = mockReportStart;
		reportSuccess = mockReportSuccess;
		reportError = mockReportError;
		reportResult = vi.fn();
		reportProgress = mockReportProgress;
		reportWarning = mockReportWarning;
		reportKeyValuePair = mockReportKeyValuePair;
		spinner = {};
		currentAction = null;
	},
	// The real error, whose code the failure_reason is read from.
	LoggerError: (
		await vi.importActual< typeof import('cli/lib/logger-error') >( 'cli/lib/logger-error' )
	).LoggerError,
} ) );

describe( 'Preview Delete Command', () => {
	const mockSiteUrl = 'test-preview.wpcomstaging.com';
	const mockAtomicSiteId = 12345;
	const mockAuthToken = {
		accessToken: 'mock-auth-token',
		id: 123,
		expiresIn: 1209600,
		expirationTime: Date.now() + 1209600000,
		email: 'test@example.com',
		displayName: 'Test User',
	};
	const mockSnapshot = {
		url: mockSiteUrl,
		atomicSiteId: mockAtomicSiteId,
		localSiteId: '456',
		date: Date.now(),
		name: 'Test Snapshot',
		userId: 123,
	};

	beforeEach( () => {
		vi.clearAllMocks();

		vi.mocked( readAuthToken ).mockResolvedValue( mockAuthToken );
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ mockSnapshot ] );
		vi.mocked( deleteSnapshotSite ).mockResolvedValue( undefined );
		vi.mocked( deleteAllSnapshotsForUserFromConfig ).mockResolvedValue( undefined );
		vi.mocked( deleteSnapshotFromConfig ).mockResolvedValue( undefined );
		vi.mocked( emitCliEvent ).mockResolvedValue( undefined );
		vi.mocked( isSnapshotExpired ).mockReturnValue( false );
		vi.mocked( getSiteTracksProps ).mockResolvedValue( {
			site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
			preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
		} );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'should complete the preview deletion process successfully', async () => {
		await runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl );

		expect( readAuthToken ).toHaveBeenCalled();
		expect( getSnapshotsFromConfig ).toHaveBeenCalledWith( mockAuthToken.id );
		expect( deleteSnapshotSite ).toHaveBeenCalledWith( mockSnapshot, mockAuthToken.accessToken );
		expect( deleteSnapshotFromConfig ).toHaveBeenCalledWith( mockSiteUrl );
		expect( forgetRemoteSite ).toHaveBeenCalledWith(
			'wpcom',
			mockSnapshot.localSiteId,
			mockAtomicSiteId
		);
		expect( emitCliEvent ).toHaveBeenCalledWith( {
			event: SNAPSHOT_EVENTS.DELETED,
			data: { snapshotUrl: mockSiteUrl },
		} );

		expect( mockReportStart.mock.calls[ 0 ] ).toEqual( [ 'validate', 'Validating…' ] );
		expect( mockReportStart.mock.calls[ 1 ] ).toEqual( [ 'delete', 'Deleting…' ] );
		expect( mockReportSuccess.mock.calls[ 0 ] ).toEqual( [ 'Deletion successful' ] );

		expect( getSiteTracksProps ).toHaveBeenCalledWith(
			{ siteId: mockSnapshot.localSiteId },
			mockSnapshot
		);
		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
			TRACKS_EVENTS.PREVIEW_SITE_DELETE,
			{
				blog_id: mockAtomicSiteId,
				site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
				success: true,
			}
		);
	} );

	it( 'resolves the Tracks ids before the preview record is deleted', async () => {
		await runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl );

		expect( vi.mocked( getSiteTracksProps ).mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			vi.mocked( deleteSnapshotFromConfig ).mock.invocationCallOrder[ 0 ]
		);
	} );

	it( 'omits blog_id for a Jurassic Ninja preview, which has no WordPress.com site', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [
			{ ...mockSnapshot, url: 'test-preview.wp.build' },
		] );

		await runCommand( Mode.DELETE_SINGLE_SNAPSHOT, 'test-preview.wp.build' );

		const props = vi.mocked( recordTracksEvent ).mock.calls[ 0 ][ 1 ];
		expect( props?.blog_id ).toBeUndefined();
		expect( props ).toMatchObject( { success: true } );
	} );

	it( 'records a failed delete with the preview and a failure_reason', async () => {
		vi.mocked( deleteSnapshotSite ).mockRejectedValue( new Error( 'Server error' ) );

		await expect( runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl ) ).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
			TRACKS_EVENTS.PREVIEW_SITE_DELETE,
			{
				blog_id: mockAtomicSiteId,
				site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
				preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
				success: false,
				failure_reason: 'delete',
			}
		);
	} );

	it( 'records a failed delete without ids when the preview is not found', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

		await expect( runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl ) ).rejects.toThrow();

		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
			TRACKS_EVENTS.PREVIEW_SITE_DELETE,
			{ success: false, failure_reason: 'not_found' }
		);
	} );

	it( 'should handle authentication errors', async () => {
		vi.mocked( readAuthToken ).mockResolvedValue( null );

		await expect( runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl ) ).rejects.toThrow(
			LoggerError
		);
		expect( deleteSnapshotSite ).not.toHaveBeenCalled();
	} );

	it( 'should handle snapshot not found errors', async () => {
		vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [] );

		await expect( runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl ) ).rejects.toThrow(
			LoggerError
		);
		expect( deleteSnapshotSite ).not.toHaveBeenCalled();
	} );

	it( 'should skip the API call and succeed when the snapshot is expired', async () => {
		vi.mocked( isSnapshotExpired ).mockReturnValue( true );

		await runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl );

		expect( deleteSnapshotSite ).not.toHaveBeenCalled();
		expect( deleteSnapshotFromConfig ).toHaveBeenCalledWith( mockSiteUrl );
		expect( forgetRemoteSite ).toHaveBeenCalledWith(
			'wpcom',
			mockSnapshot.localSiteId,
			mockAtomicSiteId
		);
		expect( emitCliEvent ).toHaveBeenCalledWith( {
			event: SNAPSHOT_EVENTS.DELETED,
			data: { snapshotUrl: mockSiteUrl },
		} );
		expect( mockReportSuccess.mock.calls[ 0 ] ).toEqual( [ 'Deletion successful' ] );
	} );

	it( 'should handle delete preview site errors', async () => {
		const errorMessage = 'Failed to delete preview site';
		vi.mocked( deleteSnapshotSite ).mockImplementation( () => {
			throw new LoggerError( errorMessage );
		} );

		await expect( runCommand( Mode.DELETE_SINGLE_SNAPSHOT, mockSiteUrl ) ).rejects.toThrow(
			LoggerError
		);
		expect( deleteSnapshotFromConfig ).not.toHaveBeenCalled();
		expect( forgetRemoteSite ).not.toHaveBeenCalled();
	} );

	it( 'should complete deleting all preview sites successfully', async () => {
		await runCommand( Mode.DELETE_ALL_SNAPSHOT, undefined );

		expect( readAuthToken ).toHaveBeenCalled();
		expect( deleteSnapshotSite ).toHaveBeenCalledWith( mockSnapshot, mockAuthToken.accessToken );
		expect( deleteAllSnapshotsForUserFromConfig ).toHaveBeenCalledWith( mockAuthToken.id );
		expect( forgetRemoteSite ).toHaveBeenCalledWith(
			'wpcom',
			mockSnapshot.localSiteId,
			mockAtomicSiteId
		);
		expect( emitCliEvent ).toHaveBeenCalledWith( { event: SNAPSHOT_EVENTS.DELETED_ALL } );
		expect( deleteSnapshotFromConfig ).not.toHaveBeenCalled();

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.PREVIEW_SITE_DELETE_ALL,
			expect.objectContaining( { count: 1 } )
		);
	} );

	it( 'should handle delete all preview sites errors', async () => {
		const errorMessage = 'Failed to delete all preview sites';
		vi.mocked( deleteSnapshotSite ).mockImplementation( () => {
			throw new LoggerError( errorMessage );
		} );

		await expect( runCommand( Mode.DELETE_ALL_SNAPSHOT, undefined ) ).rejects.toThrow(
			LoggerError
		);
		expect( deleteAllSnapshotsForUserFromConfig ).not.toHaveBeenCalled();
		expect( recordTracksEvent ).not.toHaveBeenCalled();
	} );
} );

import fs from 'fs';
import path from 'path';
import { isWordPressDirectory, recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import {
	BackupExtractEvents,
	ImporterEvents,
	ValidatorEvents,
} from '@studio/common/lib/import-export-events';
import { getServerFilesPath } from '@studio/common/lib/well-known-paths';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { vi } from 'vitest';
import { getSiteByFolder, updateSitePhpVersion } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { ImportExportEventEmitter } from 'cli/lib/import-export/events';
import { getImporter } from 'cli/lib/import-export/import/import-manager';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { reportSyncActivity } from 'cli/lib/sync-activity';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { isServerRunning, stopWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import { runCommand } from '../import';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { ImporterResult } from 'cli/lib/import-export/import/importers/importer';

vi.mock( 'cli/lib/cli-config/sites', () => ( {
	clearSiteLatestCliPid: vi.fn(),
	getSiteByFolder: vi.fn(),
	updateSitePhpVersion: vi.fn(),
} ) );
vi.mock( 'cli/lib/daemon-client' );
// The site folder isn't real here; `import.e2e.test.ts` covers the "Before import" checkpoint.
vi.mock( 'cli/lib/checkpoints' );
vi.mock( 'cli/lib/sqlite-integration', () => ( {
	keepSqliteIntegrationUpdated: vi.fn(),
} ) );
vi.mock( 'cli/lib/wordpress-server-manager', () => ( {
	isServerRunning: vi.fn(),
	stopWordPressServer: vi.fn(),
} ) );
vi.mock( import( 'cli/lib/import-export/import/import-manager' ), () => ( {
	DEFAULT_IMPORTER_OPTIONS: [],
	getImporter: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/well-known-paths') >() ),
	getServerFilesPath: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/fs-utils', () => ( {
	isWordPressDirectory: vi.fn(),
	recursiveCopyDirectory: vi.fn(),
} ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('cli/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );

vi.mock( 'cli/lib/sync-activity' );
vi.mock( 'cli/lib/site-operations', () => ( {
	markSiteRestarting: vi.fn(),
	withSiteOperation: vi.fn( ( _folder: string, _kind: string, fn: () => unknown ) => fn() ),
} ) );

describe( 'CLI: studio import', () => {
	const testSitePath = '/test/site';
	const testImportPath = '/tmp/backup.zip';
	const testSite: ConfigSite = {
		id: 'site-1',
		name: 'Test Site',
		path: testSitePath,
		port: 8080,
		phpVersion: '8.0',
		adminUsername: 'admin',
		adminPassword: 'password123',
	};
	const importResult: ImporterResult = {
		extractionDirectory: '/tmp/extracted',
		sqlFiles: [],
		wpContentFiles: [],
		wpContentDirectory: '/tmp/extracted/wp-content',
		wpConfig: '/tmp/extracted/wp-config.php',
	};

	class MockImporter extends ImportExportEventEmitter {
		constructor( private importImpl: () => Promise< ImporterResult > ) {
			super();
		}
		import = vi.fn( async () => this.importImpl() );
	}

	const createImporter = (
		importImpl: () => Promise< ImporterResult > = async () => importResult
	) => new MockImporter( importImpl );

	beforeEach( () => {
		vi.clearAllMocks();

		// Stub process.send to undefined so import.ts takes the logger event
		// handler path rather than the IPC one. With pool:forks, process.send is
		// defined (the forked process reports results via it), so without this
		// stub the tests would exercise the wrong code path. Restored via
		// vi.unstubAllGlobals() in afterEach. See AINFRA-2475.
		vi.stubGlobal( 'process', { ...process, send: undefined } );

		vi.mocked( connectToDaemon ).mockResolvedValue( undefined );
		vi.mocked( disconnectFromDaemon ).mockResolvedValue( undefined );
		vi.mocked( getSiteByFolder ).mockResolvedValue( testSite );
		vi.mocked( isServerRunning ).mockResolvedValue( undefined );
		vi.mocked( stopWordPressServer ).mockResolvedValue( undefined );
		vi.mocked( keepSqliteIntegrationUpdated ).mockResolvedValue( undefined );
		vi.mocked( isWordPressDirectory ).mockReturnValue( true );
		vi.mocked( getServerFilesPath ).mockReturnValue( '/server-files' );
		vi.mocked( recursiveCopyDirectory ).mockResolvedValue( undefined );
		vi.spyOn( fs, 'existsSync' ).mockImplementation( ( p ) => p === testImportPath );
		vi.mocked( getImporter ).mockReturnValue( createImporter() as never );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	} );

	// Extraction reports once per stream chunk, so only changes in the text are published.
	it( 'publishes its progress, once per change, then its result', async () => {
		const importer = createImporter( async () => {
			for ( let processedFiles = 1; processedFiles <= 500; processedFiles++ ) {
				importer.emit( BackupExtractEvents.BACKUP_EXTRACT_PROGRESS, {
					processedFiles: processedFiles <= 250 ? 1 : 2,
					totalFiles: 10,
				} );
			}
			return importResult;
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await runCommand( testSitePath, testImportPath );

		expect(
			vi.mocked( reportSyncActivity ).mock.calls.map( ( [ , activity ] ) => activity )
		).toEqual( [
			{ kind: 'pending', direction: 'import' },
			{ kind: 'pending', direction: 'import', message: '10% · Extracting…' },
			{ kind: 'pending', direction: 'import', message: '20% · Extracting…' },
			{ kind: 'success', direction: 'import' },
		] );
	} );

	it( 'updates site PHP version from import metadata when available', async () => {
		const importer = createImporter( async () => ( {
			...importResult,
			meta: {
				phpVersion: '8.3',
			},
		} ) );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await runCommand( testSitePath, testImportPath );

		expect( updateSitePhpVersion ).toHaveBeenCalledWith( testSite.id, '8.3' );
	} );

	it( 'sets up WordPress files when site path is not a WordPress directory', async () => {
		vi.mocked( isWordPressDirectory ).mockReturnValue( false );
		vi.spyOn( fs, 'existsSync' ).mockImplementation(
			( p ) =>
				p === testImportPath || p === path.join( '/server-files', 'wordpress-versions', 'latest' )
		);

		await runCommand( testSitePath, testImportPath );

		expect( recursiveCopyDirectory ).toHaveBeenCalledWith(
			path.join( '/server-files', 'wordpress-versions', 'latest' ),
			testSitePath
		);
	} );

	it( 'throws when bundled WordPress files are unavailable', async () => {
		vi.mocked( isWordPressDirectory ).mockReturnValue( false );
		vi.spyOn( fs, 'existsSync' ).mockImplementation( ( p ) => p === testImportPath );

		const command = runCommand( testSitePath, testImportPath );
		await expect( command ).rejects.toThrow( LoggerError );
		await expect( command ).rejects.toThrow( 'Bundled WordPress files not found' );
	} );

	it( 'maps importer events to logger actions', async () => {
		const reportStartSpy = vi.spyOn( Logger.prototype, 'reportStart' );
		const reportProgressSpy = vi.spyOn( Logger.prototype, 'reportProgress' );
		const reportSuccessSpy = vi.spyOn( Logger.prototype, 'reportSuccess' );

		const importer = createImporter( async () => {
			importer.emit( ValidatorEvents.IMPORT_VALIDATION_START );
			importer.emit( ImporterEvents.IMPORT_DATABASE_START );
			importer.emit( ImporterEvents.IMPORT_DATABASE_PROGRESS, {
				processedFiles: 1,
				totalFiles: 2,
			} );
			importer.emit( ImporterEvents.IMPORT_COMPLETE, 'jetpack' );
			return importResult;
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await runCommand( testSitePath, testImportPath );

		expect( reportStartSpy ).toHaveBeenCalledWith( LoggerAction.VALIDATE, 'Validating backup…' );
		expect( reportStartSpy ).toHaveBeenCalledWith(
			LoggerAction.IMPORT_DATABASE,
			'Importing database…'
		);
		expect( reportProgressSpy ).toHaveBeenCalledWith( 'Importing database files… (1/2)' );
		expect( reportSuccessSpy ).toHaveBeenCalledWith( 'Site imported successfully' );
	} );

	it( 'preserves import error when restore steps fail', async () => {
		vi.mocked( isServerRunning ).mockResolvedValue( { pid: 1234 } as never );
		vi.mocked( getImporter ).mockReturnValue(
			createImporter( async () => {
				throw new Error( 'import failed' );
			} ) as never
		);
		vi.mocked( keepSqliteIntegrationUpdated ).mockRejectedValue( new Error( 'restart failed' ) );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow( 'import failed' );
		expect( stopWordPressServer ).toHaveBeenCalledWith( testSite.id );
	} );

	it( 'keeps the import error cause when restore steps also fail', async () => {
		vi.mocked( isServerRunning ).mockResolvedValue( { pid: 1234 } as never );
		vi.mocked( getImporter ).mockReturnValue(
			createImporter( async () => {
				throw new LoggerError(
					'Failed to extract backup',
					new Error( 'unexpected end of file' ),
					'extract'
				);
			} ) as never
		);
		vi.mocked( keepSqliteIntegrationUpdated ).mockRejectedValue( new Error( 'restart failed' ) );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow(
			'Failed to extract backup: unexpected end of file'
		);
	} );

	it( 'completes the import with a warning when the site fails to start afterwards', async () => {
		vi.mocked( keepSqliteIntegrationUpdated ).mockRejectedValue( new Error( 'start timed out' ) );
		const reportWarningSpy = vi.spyOn( Logger.prototype, 'reportWarning' );

		await runCommand( testSitePath, testImportPath, true );

		expect( reportWarningSpy ).toHaveBeenCalledWith(
			'Site imported, but the WordPress server failed to start: start timed out'
		);
		expect( reportSyncActivity ).toHaveBeenLastCalledWith( testSite.id, {
			kind: 'success',
			direction: 'import',
		} );
	} );

	it( 'records a success Tracks event with the importer type', async () => {
		const importer = createImporter( async () => {
			importer.emit( ImporterEvents.IMPORT_START, 'jetpack' );
			return importResult;
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await runCommand( testSitePath, testImportPath );

		expect( recordTracksEvent ).toHaveBeenCalledTimes( 1 );
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SITE_IMPORT,
			expect.objectContaining( {
				success: true,
				importer_type: 'jetpack',
				time_ms: expect.any( Number ),
			} )
		);
		expect( vi.mocked( recordTracksEvent ).mock.calls[ 0 ][ 1 ] ).not.toHaveProperty(
			'failure_reason'
		);
	} );

	it( 'records a failure Tracks event when no importer was selected', async () => {
		vi.mocked( getImporter ).mockImplementation( () => {
			throw new LoggerError(
				'No suitable importer found for the provided backup contents',
				undefined,
				'no_importer_found'
			);
		} );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow(
			'No suitable importer'
		);

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SITE_IMPORT,
			expect.objectContaining( {
				success: false,
				importer_type: 'unknown',
				failure_reason: 'no_importer_found',
				time_ms: expect.any( Number ),
			} )
		);
	} );

	it( 'records the importer type on failures after the import started', async () => {
		const importer = createImporter( async () => {
			importer.emit( ImporterEvents.IMPORT_START, 'sql' );
			throw new LoggerError(
				'Database import failed: unexpected token',
				undefined,
				'database_import'
			);
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow(
			'Database import failed'
		);

		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SITE_IMPORT,
			expect.objectContaining( {
				success: false,
				importer_type: 'sql',
				failure_reason: 'database_import',
			} )
		);
	} );

	it( 'records a single Tracks event classified from the import error when restore steps also fail', async () => {
		vi.mocked( isServerRunning ).mockResolvedValue( { pid: 1234 } as never );
		vi.mocked( getImporter ).mockReturnValue(
			createImporter( async () => {
				throw new LoggerError( 'Database import failed: x', undefined, 'database_import' );
			} ) as never
		);
		vi.mocked( keepSqliteIntegrationUpdated ).mockRejectedValue( new Error( 'restart failed' ) );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow(
			'Database import failed'
		);

		expect( recordTracksEvent ).toHaveBeenCalledTimes( 1 );
		expect( recordTracksEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SITE_IMPORT,
			expect.objectContaining( { success: false, failure_reason: 'database_import' } )
		);
	} );

	it( 'does not record a Tracks event when suppressed', async () => {
		await runCommand( testSitePath, testImportPath, false, true );

		vi.mocked( getImporter ).mockReturnValue(
			createImporter( async () => {
				throw new Error( 'import failed' );
			} ) as never
		);
		await expect( runCommand( testSitePath, testImportPath, false, true ) ).rejects.toThrow(
			'import failed'
		);

		expect( recordTracksEvent ).not.toHaveBeenCalled();
	} );
} );

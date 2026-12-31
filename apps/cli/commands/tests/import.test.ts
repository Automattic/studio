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
import { saveCheckpointBefore } from 'cli/lib/checkpoints';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { ImportExportEventEmitter } from 'cli/lib/import-export/events';
import { getImporter } from 'cli/lib/import-export/import/import-manager';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { reportSyncActivity } from 'cli/lib/sync-activity';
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

	// Whether the site's server is running, which stopping it ends.
	let serverRunning: boolean;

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
		serverRunning = false;
		vi.mocked( isServerRunning ).mockImplementation( async () =>
			serverRunning ? ( { pid: 1234 } as never ) : undefined
		);
		vi.mocked( stopWordPressServer ).mockImplementation( async () => {
			serverRunning = false;
		} );
		vi.mocked( keepSqliteIntegrationUpdated ).mockResolvedValue( undefined );
		vi.mocked( saveCheckpointBefore ).mockResolvedValue( true );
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

	it( 'saves a Before import checkpoint first and explains how to recover when import fails', async () => {
		const reportWarningSpy = vi.spyOn( Logger.prototype, 'reportWarning' );
		const importer = createImporter( async () => {
			importer.emit( ImporterEvents.IMPORT_START, 'jetpack' );
			throw new Error( 'Database import failed: Failed to parse the MySQL query.' );
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow(
			'Database import failed: Failed to parse the MySQL query.'
		);
		expect( saveCheckpointBefore ).toHaveBeenCalledWith(
			testSite,
			'import',
			expect.anything(),
			LoggerAction.SAVE_CHECKPOINT
		);
		expect( reportWarningSpy ).toHaveBeenCalledWith(
			'The site may be incomplete. Restore the Before import checkpoint to recover its files and database.'
		);
	} );

	it( 'does not mention checkpoint recovery when no Before import checkpoint was saved', async () => {
		vi.mocked( saveCheckpointBefore ).mockResolvedValue( false );
		const reportWarningSpy = vi.spyOn( Logger.prototype, 'reportWarning' );
		const importer = createImporter( async () => {
			importer.emit( ImporterEvents.IMPORT_START, 'jetpack' );
			throw new Error( 'import failed' );
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow( 'import failed' );
		expect( reportWarningSpy ).not.toHaveBeenCalledWith(
			'The site may be incomplete. Restore the Before import checkpoint to recover its files and database.'
		);
	} );

	it( 'preserves import error when restore steps fail', async () => {
		serverRunning = true;
		vi.mocked( getImporter ).mockReturnValue(
			createImporter( async () => {
				throw new Error( 'import failed' );
			} ) as never
		);
		vi.mocked( keepSqliteIntegrationUpdated ).mockRejectedValue( new Error( 'restart failed' ) );

		await expect( runCommand( testSitePath, testImportPath ) ).rejects.toThrow( 'import failed' );
		expect( stopWordPressServer ).toHaveBeenCalledWith( testSite.id );
		expect( keepSqliteIntegrationUpdated ).toHaveBeenCalled();
	} );

	it( 'reports a checkpoint that could not be saved without restarting the running site', async () => {
		serverRunning = true;
		vi.mocked( saveCheckpointBefore ).mockRejectedValueOnce(
			new LoggerError( 'Couldn’t save a checkpoint of the site, so it was left unchanged' )
		);

		await expect( runCommand( testSitePath, testImportPath, true ) ).rejects.toThrow(
			'Couldn’t save a checkpoint of the site'
		);
		expect( stopWordPressServer ).not.toHaveBeenCalled();
		expect( keepSqliteIntegrationUpdated ).not.toHaveBeenCalled();
		expect( getImporter ).not.toHaveBeenCalled();
		expect( reportSyncActivity ).toHaveBeenLastCalledWith( testSite.id, {
			kind: 'error',
			direction: 'import',
			message: 'Couldn’t save a checkpoint of the site, so it was left unchanged',
		} );
	} );

	it( 'keeps the import error cause when restore steps also fail', async () => {
		serverRunning = true;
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

	it( 'reports a warning when the importer skips a misplaced database dump', async () => {
		const reportWarningSpy = vi.spyOn( Logger.prototype, 'reportWarning' );
		const importer = createImporter( async () => {
			importer.emit(
				ImporterEvents.IMPORT_WARNING,
				'Files imported. Database skipped: move db.sql into sql/'
			);
			importer.emit( ImporterEvents.IMPORT_COMPLETE, 'jetpack' );
			return importResult;
		} );
		vi.mocked( getImporter ).mockReturnValue( importer as never );

		await runCommand( testSitePath, testImportPath );

		expect( reportWarningSpy ).toHaveBeenCalledWith(
			'Files imported. Database skipped: move db.sql into sql/'
		);
		expect( reportSyncActivity ).toHaveBeenLastCalledWith( testSite.id, {
			kind: 'success',
			direction: 'import',
			warning: 'Files imported. Database skipped: move db.sql into sql/',
		} );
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
} );

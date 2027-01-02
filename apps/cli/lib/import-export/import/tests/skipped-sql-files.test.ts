import path from 'path';
import { describe, expect, it } from 'vitest';
import { JetpackValidator } from '../validators/jetpack-validator';
import { findUnimportedSqlFiles, getSkippedSqlWarning } from '../skipped-sql-files';

describe( 'findUnimportedSqlFiles', () => {
	const extractionDirectory = '/extracted';

	it( 'reports a root-level dump that a Jetpack archive will not import', () => {
		const fileList = [ 'db.sql', 'wp-content/plugins/hello.php' ];
		const backup = new JetpackValidator().parseBackupContents( fileList, extractionDirectory );

		expect( backup.sqlFiles ).toEqual( [] );
		expect( findUnimportedSqlFiles( fileList, backup ) ).toEqual( [ 'db.sql' ] );
	} );

	it( 'does not report dumps already collected from sql/', () => {
		const fileList = [ 'sql/db.sql', 'wp-content/plugins/hello.php' ];
		const backup = new JetpackValidator().parseBackupContents( fileList, extractionDirectory );

		expect( backup.sqlFiles ).toEqual( [ path.join( extractionDirectory, 'sql/db.sql' ) ] );
		expect( findUnimportedSqlFiles( fileList, backup ) ).toEqual( [] );
	} );

	it( 'does not report .sql files copied as wp-content', () => {
		const fileList = [ 'sql/db.sql', 'wp-content/plugins/plugin/install.sql' ];
		const backup = new JetpackValidator().parseBackupContents( fileList, extractionDirectory );

		expect( findUnimportedSqlFiles( fileList, backup ) ).toEqual( [] );
	} );

	it( 'does not report wp-content files the importer leaves out', () => {
		const fileList = [ 'sql/db.sql', 'wp-content/database/old.sql' ];
		const backup = new JetpackValidator().parseBackupContents( fileList, extractionDirectory );

		expect( findUnimportedSqlFiles( fileList, backup ) ).toEqual( [] );
	} );

	it( 'reports a misplaced dump even when sql/ also contains a dump', () => {
		const fileList = [ 'sql/db.sql', 'extra.sql', 'wp-content/uploads/photo.jpg' ];
		const backup = new JetpackValidator().parseBackupContents( fileList, extractionDirectory );

		expect( findUnimportedSqlFiles( fileList, backup ) ).toEqual( [ 'extra.sql' ] );
	} );
} );

describe( 'getSkippedSqlWarning', () => {
	it( 'says the database was skipped when no dump was imported', () => {
		expect( getSkippedSqlWarning( [ 'db.sql' ], 0 ) ).toBe(
			'Files imported. Database skipped: move db.sql into sql/'
		);
	} );

	it( 'names every skipped dump', () => {
		expect( getSkippedSqlWarning( [ 'db.sql', 'backup/extra.sql' ], 0 ) ).toBe(
			'Files imported. Database skipped: move db.sql, extra.sql into sql/'
		);
	} );

	it( 'asks to move a leftover dump when another dump was imported', () => {
		expect( getSkippedSqlWarning( [ 'extra.sql' ], 1 ) ).toBe(
			'Skipped extra.sql: move it into sql/.'
		);
	} );
} );

import path from 'path';
import { describe, expect, it } from 'vitest';
import { JetpackValidator } from '../jetpack-validator';

describe( 'JetpackValidator', () => {
	it( 'leaves out the remote server’s firewall files', () => {
		const plugin = 'wp-content/plugins/hello.php';

		const { wpContentFiles } = new JetpackValidator().parseBackupContents(
			[ 'sql/wp_options.sql', 'wp-content/jetpack-waf/bootstrap.php', plugin ],
			'/extracted'
		);

		expect( wpContentFiles ).toEqual( [ path.join( '/extracted', plugin ) ] );
	} );

	it( 'does not collect a root-level .sql file as a database dump', () => {
		const { sqlFiles, wpContentFiles } = new JetpackValidator().parseBackupContents(
			[ 'db.sql', 'wp-content/plugins/hello.php' ],
			'/extracted'
		);

		expect( sqlFiles ).toEqual( [] );
		expect( wpContentFiles ).toEqual( [
			path.join( '/extracted', 'wp-content/plugins/hello.php' ),
		] );
	} );

	it( 'collects .sql files from sql/', () => {
		const { sqlFiles } = new JetpackValidator().parseBackupContents(
			[ 'sql/db.sql', 'wp-content/plugins/hello.php' ],
			'/extracted'
		);

		expect( sqlFiles ).toEqual( [ path.join( '/extracted', 'sql/db.sql' ) ] );
	} );
} );

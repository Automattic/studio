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
} );

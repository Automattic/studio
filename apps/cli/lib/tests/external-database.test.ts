import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getExternalDatabaseError } from 'cli/lib/external-database';

const CONNECTION_FAILURE = new Error(
	'PHP command failed (code: 1)\n\nPHP stderr:\nError: Error establishing a database connection. This either means that the username and password information in your `wp-config.php` file is incorrect.'
);

describe( 'getExternalDatabaseError', () => {
	let sitePath: string;

	beforeEach( () => {
		sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-external-db-' ) );
		fs.mkdirSync( path.join( sitePath, 'wp-content' ) );
	} );

	afterEach( () => {
		fs.rmSync( sitePath, { recursive: true, force: true } );
	} );

	it( 'explains a failed connection of a site that uses its own database server, as an expected error', () => {
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php' );

		const error = getExternalDatabaseError( sitePath, CONNECTION_FAILURE );

		expect( error?.message ).toContain( 'wp-config.php' );
		expect( error?.expected ).toBe( true );
		expect( error?.previousError ).toBeUndefined();
	} );

	it( 'leaves a failed connection of a SQLite site as a failure to report', () => {
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php' );
		fs.writeFileSync( path.join( sitePath, 'wp-content', 'db.php' ), '<?php' );

		expect( getExternalDatabaseError( sitePath, CONNECTION_FAILURE ) ).toBeUndefined();
	} );

	it( 'leaves other start failures of a site that uses its own database server alone', () => {
		fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php' );

		expect(
			getExternalDatabaseError( sitePath, new Error( 'PHP command failed (code: 255)' ) )
		).toBeUndefined();
	} );
} );

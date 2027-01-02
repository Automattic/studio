import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { exportMysqlTables, parseDbHost } from 'cli/lib/mysql';
import { runPhpCommand } from 'cli/lib/native-php/php-process';

vi.mock( 'cli/lib/dependency-management/php-binary', () => ( {
	ensurePhpBinaryAvailable: vi.fn(),
} ) );
vi.mock( import( 'cli/lib/native-php/php-process' ), async ( importOriginal ) => ( {
	...( await importOriginal() ),
	runPhpCommand: vi.fn(),
} ) );

describe( 'parseDbHost', () => {
	it.each( [
		[ '', { host: 'localhost' } ],
		[ 'db.example.test', { host: 'db.example.test' } ],
		[ '127.0.0.1:3307', { host: '127.0.0.1', port: 3307 } ],
		[ 'localhost:/tmp/mysql.sock', { host: 'localhost', socket: '/tmp/mysql.sock' } ],
		[ ':/tmp/mysql.sock', { host: 'localhost', socket: '/tmp/mysql.sock' } ],
		[ '::1', { host: '[::1]' } ],
		[ '[::1]', { host: '[::1]' } ],
		[ '[::1]:3307', { host: '[::1]', port: 3307 } ],
	] )( 'reads %s as WordPress does', ( dbHost, expected ) => {
		expect( parseDbHost( dbHost ) ).toEqual( expected );
	} );
} );

describe( 'exportMysqlTables', () => {
	it( 'keeps the existing backup when the export fails partway', async () => {
		const folder = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-mysql-export-' ) );
		try {
			const backup = path.join( folder, 'backup.sql' );
			fs.writeFileSync( backup, 'the previous backup' );
			vi.mocked( runPhpCommand ).mockImplementation( async ( _args, { env } ) => {
				fs.writeFileSync( env!.STUDIO_FILE!, 'half a backup' );
				throw new Error( 'the server went away' );
			} );
			const database = { host: '127.0.0.1', user: 'root', password: '', name: 'site' };

			await expect( exportMysqlTables( database, backup, [ 'wp_posts' ] ) ).rejects.toThrow();

			expect( fs.readFileSync( backup, 'utf8' ) ).toBe( 'the previous backup' );
			expect( fs.readdirSync( folder ) ).toEqual( [ 'backup.sql' ] );
		} finally {
			fs.rmSync( folder, { recursive: true, force: true } );
		}
	} );
} );
